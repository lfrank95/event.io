<?php
declare(strict_types=1);

require_once __DIR__ . '/crypto.php';
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/dav_client.php';

// ============================================================================
// DAV-Spiegel (nur App -> Server). Laeuft ausschliesslich im Sync-Dienst, nie im Browser-Request.
//
//   SOLL  = alle Termine/Kontakte aus der Datenbank, fertig als Datei gebaut (dav_desired)
//   IST   = Tabelle dav_objects: was wir zuletzt erfolgreich auf den Server gelegt haben
//
// Jeder Lauf gleicht IST an SOLL an: neu/anders -> hochladen, nicht mehr im SOLL -> loeschen. Damit laufen Anlegen,
// Aendern und Loeschen (auch von ganzen Karten, Sektionen und Staedten) ueber denselben Weg - es gibt nichts
// vorzumerken, das vergessen werden koennte. Ohne Aenderungen spricht der schnelle Lauf gar nicht mit dem Server.
//
// Der volle Lauf prueft zusaetzlich die echte Dateiliste: fehlende und am Handy veraenderte Dateien werden wieder
// hergestellt, Unbekanntes wird entfernt (Kalender/Adressbuch gehoeren allein dieser App).
// ============================================================================

function get_sync_config(PDO $pdo): array
{
    $raw = $pdo->query('SELECT sync_config FROM settings WHERE id = 1')->fetchColumn();
    return $raw ? sync_config_decode((string)$raw) : [];
}

const DAV_KINDS = [
    'caldav' => ['ext' => '.ics', 'mime' => 'text/calendar; charset=utf-8'],
    'carddav' => ['ext' => '.vcf', 'mime' => 'text/vcard; charset=utf-8'],
];

// Datum/Uhrzeit aus der Datenbank -> Angaben fuer build_calendar(); ohne Uhrzeit ganztaegig
function dav_when(string $date, string $end, string $from, string $to): array
{
    if ($from === '') return ['date' => $date, 'end_date' => $end ?: $date];
    return ['start' => "$date $from", 'end' => $to !== '' ? ($end ?: $date) . ' ' . $to : ($end !== '' ? "$end $from" : null)];
}
// "Eva von der Heide" -> Vorname, Nachname (fuer die Sortierung im Handy)
function split_name(string $n): array
{
    if (!preg_match('/^(.*?)\s+((?:(?:von|van|de|der|den|dem|zu|zum|zur)\s+)*\S+)$/iu', trim($n), $m)) return ['', trim($n)];
    return [$m[1], $m[2]];
}

