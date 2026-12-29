<?php
declare(strict_types=1);

require_once __DIR__ . '/crypto.php';

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/dav_client.php';

// Gleiche Grundidee wie in v1 (siehe dortiger Kommentar): eine STABILE, aus Platz-/
// Stadt-ID + Sektions-ID + eigener Zeilen-ID errechnete Dateikennung statt einer
// zufaelligen - dieselbe Zeile ergibt so *immer* dieselbe Datei, unabhaengig davon, ob
// zwischendurch mal was schiefgegangen ist. In v2 zusaetzlich einfacher: die Zeilen-ID ist
// jetzt eine echte, stabile Datenbank-ID (nicht mehr eine im Client vergebene, die sich bei
// einem verlorenen Speichervorgang theoretisch haette aendern koennen).
function stable_uid(string $scope): string
{
    return substr(hash('sha256', $scope), 0, 24) . '@eventorg';
}

function content_hash(array $fields): string
{
    return md5(json_encode($fields));
}

// Nur ein Sync-Lauf pro Art gleichzeitig (Browser-Ausloeser, Sync-Dienst, Cronjob, Knopf) - sonst gaebe es
// doppelte/gegenlaeufige Uebertragungen. Wer das Schloss nicht bekommt, ueberspringt den Lauf.
function with_dav_lock(string $type, callable $fn): array
{
    $pdo = db();
    $name = 'kanban_dav_' . $type;
    $got = (int)$pdo->query('SELECT GET_LOCK(' . $pdo->quote($name) . ', 0)')->fetchColumn();
    if ($got !== 1) return ['ok' => true, 'busy' => true, 'synced' => 0, 'failed' => 0, 'skipped' => 0, 'errors' => []];
    try { return $fn(); }
    finally { $pdo->query('SELECT RELEASE_LOCK(' . $pdo->quote($name) . ')')->fetchColumn(); }
}

function get_sync_config(PDO $pdo): array
{
    $row = $pdo->query('SELECT sync_config FROM settings WHERE id = 1')->fetch();
    if (!$row || !$row['sync_config']) return [];
    return sync_config_decode($row['sync_config']);
}

// Kuerzt ein DATETIME-Feld aus der Datenbank ("YYYY-MM-DD HH:MM:SS") auf das von
// build_ics() erwartete Format ("YYYY-MM-DD HH:MM").
function trim_datetime(?string $v): ?string
{
    return $v ? substr($v, 0, 16) : null;
}

// Dateinamen, die aktuell auf dem DAV-Server liegen (Set). Fehlt eine bekannte Datei dort,
// wird sie unabhaengig vom Hash neu hochgeladen (Selbstheilung, z.B. wenn der Server sie geloescht hat).
function remote_file_set(array $cfg): array
{
    $set = [];
    foreach (dav_list($cfg['url'], $cfg['username'] ?? '', $cfg['password'] ?? '') as $f) $set[$f] = true;
    return $set;
}

function prune_unknown_remote_files(array $cfg, string $ext, array $knownFiles): array
{
    $remoteFiles = dav_list($cfg['url'], $cfg['username'] ?? '', $cfg['password'] ?? '');
    $deleted = 0; $failed = 0; $errors = [];
    foreach ($remoteFiles as $filename) {
        if (substr($filename, -strlen($ext)) !== $ext) continue;
        if (isset($knownFiles[$filename])) continue;
        $res = dav_delete($cfg['url'], $cfg['username'] ?? '', $cfg['password'] ?? '', $filename);
        if ($res['ok']) $deleted++; else { $failed++; $errors[] = "$filename: HTTP " . $res['code']; }
    }
    return ['checked' => count($remoteFiles), 'deleted' => $deleted, 'failed' => $failed, 'errors' => $errors];
}

