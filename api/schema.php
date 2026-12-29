<?php
declare(strict_types=1);

// Automatische Datenbank-Anpassungen. Laeuft bei jedem Verbindungsaufbau (eine kleine Abfrage) und hebt aeltere
// Datenbanken selbststaendig auf den aktuellen Stand - keine Handarbeit noetig. Alle Schritte sind wiederholbar.
const SCHEMA_VERSION = 34;
require_once __DIR__ . '/defaults.php';

function ensure_schema(PDO $pdo): void
{
    try { $v = (int)$pdo->query('SELECT version FROM schema_version')->fetchColumn(); }
    catch (PDOException $e) { $v = 0; }
    if ($v >= SCHEMA_VERSION) return;
    if ((int)$pdo->query("SELECT GET_LOCK('kanban_schema', 60)")->fetchColumn() !== 1) throw new RuntimeException('Datenbank-Anpassung laeuft noch.');
    try {
        $pdo->exec('CREATE TABLE IF NOT EXISTS schema_version (version INT NOT NULL) ENGINE=InnoDB');
        $v = (int)$pdo->query('SELECT version FROM schema_version')->fetchColumn();
        if ($v >= SCHEMA_VERSION) return;
        if ($v < 29) schema_29($pdo);
        if ($v < 30) schema_30_tables($pdo);
        schema_31_tables($pdo);
        schema_32_tables($pdo);
        schema_33_tables($pdo);
        schema_34_tables($pdo);
        $pdo->beginTransaction();
        try { if ($v < 30) schema_30_data($pdo); if ($v < 31) schema_31_data($pdo); schema_32_data($pdo); if ($v < 33) schema_33_data($pdo); $pdo->exec('DELETE FROM schema_version'); $pdo->exec('INSERT INTO schema_version (version) VALUES (' . SCHEMA_VERSION . ')'); $pdo->commit(); }
        catch (Throwable $e) { if ($pdo->inTransaction()) $pdo->rollBack(); throw $e; }
    } finally { $pdo->query("SELECT RELEASE_LOCK('kanban_schema')")->fetchColumn(); }
}

function table_exists(PDO $pdo, string $t): bool { return (bool)$pdo->query('SHOW TABLES LIKE ' . $pdo->quote($t))->fetchColumn(); }