// SOLL-Zustand: [uid => ['id' => Zeilen-ID, 'label' => ..., 'body' => Dateiinhalt, 'hash' => Pruefsumme]]
function dav_desired(PDO $pdo, string $type, array $cfg): array
{
    $flag = $type === 'caldav' ? 'in_calendar' : 'in_contacts';
    $from = " JOIN places p ON p.id = x.place_id AND p.deleted_at IS NULL LEFT JOIN columns_tbl c ON c.id = p.column_id WHERE x.deleted_at IS NULL AND (p.kind = 'city' OR c.$flag = 1)";
    $place = fn($r) => $r['kind'] === 'city' ? (string)$r['city'] : $r['city'] . ' - ' . $r['place'];
    $out = [];
    if ($type === 'caldav') {
        $put = function (string $uid, int $id, array $ev) use (&$out): void { $ev['uid'] = $uid; $out[$uid] = ['id' => $id, 'label' => $ev['summary'], 'event' => $ev, 'hash' => hash('sha256', build_calendar([$ev], 'x'))]; };
        foreach ($pdo->query("SELECT x.*, p.kind, p.city, p.place FROM events x$from")->fetchAll() as $a)
            $put("termin-{$a['id']}@eventorg", (int)$a['id'], ['summary' => $place($a) . ': ' . $a['title']] + dav_when($a['date'], (string)$a['end_date'], $a['time_from'], $a['time_to']));
        // Vorstellungen; nur ungefaehre Angaben ("Mai 2024": ganzer Monat oder ganzes Jahr) gehoeren nicht in den Kalender
        foreach ($pdo->query("SELECT x.*, p.kind, p.city, p.place FROM shows x$from AND NOT (x.end_date IS NOT NULL AND DAY(x.date) = 1 AND x.end_date IN (LAST_DAY(x.date), LAST_DAY(x.date + INTERVAL 11 MONTH)))")->fetchAll() as $a)
            $put("vorstellung-{$a['id']}@eventorg", (int)$a['id'], ['summary' => $place($a) . ': Vorstellung' . ($a['note'] !== '' ? " ({$a['note']})" : '')] + dav_when($a['date'], (string)$a['end_date'], $a['time_from'], $a['time_to']));
        // offene Aufgaben mit Frist
        foreach ($pdo->query("SELECT x.*, p.kind, p.city, p.place FROM tasks x$from AND x.done = 0 AND x.due IS NOT NULL")->fetchAll() as $a)
            $put("frist-{$a['id']}@eventorg", (int)$a['id'], ['summary' => ($a['due_by'] ? 'Frist: ' : 'Aufgabe: ') . $a['text'] . ' (' . $place($a) . ')'] + dav_when($a['due'], '', $a['time_from'], $a['time_to']));
        // Vorstellungen und Plakate, die die App aus Platzmiete und Plakatierung abgeleitet hat
        foreach ($pdo->query("SELECT p.id, p.kind, p.city, p.place, p.plan_json FROM places p JOIN columns_tbl c ON c.id = p.column_id WHERE p.deleted_at IS NULL AND c.in_calendar = 1 AND p.plan_json IS NOT NULL")->fetchAll() as $a) {
            $plan = json_decode($a['plan_json'], true) ?: [];
            foreach ($plan['events'] ?? [] as $e) $put('plan-' . $a['id'] . '-' . substr(md5($e['date'] . $e['title']), 0, 12) . '@eventorg', (int)$a['id'], ['summary' => $place($a) . ': ' . $e['title'], 'date' => $e['date']]);
            foreach ($plan['spans'] ?? [] as $e) $put('plan-' . $a['id'] . '-' . substr(md5($e['from'] . $e['to'] . $e['title']), 0, 12) . '@eventorg', (int)$a['id'], ['summary' => $place($a) . ': ' . $e['title'], 'date' => $e['from'], 'end_date' => $e['to']]);
        }
        return $out;
    }
    $list = fn(string $s) => array_values(array_filter(array_map('trim', preg_split('/[,;\n]+/', $s))));
    foreach ($pdo->query("SELECT x.*, p.kind, p.city, p.place FROM people x$from")->fetchAll() as $c) {
        $phones = $list($c['tel']); $emails = $list($c['mail']);
        if (!$phones && !$emails) continue;   // ohne Nummer und Mail auf dem Handy nutzlos
        $uid = "kontakt-{$c['id']}@eventorg";
        [$vor, $nach] = split_name($c['name']);
        if ($vor === '' && $nach !== '' && in_array($c['anrede'], ['Herr', 'Frau'], true)) $vor = $c['anrede'];
        $title = implode(', ', array_filter([$c['role'], $c['job']]));
        $body = build_vcard($uid, $vor, $nach, $place($c), $title, $phones, $emails, '', (string)$c['org']);
        $out[$uid] = ['id' => (int)$c['id'], 'label' => $c['name'] ?: 'Kontakt', 'body' => $body, 'hash' => hash('sha256', $body)];
    }
    return $out;
}