// Vor jedem eigentlichen Sync zuerst die Liste ausstehender Loeschungen abarbeiten (Zeile
// existiert nicht mehr, aber die UID auf dem externen Server muss trotzdem noch entfernt
// werden - siehe pending_dav_deletions im Schema).
function process_pending_deletions(PDO $pdo, array $cfg, string $type, string $ext): array
{
    $synced = 0; $failed = 0; $errors = [];
    $stmt = $pdo->prepare('SELECT id, uid FROM pending_dav_deletions WHERE type = ?');
    $stmt->execute([$type]);
    foreach ($stmt->fetchAll() as $p) {
        $res = dav_delete($cfg['url'], $cfg['username'] ?? '', $cfg['password'] ?? '', $p['uid'] . $ext);
        if ($res['ok']) {
            $synced++;
            $pdo->prepare('DELETE FROM pending_dav_deletions WHERE id = ?')->execute([$p['id']]);
        } else {
            $failed++; $errors[] = "Löschen von {$p['uid']}: HTTP " . $res['code'];
        }
    }
    return ['synced' => $synced, 'failed' => $failed, 'errors' => $errors];
}

function run_caldav_sync(bool $fullReconcile = true, bool $force = false): array
{
    return with_dav_lock('caldav', fn() => run_caldav_sync_impl($fullReconcile, $force));
}

function run_caldav_sync_impl(bool $fullReconcile, bool $force): array
{
    $pdo = db();
    $cfg = get_sync_config($pdo)['caldav'] ?? [];
    if (empty($cfg['url'])) return ['ok' => false, 'error' => 'CalDAV-Server-URL fehlt in den Einstellungen.'];
    $syncColumns = $cfg['syncColumns'] ?? null; // null = alle Spalten

    $del = process_pending_deletions($pdo, $cfg, 'caldav', '.ics');
    $synced = $del['synced']; $failed = $del['failed']; $skipped = 0; $errors = $del['errors'];

    $rows = $pdo->query(
        'SELECT a.id, a.section_id, a.title, a.start_at, a.end_at, a.notes, a.caldav_uid, a.synced_hash,
                s.card_id, s.city_name AS section_city_name, c.column_id, c.city_name AS card_city_name, c.place_name
         FROM appointments a
         JOIN sections s ON a.section_id = s.id
         LEFT JOIN cards c ON s.card_id = c.id'
    )->fetchAll();

    $updateStmt = $pdo->prepare('UPDATE appointments SET caldav_uid = ?, caldav_synced_at = NOW(), synced_hash = ? WHERE id = ?');
    $knownFiles = [];
    $remote = remote_file_set($cfg);
    foreach ($rows as $appt) {
        $isCityScope = $appt['card_id'] === null;
        if (!$isCityScope && $syncColumns !== null && !in_array((int)$appt['column_id'], $syncColumns, true)) continue;
        if (empty($appt['start_at'])) { $skipped++; continue; }   // Termin ohne Beginn kann nicht als Kalendereintrag gesendet werden
        $scopeKey = $isCityScope ? 'city' . $appt['section_city_name'] : 'card' . $appt['card_id'];
        $titlePrefix = $isCityScope ? $appt['section_city_name'] : ($appt['card_city_name'] . ' - ' . $appt['place_name']);
        $uid = stable_uid("appt:$scopeKey:sec{$appt['section_id']}:item{$appt['id']}");
        $knownFiles[$uid . '.ics'] = true;
        $hash = content_hash([$titlePrefix, $appt['title'] ?? '', $appt['start_at'] ?? '', $appt['end_at'] ?? '', $appt['notes'] ?? '']);
        $isMigration = !empty($appt['caldav_uid']) && $appt['caldav_uid'] !== $uid;
        $missing = !isset($remote[$uid . '.ics']);
        if (!$force && !$isMigration && !$missing && $appt['synced_hash'] === $hash) { $skipped++; continue; }
        $title = $titlePrefix . ': ' . ($appt['title'] ?? '');
        try {
            $ics = build_ics($uid, $title, trim_datetime($appt['start_at']), trim_datetime($appt['end_at']), $appt['notes'] ?? '');
            $res = dav_put($cfg['url'], $cfg['username'] ?? '', $cfg['password'] ?? '', $uid . '.ics', $ics, 'text/calendar; charset=utf-8');
        } catch (Throwable $e) {   // ein fehlerhafter Eintrag darf den ganzen Lauf nicht abbrechen
            $failed++; $errors[] = ($appt['title'] ?? 'Termin') . ': ' . $e->getMessage(); continue;
        }
        if ($res['ok']) {
            $synced++;
            $updateStmt->execute([$uid, $hash, $appt['id']]);
        } else {
            $failed++; $errors[] = ($appt['title'] ?? 'Termin') . ': HTTP ' . $res['code'] . ($res['error'] ? ' (' . $res['error'] . ')' : '');
        }
    }

    if ($fullReconcile) {
        $prune = prune_unknown_remote_files($cfg, '.ics', $knownFiles);
        $synced += $prune['deleted']; $failed += $prune['failed']; $errors = array_merge($errors, $prune['errors']);
    }

    return ['ok' => true, 'synced' => $synced, 'failed' => $failed, 'skipped' => $skipped, 'errors' => $errors];
}