function schema_29(PDO $pdo): void
{
    // Rotation des "Angemeldet bleiben"-Codes: der vorige Code gilt noch kurz weiter (gleichzeitige Anfragen)
    $pdo->exec('ALTER TABLE remember_tokens ADD COLUMN IF NOT EXISTS prev_validator_hash VARCHAR(255) NULL, ADD COLUMN IF NOT EXISTS rotated_at DATETIME NULL');
    // Was liegt gerade auf dem DAV-Server? (siehe sync_engine.php)
    $pdo->exec("CREATE TABLE IF NOT EXISTS dav_objects (type ENUM('caldav','carddav') NOT NULL, uid VARCHAR(190) NOT NULL, target CHAR(64) NOT NULL, item_id INT NOT NULL, hash CHAR(64) NOT NULL, etag VARCHAR(255) NULL, synced_at DATETIME NOT NULL, PRIMARY KEY (type, uid)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    $pdo->exec("CREATE TABLE IF NOT EXISTS dav_state (type ENUM('caldav','carddav') PRIMARY KEY, requested_at DATETIME(3) NULL, finished_at DATETIME(3) NULL, last_ok_at DATETIME NULL, last_error TEXT NULL, last_synced INT NOT NULL DEFAULT 0, last_deleted INT NOT NULL DEFAULT 0, heartbeat_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    $pdo->exec("INSERT IGNORE INTO dav_state (type) VALUES ('caldav'), ('carddav')");
    // Spaltenauswahl: ganz frueher "nur diese Spalten", jetzt "alle ausser diesen"
    $raw = $pdo->query('SELECT sync_config FROM settings WHERE id = 1')->fetchColumn();
    $cfg = $raw ? json_decode((string)$raw, true) : null;
    if (!is_array($cfg)) return;
    $cols = array_map('intval', $pdo->query('SELECT id FROM columns_tbl')->fetchAll(PDO::FETCH_COLUMN));
    foreach (['caldav', 'carddav'] as $t) {
        if (!isset($cfg[$t]) || !is_array($cfg[$t])) continue;
        if (is_array($cfg[$t]['syncColumns'] ?? null)) $cfg[$t]['excludedColumns'] = array_values(array_diff($cols, array_map('intval', $cfg[$t]['syncColumns'])));
        unset($cfg[$t]['syncColumns']);
        if (!in_array($cfg[$t]['interval'] ?? 'manual', ['manual', 'instant'], true)) $cfg[$t]['interval'] = 'instant';
    }
    $pdo->prepare('UPDATE settings SET sync_config = ? WHERE id = 1')->execute([json_encode($cfg)]);
}

// ---------- 0.2.0: ein Platz hat Aufgaben, Termine, Ansprechpartner, Werte und Dateien direkt - ohne Sektionen dazwischen ----------
// Geloescht wird ueberall nur als Markierung (deleted_at): "Rueckgaengig" holt alles unveraendert zurueck, endgueltig
// aufgeraeumt wird nach 30 Tagen vom Sync-Dienst.
function schema_30_tables(PDO $pdo): void
{
    $end = 'deleted_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';
    $child = 'id INT AUTO_INCREMENT PRIMARY KEY, place_id INT NOT NULL, FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE, ';
    $pdo->exec('ALTER TABLE columns_tbl ADD COLUMN IF NOT EXISTS in_calendar TINYINT(1) NOT NULL DEFAULT 1, ADD COLUMN IF NOT EXISTS in_contacts TINYINT(1) NOT NULL DEFAULT 1, ADD COLUMN IF NOT EXISTS deleted_at DATETIME NULL');
    $pdo->exec('ALTER TABLE settings ADD COLUMN IF NOT EXISTS words TEXT NULL, ADD COLUMN IF NOT EXISTS hidden TEXT NULL, ADD COLUMN IF NOT EXISTS learn TINYINT(1) NOT NULL DEFAULT 1');
    // rev zaehlt jede gespeicherte Aenderung; Browser erkennen daran, ob ihnen etwas entgangen ist
    $pdo->exec('CREATE TABLE IF NOT EXISTS meta (id TINYINT PRIMARY KEY, rev BIGINT NOT NULL DEFAULT 1) ENGINE=InnoDB');
    $pdo->exec('INSERT IGNORE INTO meta (id) VALUES (1)');
    // schon verarbeitete Pakete: kommt dasselbe nach einer Zeitueberschreitung nochmal, gibt es nur die alte Antwort
    $pdo->exec('CREATE TABLE IF NOT EXISTS op_batches (bid VARCHAR(64) PRIMARY KEY, result MEDIUMTEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, INDEX idx_ob (created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
    // Eine Zeile mit kind = 'city' haelt, was fuer die ganze Stadt gilt (eigene Ansprechpartner, Aufgaben, Termine)
    $pdo->exec("CREATE TABLE IF NOT EXISTS places (id INT AUTO_INCREMENT PRIMARY KEY, kind VARCHAR(10) NOT NULL DEFAULT 'place', column_id INT NULL, city VARCHAR(150) NOT NULL, place VARCHAR(150) NOT NULL DEFAULT '', note TEXT NULL, touched BIGINT NOT NULL DEFAULT 0, plan_json MEDIUMTEXT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, INDEX idx_pl_city (city), $end");
    $pdo->exec("CREATE TABLE IF NOT EXISTS fields_tbl (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(150) NOT NULL, type VARCHAR(10) NOT NULL DEFAULT 'text', always_show TINYINT(1) NOT NULL DEFAULT 0, on_board TINYINT(1) NOT NULL DEFAULT 0, in_head TINYINT(1) NOT NULL DEFAULT 0, in_sum TINYINT(1) NOT NULL DEFAULT 0, kind VARCHAR(10) NOT NULL DEFAULT '', aliases VARCHAR(500) NOT NULL DEFAULT '', position INT NOT NULL DEFAULT 0, $end");
    $pdo->exec("CREATE TABLE IF NOT EXISTS terms (id INT AUTO_INCREMENT PRIMARY KEY, term VARCHAR(200) NOT NULL, aliases VARCHAR(500) NOT NULL DEFAULT '', places TEXT NOT NULL, origin VARCHAR(100) NOT NULL DEFAULT '', color VARCHAR(10) NOT NULL DEFAULT '', $end");
    $pdo->exec('CREATE TABLE IF NOT EXISTS place_values (place_id INT NOT NULL, field_id INT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (place_id, field_id), FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE, FOREIGN KEY (field_id) REFERENCES fields_tbl(id) ON DELETE CASCADE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
    $time = "time_from VARCHAR(5) NOT NULL DEFAULT '', time_to VARCHAR(5) NOT NULL DEFAULT ''";
    $pdo->exec("CREATE TABLE IF NOT EXISTS tasks ($child text VARCHAR(500) NOT NULL, done TINYINT(1) NOT NULL DEFAULT 0, due DATE NULL, $time, due_by TINYINT(1) NOT NULL DEFAULT 0, $end");
    $pdo->exec("CREATE TABLE IF NOT EXISTS events ($child title VARCHAR(200) NOT NULL DEFAULT '', date DATE NOT NULL, end_date DATE NULL, $time, $end");
    $pdo->exec("CREATE TABLE IF NOT EXISTS people ($child anrede VARCHAR(30) NOT NULL DEFAULT '', name VARCHAR(200) NOT NULL DEFAULT '', role VARCHAR(150) NOT NULL DEFAULT '', job VARCHAR(300) NOT NULL DEFAULT '', tel VARCHAR(400) NOT NULL DEFAULT '', mail VARCHAR(500) NOT NULL DEFAULT '', main TINYINT(1) NOT NULL DEFAULT 0, $end");
    $pdo->exec("CREATE TABLE IF NOT EXISTS docs ($child name VARCHAR(200) NOT NULL DEFAULT '', tags TEXT NOT NULL, ext VARCHAR(10) NOT NULL DEFAULT '', size BIGINT NOT NULL DEFAULT 0, stored_filename VARCHAR(255) NOT NULL, uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP, $end");
    // Verlauf in lesbaren Saetzen ("Aufgabe X erledigt"), fuer die Karte und das Aenderungsprotokoll
    $pdo->exec('CREATE TABLE IF NOT EXISTS journal (id INT AUTO_INCREMENT PRIMARY KEY, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, username VARCHAR(100) NOT NULL, place_id INT NULL, label VARCHAR(310) NOT NULL DEFAULT \'\', text TEXT NOT NULL, INDEX idx_j_place (place_id, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
}

function schema_30_data(PDO $pdo): void
{
    if ($pdo->query('SELECT 1 FROM fields_tbl LIMIT 1')->fetchColumn()) return;
    $ins = $pdo->prepare('INSERT INTO fields_tbl (name, type, always_show, on_board, in_head, in_sum, kind, aliases, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $fields = []; $pos = 0;
    $key = fn(string $s) => mb_strtolower(trim($s));
    foreach (DEFAULT_FIELDS as $f) {
        $ins->execute([...$f, $pos++]);
        $id = (int)$pdo->lastInsertId();
        foreach ([$f[0], ...array_filter(explode(',', $f[7]))] as $n) $fields[$key($n)] = $id;
    }
    $t = $pdo->prepare('INSERT INTO terms (term, aliases, places, origin, color) VALUES (?, ?, ?, ?, ?)');
    foreach (DEFAULT_TERMS as $d) $t->execute([$d[0], $d[1], json_encode($d[2], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $d[3], $d[4]]);
    // die grauen Startfarben von 0.1 durch die neuen ersetzen, selbst gewaehlte bleiben
    foreach (['#4a5568' => '#4a6fc2', '#8a6d1d' => '#9a6c0e', '#1f7a5c' => '#1b8260', '#8a3242' => '#b23a50'] as $old => $new) $pdo->prepare('UPDATE columns_tbl SET color = ? WHERE color = ?')->execute([$new, $old]);
    if (!table_exists($pdo, 'cards') || !table_exists($pdo, 'sections')) return;

    // Spalten, die vom Handy-Sync ausgenommen waren
    $raw = $pdo->query('SELECT sync_config FROM settings WHERE id = 1')->fetchColumn();
    $cfg = $raw ? json_decode((string)$raw, true) : [];
    foreach (['caldav' => 'in_calendar', 'carddav' => 'in_contacts'] as $k => $col) foreach ((array)($cfg[$k]['excludedColumns'] ?? []) as $c) $pdo->prepare("UPDATE columns_tbl SET $col = 0 WHERE id = ?")->execute([(int)$c]);

    $setVal = $pdo->prepare('INSERT INTO place_values (place_id, field_id, value) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = CONCAT(value, \', \', VALUES(value))');
    $notes = [];
    foreach ($pdo->query('SELECT *, UNIX_TIMESTAMP(updated_at) * 1000 AS ms FROM cards ORDER BY id')->fetchAll() as $c) {
        $pdo->prepare('INSERT INTO places (id, column_id, city, place, touched, created_at) VALUES (?, ?, ?, ?, ?, ?)')->execute([$c['id'], $c['column_id'], $c['city_name'], $c['place_name'], (int)$c['ms'], $c['created_at']]);
        $notes[$c['id']] = array_filter([trim((string)$c['description'])]);
        if ((string)$c['place_type'] !== '') $setVal->execute([$c['id'], $fields['platztyp'], $c['place_type']]);
        $adr = implode(', ', array_filter([trim((string)$c['address_street']), trim($c['address_plz'] . ' ' . $c['address_city'])]));
        if ($adr !== '') $setVal->execute([$c['id'], $fields['adresse'], $adr]);
    }
    // Staedte mit eigenen Eintraegen bekommen ihre Stadt-Karte
    $city = []; $sections = [];
    foreach ($pdo->query('SELECT s.* FROM sections s ORDER BY s.position, s.id')->fetchAll() as $s) {
        if ($s['card_id'] !== null) $p = (int)$s['card_id'];
        else {
            if (!isset($city[$s['city_name']])) {
                $pdo->prepare("INSERT INTO places (kind, city, touched) VALUES ('city', ?, ?)")->execute([$s['city_name'], time() * 1000]);
                $city[$s['city_name']] = (int)$pdo->lastInsertId();
            }
            $p = $city[$s['city_name']];
        }
        $sections[$s['id']] = [$p, in_array($key((string)$s['name']), ['', 'platz', 'neue sektion', 'allgemein', 'stadt', 'sektion'], true) ? '' : trim((string)$s['name'])];
    }
    $lists = [];
    foreach (['phone', 'email'] as $f) foreach ($pdo->query("SELECT contact_id, $f AS v FROM contact_{$f}s WHERE $f <> '' ORDER BY position, id")->fetchAll() as $r) $lists[$f][$r['contact_id']][] = $r['v'];
    $main = $pdo->query('SELECT main_contact_id FROM cards WHERE main_contact_id IS NOT NULL')->fetchAll(PDO::FETCH_COLUMN);
    foreach ($pdo->query('SELECT * FROM contacts ORDER BY position, id')->fetchAll() as $c) {
        if (!isset($sections[$c['section_id']])) continue;
        [$p, $sec] = $sections[$c['section_id']];
        $name = trim($c['vorname'] . ' ' . $c['nachname']);
        $pdo->prepare('INSERT INTO people (id, place_id, anrede, name, role, job, tel, mail, main) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute([$c['id'], $p, in_array($c['anrede'], ['Herr', 'Frau', 'Divers'], true) ? $c['anrede'] : '', $name, (string)$c['role'], $sec,
            mb_substr(implode(', ', $lists['phone'][$c['id']] ?? []), 0, 400), mb_substr(implode(', ', $lists['email'][$c['id']] ?? []), 0, 500), (int)in_array($c['id'], $main)]);
        if (trim((string)$c['notes']) !== '') $notes[$p][] = ($name ?: ($c['role'] ?: 'Kontakt')) . ': ' . trim($c['notes']);
    }
    foreach ($pdo->query('SELECT * FROM checklist_items ORDER BY position, id')->fetchAll() as $x) {
        if (isset($sections[$x['section_id']]) && trim((string)$x['text']) !== '') $pdo->prepare('INSERT INTO tasks (id, place_id, text, done) VALUES (?, ?, ?, ?)')->execute([$x['id'], $sections[$x['section_id']][0], $x['text'], (int)$x['done']]);
    }
    $ev = $pdo->prepare('INSERT INTO events (id, place_id, title, date, end_date, time_from, time_to) VALUES (?, ?, ?, ?, ?, ?, ?)');
    foreach ($pdo->query('SELECT * FROM appointments ORDER BY position, id')->fetchAll() as $a) {
        if (!isset($sections[$a['section_id']])) continue;
        $p = $sections[$a['section_id']][0];
        $s = (string)$a['start_at']; $e = (string)$a['end_at'];
        if ($s === '') { $notes[$p][] = 'Termin ohne Datum: ' . $a['title']; continue; }
        $d = substr($s, 0, 10); $d2 = $e !== '' && substr($e, 0, 10) > $d ? substr($e, 0, 10) : null;
        $ev->execute([$a['id'], $p, (string)$a['title'], $d, $d2, substr($s, 11, 5), $e > $s ? substr($e, 11, 5) : '']);
        if (trim((string)$a['notes']) !== '') $notes[$p][] = $a['title'] . ': ' . trim($a['notes']);
    }
    foreach ($pdo->query('SELECT * FROM show_dates ORDER BY position, id')->fetchAll() as $sd) {
        $one = json_decode((string)($sd['dates_json'] ?? ''), true);
        if (!is_array($one)) { $st = $pdo->prepare('SELECT date FROM show_date_entries WHERE show_date_id = ? ORDER BY id'); $st->execute([$sd['id']]); $one = array_map(fn($d) => ['date' => $d], $st->fetchAll(PDO::FETCH_COLUMN)); }
        if ($sd['mode'] === 'range') { if ($sd['date']) $ev->execute([null, $sd['card_id'], 'Vorstellung', $sd['date'], $sd['end_date'] > $sd['date'] ? $sd['end_date'] : null, '', '']); }
        else foreach ($one as $d) if (preg_match('/^\d{4}-\d\d-\d\d$/', (string)($d['date'] ?? ''))) $ev->execute([null, $sd['card_id'], 'Vorstellung', $d['date'], null, substr((string)($d['time'] ?? ''), 0, 5), '']);
    }
    foreach ($pdo->query('SELECT * FROM custom_fields ORDER BY position, id')->fetchAll() as $f) {
        $v = trim((string)$f['value']); $n = trim((string)$f['name']);
        if (!isset($sections[$f['section_id']]) || $n === '' || $v === '') continue;
        $type = ['price' => 'info', 'boolean' => 'bool', 'date' => 'date', 'number' => 'number'][$f['type']] ?? 'text';
        if ($type === 'info' && is_numeric($v)) $v = str_replace('.', ',', fmod((float)$v, 1.0) ? number_format((float)$v, 2, '.', '') : (string)(int)$v) . ' €';
        if ($type === 'bool') $v = in_array($v, ['1', 'true'], true) ? 'true' : 'false';
        if (!isset($fields[$key($n)])) { $ins->execute([$n, $type, 0, 0, 0, (int)($type === 'info'), '', '', $pos++]); $fields[$key($n)] = (int)$pdo->lastInsertId(); }
        $setVal->execute([$sections[$f['section_id']][0], $fields[$key($n)], $v]);
    }
    foreach ($pdo->query('SELECT * FROM files ORDER BY position, id')->fetchAll() as $f) {
        if (!isset($sections[$f['section_id']])) continue;
        $path = stored_path((string)$f['stored_filename']);
        $pdo->prepare('INSERT INTO docs (id, place_id, name, tags, ext, size, stored_filename, uploaded_at) VALUES (?, ?, ?, \'[]\', ?, ?, ?, ?)')->execute([$f['id'], $sections[$f['section_id']][0], mb_substr(pathinfo((string)$f['name'], PATHINFO_FILENAME) ?: 'Datei', 0, 200),
            strtolower(pathinfo((string)$f['stored_filename'], PATHINFO_EXTENSION)), $path ? (int)filesize($path) : 0, $f['stored_filename'], $f['uploaded_at']]);
    }
    foreach ($notes as $p => $n) if ($n) $pdo->prepare('UPDATE places SET note = ? WHERE id = ?')->execute([implode("\n", $n), $p]);
    $pdo->exec("INSERT INTO journal (created_at, username, place_id, label, text) SELECT h.created_at, h.username, p.id, CONCAT(p.city, ' – ', p.place), h.text FROM history h JOIN places p ON h.entity_type = 'card' AND p.id = h.entity_id AND p.kind = 'place' ORDER BY h.id");
}

// ---------- 0.2.1: Firma/Behoerde bei Kontakten, Vorstellungen als eigene Liste je Platz ----------
function schema_31_tables(PDO $pdo): void
{
    $pdo->exec("ALTER TABLE people ADD COLUMN IF NOT EXISTS org VARCHAR(200) NOT NULL DEFAULT ''");
    $pdo->exec("CREATE TABLE IF NOT EXISTS shows (id INT AUTO_INCREMENT PRIMARY KEY, place_id INT NOT NULL, FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE, date DATE NOT NULL, end_date DATE NULL, time_from VARCHAR(5) NOT NULL DEFAULT '', time_to VARCHAR(5) NOT NULL DEFAULT '', note VARCHAR(500) NOT NULL DEFAULT '', deleted_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
// Bisher standen Vorstellungen als normale Termine da ("Vorstellung", "Show Abend"): in die neue Liste umziehen
function schema_31_data(PDO $pdo): void
{
    $del = $pdo->prepare('DELETE FROM events WHERE id = ?');
    $ins = $pdo->prepare('INSERT INTO shows (place_id, date, end_date, time_from, time_to, note) VALUES (?, ?, ?, ?, ?, ?)');
    foreach ($pdo->query("SELECT x.* FROM events x JOIN places p ON p.id = x.place_id AND p.kind = 'place' WHERE x.deleted_at IS NULL ORDER BY x.id")->fetchAll() as $e) {
        if (!preg_match('/^(?:vorstellung(?:en)?|shows?|gastspiel)(?!\p{L})|(?:vorstellung|show)$/iu', trim($e['title']))) continue;
        $ins->execute([$e['place_id'], $e['date'], $e['end_date'], $e['time_from'], $e['time_to'], trim((string)preg_replace('/^(?:vorstellung(?:en)?|shows?|gastspiel)(?!\p{L})[\s,:–-]*/iu', '', trim($e['title'])))]);
        $del->execute([$e['id']]);
    }
}

// ---------- 0.2.2: Benutzer mit Vor- und Nachname, E-Mail, Sperre und "neues Passwort beim naechsten Anmelden" ----------
function schema_32_tables(PDO $pdo): void
{
    $pdo->exec("ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name VARCHAR(80) NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS last_name VARCHAR(80) NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS email VARCHAR(190) NOT NULL DEFAULT '', ADD COLUMN IF NOT EXISTS blocked TINYINT(1) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS must_change TINYINT(1) NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS last_login DATETIME NULL");
}
function schema_32_data(PDO $pdo): void
{
    $up = $pdo->prepare('UPDATE users SET first_name = ?, last_name = ? WHERE id = ?');
    foreach ($pdo->query("SELECT id, full_name FROM users WHERE first_name = '' AND last_name = '' AND full_name <> ''")->fetchAll() as $u) {
        [$a, $b] = preg_match('/^(.*?)\s+((?:(?:von|van|de|der|den|dem|zu|zum|zur)\s+)*\S+)$/iu', trim($u['full_name']), $m) ? [$m[1], $m[2]] : [trim($u['full_name']), ''];
        $up->execute([mb_substr($a, 0, 80), mb_substr($b, 0, 80), $u['id']]);
    }
}

// ---------- 0.3.0: Kategorien, Haken fuer Termine, Bezahltes und Plakate ----------
function schema_33_tables(PDO $pdo): void
{
    $pdo->exec("CREATE TABLE IF NOT EXISTS cats (id INT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(60) NOT NULL, color VARCHAR(20) NOT NULL DEFAULT '', words VARCHAR(500) NOT NULL DEFAULT '', deleted_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    // cat_id: leer = von selbst erkennen, 0 = ausdruecklich keine
    foreach (['tasks', 'events', 'docs'] as $t) $pdo->exec("ALTER TABLE $t ADD COLUMN IF NOT EXISTS cat_id INT NULL");
    $pdo->exec('ALTER TABLE events ADD COLUMN IF NOT EXISTS done TINYINT(1) NOT NULL DEFAULT 0');
    $pdo->exec("CREATE TABLE IF NOT EXISTS marks (id INT AUTO_INCREMENT PRIMARY KEY, place_id INT NOT NULL, FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE, field_id INT NULL, FOREIGN KEY (field_id) REFERENCES fields_tbl(id) ON DELETE CASCADE, kind VARCHAR(100) NOT NULL, date DATE NULL, back DATE NULL, deleted_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
function schema_33_data(PDO $pdo): void
{
    if (!$pdo->query('SELECT 1 FROM cats LIMIT 1')->fetchColumn()) {
        $ins = $pdo->prepare('INSERT INTO cats (name, color, words) VALUES (?, ?, ?)');
        foreach (DEFAULT_CATS as $c) $ins->execute($c);
    }
    if (!$pdo->query("SELECT 1 FROM terms WHERE term = 'ausgefüllt' LIMIT 1")->fetchColumn()) $pdo->exec("INSERT INTO terms (term, places, color) VALUES ('ausgefüllt', '[\"tags\"]', 'dat')");
}

// ---------- 0.4.0: wer hat welches Feld zuletzt geaendert, und zwei Fassungen, zwischen denen noch jemand entscheiden muss ----------
function schema_34_tables(PDO $pdo): void
{
    // at = wann es eingetippt wurde (Millisekunden), auch wenn es offline geschah und erst spaeter ankam; rev = wann es hier ankam
    $pdo->exec("CREATE TABLE IF NOT EXISTS edits (t VARCHAR(10) NOT NULL, item_id INT NOT NULL, field VARCHAR(20) NOT NULL, place_id INT NOT NULL, who VARCHAR(170) NOT NULL, at BIGINT NOT NULL, rev BIGINT NOT NULL, PRIMARY KEY (t, item_id, field), INDEX idx_ed_place (place_id, rev)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
    // field: Name des Feldes, 'v12' = Wert im Feld 12, 'del' = einer hat geloescht, der andere geaendert. cur/other: {v, who, at}
    $pdo->exec("CREATE TABLE IF NOT EXISTS clashes (id INT AUTO_INCREMENT PRIMARY KEY, place_id INT NOT NULL, FOREIGN KEY (place_id) REFERENCES places(id) ON DELETE CASCADE, item_type VARCHAR(10) NOT NULL, item_id INT NOT NULL, field VARCHAR(20) NOT NULL, cur MEDIUMTEXT NOT NULL, other MEDIUMTEXT NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, deleted_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
}
