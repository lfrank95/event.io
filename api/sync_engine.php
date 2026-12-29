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
    'caldav' => ['ext' => '.ics', 'mime' => 'text/calendar; charset=utf-8', 'table' => 'appointments', 'stamp' => 'caldav_synced_at'],
    'carddav' => ['ext' => '.vcf', 'mime' => 'text/vcard; charset=utf-8', 'table' => 'contacts', 'stamp' => 'carddav_synced_at'],
];

// SOLL-Zustand: [uid => ['id' => Zeilen-ID, 'label' => ..., 'body' => Dateiinhalt, 'hash' => Pruefsumme]]
function dav_desired(PDO $pdo, string $type, array $cfg): array
{
    $excluded = array_map('intval', (array)($cfg['excludedColumns'] ?? []));
    $where = $excluded ? ' WHERE (s.card_id IS NULL OR c.column_id NOT IN (' . implode(',', $excluded) . '))' : '';
    $from = ' JOIN sections s ON x.section_id = s.id LEFT JOIN cards c ON s.card_id = c.id' . $where;
    $place = fn($r) => $r['card_id'] === null ? (string)$r['s_city'] : $r['c_city'] . ' - ' . $r['place_name'];
    $cols = 's.card_id, s.city_name AS s_city, c.city_name AS c_city, c.place_name';
    $out = [];
    if ($type === 'caldav') {
        foreach ($pdo->query("SELECT x.id, x.title, x.start_at, x.end_at, x.notes, $cols FROM appointments x$from")->fetchAll() as $a) {
            if (empty($a['start_at'])) continue;   // ohne Beginn kein Kalendereintrag
            $uid = "termin-{$a['id']}@eventorg";
            $ev = ['uid' => $uid, 'summary' => $place($a) . ': ' . $a['title'], 'start' => $a['start_at'], 'end' => $a['end_at'], 'notes' => (string)$a['notes']];
            $out[$uid] = ['id' => (int)$a['id'], 'label' => (string)$a['title'], 'event' => $ev, 'hash' => hash('sha256', build_calendar([$ev], 'x'))];
        }
        return $out;
    }
    $lists = [];
    foreach (['phone', 'email'] as $f) {
        foreach ($pdo->query("SELECT contact_id, $f AS v FROM contact_{$f}s WHERE $f <> '' ORDER BY position, id")->fetchAll() as $r) $lists[$f][$r['contact_id']][] = $r['v'];
    }
    foreach ($pdo->query("SELECT x.id, x.vorname, x.nachname, x.anrede, x.role, x.notes, $cols FROM contacts x$from")->fetchAll() as $c) {
        $phones = $lists['phone'][$c['id']] ?? []; $emails = $lists['email'][$c['id']] ?? [];
        if (!$phones && !$emails) continue;   // ohne Nummer und Mail auf dem Handy nutzlos
        $uid = "kontakt-{$c['id']}@eventorg";
        $vorname = $c['vorname'] ?: (in_array($c['anrede'], ['Herr', 'Frau'], true) && $c['nachname'] ? $c['anrede'] : '');
        $body = build_vcard($uid, (string)$vorname, (string)$c['nachname'], $place($c), (string)$c['role'], $phones, $emails, (string)$c['notes']);
        $out[$uid] = ['id' => (int)$c['id'], 'label' => trim($c['vorname'] . ' ' . $c['nachname']) ?: 'Kontakt', 'body' => $body, 'hash' => hash('sha256', $body)];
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
        $done = [];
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
            $res['synced']++; $done[] = $w['id'];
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
        if (!empty($done)) {   // Anzeige "Synchronisiert" in der App, live an alle offenen Browser
            $in = implode(',', array_map('intval', $done));
            $pdo->exec("UPDATE {$kind['table']} SET {$kind['stamp']} = NOW(), updated_at = updated_at WHERE id IN ($in)");
            $at = $pdo->query('SELECT UNIX_TIMESTAMP()')->fetchColumn();
            foreach (array_chunk($done, 500) as $ids) notify_change('dav_synced', ['table' => $kind['table'], 'ids' => $ids, 'at' => (int)$at]);
        }
        $pdo->query("SELECT RELEASE_LOCK($lock)")->fetchColumn();
    }
    return $res;
}