function run_carddav_sync(bool $fullReconcile = true, bool $force = false): array
{
    return with_dav_lock('carddav', fn() => run_carddav_sync_impl($fullReconcile, $force));
}

function run_carddav_sync_impl(bool $fullReconcile, bool $force): array
{
    $pdo = db();
    $cfg = get_sync_config($pdo)['carddav'] ?? [];
    if (empty($cfg['url'])) return ['ok' => false, 'error' => 'CardDAV-Server-URL fehlt in den Einstellungen.'];
    $syncColumns = $cfg['syncColumns'] ?? null;

    $del = process_pending_deletions($pdo, $cfg, 'carddav', '.vcf');
    $synced = $del['synced']; $failed = $del['failed']; $skipped = 0; $errors = $del['errors'];

    $rows = $pdo->query(
        'SELECT ct.id, ct.section_id, ct.vorname, ct.nachname, ct.anrede, ct.role, ct.notes, ct.carddav_uid, ct.synced_hash,
                s.card_id, s.city_name AS section_city_name, c.column_id, c.city_name AS card_city_name, c.place_name
         FROM contacts ct
         JOIN sections s ON ct.section_id = s.id
         LEFT JOIN cards c ON s.card_id = c.id'
    )->fetchAll();

    $phoneStmt = $pdo->prepare('SELECT phone FROM contact_phones WHERE contact_id = ? ORDER BY position');
    $emailStmt = $pdo->prepare('SELECT email FROM contact_emails WHERE contact_id = ? ORDER BY position');
    $updateStmt = $pdo->prepare('UPDATE contacts SET carddav_uid = ?, carddav_synced_at = NOW(), synced_hash = ? WHERE id = ?');
    $knownFiles = [];
    $remote = remote_file_set($cfg);
    foreach ($rows as $contact) {
        $isCityScope = $contact['card_id'] === null;
        if (!$isCityScope && $syncColumns !== null && !in_array((int)$contact['column_id'], $syncColumns, true)) continue;
        $scopeKey = $isCityScope ? 'city' . $contact['section_city_name'] : 'card' . $contact['card_id'];
        $org = $isCityScope ? $contact['section_city_name'] : ($contact['card_city_name'] . ' - ' . $contact['place_name']);

        $phoneStmt->execute([$contact['id']]);
        $phones = array_column($phoneStmt->fetchAll(), 'phone');
        $emailStmt->execute([$contact['id']]);
        $emails = array_column($emailStmt->fetchAll(), 'email');
        if (empty($phones) && empty($emails)) continue; // leere Kontakte ueberspringen, wie in v1

        $uid = stable_uid("contact:$scopeKey:sec{$contact['section_id']}:item{$contact['id']}");
        $knownFiles[$uid . '.vcf'] = true;
        $hash = content_hash([
            'v2', $org, $contact['anrede'] ?? '', $contact['vorname'] ?? '', $contact['nachname'] ?? '',
            $contact['role'] ?? '', $phones, $emails, $contact['notes'] ?? '',
        ]);
        $isMigration = !empty($contact['carddav_uid']) && $contact['carddav_uid'] !== $uid;
        $missing = !isset($remote[$uid . '.vcf']);
        if (!$force && !$isMigration && !$missing && $contact['synced_hash'] === $hash) { $skipped++; continue; }

        $anrede = $contact['anrede'] ?? '';
        $vorname = $contact['vorname'] ?: (in_array($anrede, ['Herr', 'Frau', 'Divers'], true) ? $anrede : '');
        $vcard = build_vcard(
            $uid, $vorname, $contact['nachname'] ?? '', $org,
            $contact['role'] ?? '', array_values(array_filter($phones)), array_values(array_filter($emails)),
            $contact['notes'] ?? ''
        );
        try {
            $res = dav_put($cfg['url'], $cfg['username'] ?? '', $cfg['password'] ?? '', $uid . '.vcf', $vcard, 'text/vcard; charset=utf-8');
        } catch (Throwable $e) {
            $failed++; $errors[] = ($contact['nachname'] ?? 'Kontakt') . ': ' . $e->getMessage(); continue;
        }
        if ($res['ok']) {
            $synced++;
            $updateStmt->execute([$uid, $hash, $contact['id']]);
        } else {
            $failed++; $errors[] = ($contact['nachname'] ?? 'Kontakt') . ': HTTP ' . $res['code'] . ($res['error'] ? ' (' . $res['error'] . ')' : '');
        }
    }

    if ($fullReconcile) {
        $prune = prune_unknown_remote_files($cfg, '.vcf', $knownFiles);
        $synced += $prune['deleted']; $failed += $prune['failed']; $errors = array_merge($errors, $prune['errors']);
    }

    return ['ok' => true, 'synced' => $synced, 'failed' => $failed, 'skipped' => $skipped, 'errors' => $errors];
}