// Ein Abgleich. $full = echte Dateiliste des Servers mit pruefen.
// Rueckgabe: ok (Server hat mitgespielt), synced, deleted, failed, errors[]
function dav_sync(string $type, bool $full): array
{
    $pdo = db();
    $kind = DAV_KINDS[$type];
    $res = ['ok' => true, 'synced' => 0, 'deleted' => 0, 'failed' => 0, 'errors' => []];
    $cfg = get_sync_config($pdo)[$type] ?? [];
    if (empty($cfg['url'])) return ['ok' => false, 'errors' => ['Server-URL fehlt in den Einstellungen.']] + $res;
    $lock = $pdo->quote('kanban_dav_' . $type);
    if ((int)$pdo->query("SELECT GET_LOCK($lock, 0)")->fetchColumn() !== 1) return $res + ['busy' => true];
    try {
        // Andere Adresse/anderer Zugang = anderer Server: die alte Bestandsliste gilt dort nicht
        $target = hash('sha256', rtrim($cfg['url'], '/') . '|' . ($cfg['username'] ?? ''));
        $pdo->prepare('DELETE FROM dav_objects WHERE type = ? AND target <> ?')->execute([$type, $target]);

        $remote = $full ? dav_list($cfg) : null;   // wirft bei Problemen - dann wird nichts angefasst
        $want = dav_desired($pdo, $type, $cfg);
        $st = $pdo->prepare('SELECT uid, hash, etag FROM dav_objects WHERE type = ?'); $st->execute([$type]);
        $have = [];
        foreach ($st->fetchAll() as $o) $have[$o['uid']] = $o;

        $save = $pdo->prepare('REPLACE INTO dav_objects (type, uid, target, item_id, hash, etag, synced_at) VALUES (?, ?, ?, ?, ?, ?, NOW())');
        $forget = $pdo->prepare('DELETE FROM dav_objects WHERE type = ? AND uid = ?');
        $adopt = $pdo->prepare('UPDATE dav_objects SET etag = ? WHERE type = ? AND uid = ?');
        $problem = function (string $label, array $r) use (&$res): void {
            $res['failed']++; $res['errors'][] = "$label: " . dav_error_text($r);
            if (dav_is_server_problem($r)) throw new RuntimeException($label . ': ' . dav_error_text($r));   // nicht jeden Eintrag einzeln auflaufen lassen
        };

        foreach ($want as $uid => $w) {
            $h = $have[$uid] ?? null;
            $file = $uid . $kind['ext'];
            $same = $h && $h['hash'] === $w['hash'];
            if ($same && $remote !== null) {
                if (!array_key_exists($file, $remote)) $same = false;                                   // auf dem Server verschwunden
                elseif ($h['etag'] === null) $adopt->execute([$remote[$file], $type, $uid]);            // Server nannte beim Hochladen keinen ETag
                elseif ($remote[$file] !== null && dav_etag($remote[$file]) !== dav_etag($h['etag'])) $same = false;   // dort veraendert
            }
            if ($same) continue;
            $r = dav_put($cfg, $file, $w['body'] ?? build_calendar([$w['event']]), $kind['mime']);
            if (!$r['ok']) { $problem($w['label'], $r); continue; }
            $save->execute([$type, $uid, $target, $w['id'], $w['hash'], $r['etag']]);
            $res['synced']++;
        }
        // Weg damit: was wir hochgeladen haben und nicht mehr gewollt ist - im vollen Lauf auch alles Unbekannte
        $gone = [];
        foreach ($have as $uid => $_) if (!isset($want[$uid])) $gone[$uid . $kind['ext']] = $uid;
        foreach ($remote ?? [] as $file => $_) {
            if (substr($file, -4) === $kind['ext'] && !isset($want[substr($file, 0, -4)])) $gone[$file] = substr($file, 0, -4);
        }
        foreach ($gone as $file => $uid) {
            $r = dav_delete($cfg, $file);
            if (!$r['ok']) { $problem("Löschen von $file", $r); continue; }
            $forget->execute([$type, $uid]);
            $res['deleted']++;
        }
    } catch (RuntimeException $e) {
        if ($e instanceof PDOException) throw $e;
        $res['ok'] = false;
        if (!in_array($e->getMessage(), $res['errors'], true)) $res['errors'][] = $e->getMessage();
    } finally {
        $pdo->query("SELECT RELEASE_LOCK($lock)")->fetchColumn();
    }
    return $res;
}