function run_caldav_reconcile(): array
{
    $pdo = db();
    $cfg = get_sync_config($pdo)['caldav'] ?? [];
    if (empty($cfg['url'])) return ['ok' => false, 'error' => 'CalDAV-Server-URL fehlt in den Einstellungen.'];
    // Bekannte Dateien muessen fuer den Reconcile-Knopf (ohne vorherigen Voll-Sync) frisch
    // aus der Datenbank berechnet werden, exakt wie im eigentlichen Sync-Lauf oben.
    $rows = $pdo->query(
        'SELECT a.id, a.section_id, s.card_id, s.city_name AS section_city_name
         FROM appointments a JOIN sections s ON a.section_id = s.id'
    )->fetchAll();
    $known = [];
    foreach ($rows as $r) {
        $scopeKey = $r['card_id'] === null ? 'city' . $r['section_city_name'] : 'card' . $r['card_id'];
        $known[stable_uid("appt:$scopeKey:sec{$r['section_id']}:item{$r['id']}") . '.ics'] = true;
    }
    $result = prune_unknown_remote_files($cfg, '.ics', $known);
    return array_merge(['ok' => true], $result);
}

function run_carddav_reconcile(): array
{
    $pdo = db();
    $cfg = get_sync_config($pdo)['carddav'] ?? [];
    if (empty($cfg['url'])) return ['ok' => false, 'error' => 'CardDAV-Server-URL fehlt in den Einstellungen.'];
    $rows = $pdo->query(
        'SELECT ct.id, ct.section_id, s.card_id, s.city_name AS section_city_name
         FROM contacts ct JOIN sections s ON ct.section_id = s.id'
    )->fetchAll();
    $known = [];
    foreach ($rows as $r) {
        $scopeKey = $r['card_id'] === null ? 'city' . $r['section_city_name'] : 'card' . $r['card_id'];
        $known[stable_uid("contact:$scopeKey:sec{$r['section_id']}:item{$r['id']}") . '.vcf'] = true;
    }
    $result = prune_unknown_remote_files($cfg, '.vcf', $known);
    return array_merge(['ok' => true], $result);
}
