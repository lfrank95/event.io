<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/sync_engine.php';
require_once __DIR__ . '/smtp_mailer.php';

require_login();
$username = current_username();
$pdo = db();
$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];

// Positivlisten: welche Felder pro Tabelle ueberhaupt per "patch" veraenderbar sind. Wichtig
// als Schutz - der Feldname kommt vom Client und darf NIE ungeprueft in ein SQL-Statement.
// Die Schluessel sind die OEFFENTLICHEN (von der Oberflaeche verwendeten) Feldnamen - siehe
// FIELD_ALIASES weiter unten fuer die Uebersetzung zu den tatsaechlichen Spaltennamen. Das
// haelt die Oberflaeche (die noch aus v1 stammt) weitgehend unveraendert nutzbar.
const PATCHABLE_FIELDS = [
    'cards' => ['column_id', 'position', 'description', 'address_street', 'address_plz', 'address_city', 'placeType', 'bundeslandOverride', 'mainContactId', 'subgroup_name', 'group_name'],
    'sections' => ['name', 'locked', 'position'],
    'contacts' => ['vorname', 'nachname', 'anrede', 'role', 'notes', 'pinned', 'position'],
    'appointments' => ['title', 'start_at', 'end_at', 'notes', 'create_task', 'linked_task_id', 'pinned', 'position'],
    'checklist_items' => ['text', 'done', 'pinned', 'position'],
    'custom_fields' => ['name', 'value', 'type', 'pinned', 'position'],
    'show_dates' => ['mode', 'date', 'end_date', 'dates', 'pinned', 'position'],
    'columns_tbl' => ['title', 'position', 'color'],
    'files' => ['name', 'position'],
];
// Oeffentlicher Feldname (aus v1, von der Oberflaeche verwendet) -> tatsaechlicher
// Datenbank-Spaltenname. Nur dort noetig, wo sich die Namen unterscheiden.
const FIELD_ALIASES = [
    'show_dates' => ['dates' => 'dates_json'],
    'cards' => [
        'group_name' => 'city_name',
        'subgroup_name' => 'place_name',
        'placeType' => 'place_type',
        'bundeslandOverride' => 'bundesland_override',
        'mainContactId' => 'main_contact_id',
    ],
];
function resolve_column(string $table, string $publicField): string
{
    return FIELD_ALIASES[$table][$publicField] ?? $publicField;
}
// Welche Tabellen ueberhaupt per generischem "delete" geloescht werden duerfen (Kaskaden
// uebernimmt die Datenbank selbst - siehe FOREIGN KEY ... ON DELETE CASCADE im Schema).
const DELETABLE_TABLES = ['columns_tbl', 'cards', 'sections', 'contacts', 'contact_phones', 'contact_emails', 'appointments', 'checklist_items', 'custom_fields', 'files', 'show_dates', 'show_date_entries'];

// ---------- Show-Termine: genaue Einzeltermine (Datum + Uhrzeit) als JSON in show_dates.dates_json ----------
function norm_show_dates($v): array
{
    $out = [];
    foreach ((array)$v as $d) {
        if (is_string($d)) $d = ['date' => $d, 'time' => '14:00'];
        if (!is_array($d) || empty($d['date'])) continue;
        $out[] = ['date' => (string)$d['date'], 'time' => (string)($d['time'] ?? '14:00') ?: '14:00'];
    }
    return $out;
}
// Aktuelle Einzeltermine einer Zeile: dates_json, sonst (Altbestand) die Zeilen aus show_date_entries mit 14:00.
function current_show_dates(PDO $pdo, int $id, ?string $json): array
{
    if ($json !== null && $json !== '') return norm_show_dates(json_decode($json, true));
    $st = $pdo->prepare('SELECT date FROM show_date_entries WHERE show_date_id = ? ORDER BY id');
    $st->execute([$id]);
    return norm_show_dates($st->fetchAll(PDO::FETCH_COLUMN));
}

try {
    switch ($action) {

        case 'send_mail':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $to = trim($body['to'] ?? '');
            $toName = trim($body['toName'] ?? '');
            $subject = trim($body['subject'] ?? '');
            $html = (string)($body['html'] ?? '');
            if ($to === '' || $subject === '' || $html === '') json_error('to, subject und html sind erforderlich.');
            if (!filter_var($to, FILTER_VALIDATE_EMAIL)) json_error('Ungueltige Empfaenger-Adresse.');

            $smtp = get_sync_config($pdo)['smtp'] ?? [];
            if (empty($smtp['server']) || empty($smtp['username']) || empty($smtp['password']) || empty($smtp['senderEmail'])) {
                json_error('SMTP ist in den Einstellungen noch nicht vollstaendig ausgefuellt (Server, Benutzername, Passwort, Absender-E-Mail).');
            }
            try {
                $mailer = new SmtpMailer($smtp['server'], (int)($smtp['port'] ?: 587), $smtp['username'], $smtp['password']);
                $mailer->send($to, $toName, $smtp['senderEmail'], $smtp['senderName'] ?? $smtp['senderEmail'], $subject, $html,
                    (string)$smtp['senderEmail'], mail_invitation($pdo, (int)($body['card_id'] ?? 0)));
            } catch (Throwable $e) {
                json_error('Mail konnte nicht gesendet werden: ' . $e->getMessage());
            }
            json_ok(['ok' => true]);
            break;

        case 'users_list':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $users = $pdo->query('SELECT id, username, full_name, role FROM users ORDER BY username')->fetchAll();
            json_ok(['users' => $users]);
            break;

        case 'users_create':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $newUsername = trim($body['username'] ?? '');
            $newPassword = (string)($body['password'] ?? '');
            $newFullName = trim($body['fullName'] ?? '') ?: $newUsername;
            $newRole = ($body['role'] ?? 'user') === 'admin' ? 'admin' : 'user';
            if ($newUsername === '' || strlen($newPassword) < 8) {
                json_error('Benutzername erforderlich, Passwort mindestens 8 Zeichen.', 400);
            }
            try {
                $pdo->prepare('INSERT INTO users (username, full_name, password_hash, role) VALUES (?, ?, ?, ?)')
                    ->execute([$newUsername, $newFullName, password_hash($newPassword, PASSWORD_DEFAULT), $newRole]);
            } catch (PDOException $e) {
                json_error('Benutzername bereits vergeben.', 409);
            }
            log_audit($pdo, $username, 'users', $newUsername, 'ganzer Benutzer', 'created', null, $newUsername);
            json_ok(['status' => 'ok']);
            break;

        case 'users_delete':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $targetId = (int)($body['id'] ?? 0);
            if ($targetId === (int)$_SESSION['user_id']) json_error('Der eigene Benutzer kann nicht entfernt werden.', 400);
            $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$targetId]);
            log_audit($pdo, $username, 'users', (string)$targetId, 'ganzer Benutzer', 'deleted', null, null);   // laufende Sitzungen enden mit der naechsten Anfrage
            json_ok(['status' => 'ok']);
            break;

        case 'users_set_role':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $targetId = (int)($body['id'] ?? 0);
            $newRole = ($body['role'] ?? 'user') === 'admin' ? 'admin' : 'user';
            if ($targetId === (int)$_SESSION['user_id'] && $newRole !== 'admin') {
                json_error('Die eigene Admin-Rolle kann nicht selbst entzogen werden.', 400);
            }
            $pdo->prepare('UPDATE users SET role = ? WHERE id = ?')->execute([$newRole, $targetId]);
            json_ok(['status' => 'ok']);
            break;

        case 'users_set_fullname':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $targetId = (int)($body['id'] ?? 0);
            $newFullName = trim($body['fullName'] ?? '');
            if ($newFullName === '') json_error('Name darf nicht leer sein.', 400);
            $pdo->prepare('UPDATE users SET full_name = ? WHERE id = ?')->execute([$newFullName, $targetId]);
            json_ok(['status' => 'ok']);
            break;

        case 'users_set_password':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $targetId = (int)($body['id'] ?? 0);
            $newPassword = (string)($body['password'] ?? '');
            if (strlen($newPassword) < 8) json_error('Passwort muss mindestens 8 Zeichen haben.', 400);
            $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($newPassword, PASSWORD_DEFAULT), $targetId]);
            $pdo->prepare('DELETE FROM remember_tokens WHERE user_id = ?')->execute([$targetId]);   // alle Geraete muessen sich neu anmelden
            json_ok(['status' => 'ok']);
            break;

        case 'invalidate_all_remember_tokens':
            // Notfall-Schalter: alle "Geraet vertrauen"-Cookies fuer ALLE Benutzer auf
            // einmal ungueltig machen (z.B. bei Verdacht auf ein gestohlenes Cookie) - jeder
            // muss sich danach wieder mit Passwort neu anmelden. Bewusst NICHT Teil des
            // normalen Logouts (der loescht weiterhin nur das eigene Cookie), sondern ein
            // eigener, admin-only Knopf in den Einstellungen.
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $count = (int)$pdo->query('SELECT COUNT(*) FROM remember_tokens')->fetchColumn();
            $pdo->exec('DELETE FROM remember_tokens');
            log_audit($pdo, $username, 'remember_tokens', 'alle', 'alle Cookies', 'deleted', null, (string)$count);
            json_ok(['status' => 'ok', 'count' => $count]);
            break;

        case 'ws_token':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            json_ok(['token' => ws_token_make($username)]);
            break;

        case 'state':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            json_ok(assemble_full_state($pdo));
            break;

        case 'logout':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            do_logout();
            json_ok(['status' => 'ok']);
            break;

        case 'patch':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $table = $body['table'] ?? '';
            $id = (int)($body['id'] ?? 0);
            $field = $body['field'] ?? '';
            $expectedOld = $body['expected_old'] ?? null;
            $newValue = $body['new_value'] ?? null;
            if (!isset(PATCHABLE_FIELDS[$table]) || !in_array($field, PATCHABLE_FIELDS[$table], true)) {
                json_error("Feld '$field' ist fuer $table nicht erlaubt.", 400);
            }
            $column = resolve_column($table, $field);
            $pdo->beginTransaction();
            if ($table === 'show_dates' && $field === 'dates') {
                $st = $pdo->prepare('SELECT dates_json FROM show_dates WHERE id = ? FOR UPDATE');
                $st->execute([$id]);
                $row = $st->fetch();
                if (!$row) { $pdo->rollBack(); json_error('Der Eintrag existiert nicht mehr (wurde inzwischen geloescht).', 404); }
                $cur = current_show_dates($pdo, $id, $row['dates_json']);
                if (json_encode($cur) !== json_encode(norm_show_dates($expectedOld)) && json_encode($cur) !== json_encode(norm_show_dates($newValue))) {
                    $pdo->rollBack();
                    json_error('Der Wert wurde inzwischen von anderer Seite geaendert.', 409, ['current_value' => $cur]);
                }
                $newValue = norm_show_dates($newValue);
                $pdo->prepare('UPDATE show_dates SET dates_json = ?, version = version + 1 WHERE id = ?')->execute([json_encode($newValue), $id]);
                $pdo->commit();
                log_audit($pdo, $username, $table, (string)$id, $field, 'changed', null, json_encode($newValue));
                notify_change('patch', ['table' => $table, 'id' => $id, 'field' => $field, 'value' => $newValue, 'username' => $username]);
                json_ok(['status' => 'ok']);
                break;
            }
            $result = cas_update($pdo, $table, $id, $column, $expectedOld, $newValue);
            if ($result['status'] === 'ok') {
                $newValue = $result['value'];   // einheitliche Form - so sehen ihn auch die anderen Browser
                log_audit($pdo, $username, $table, (string)$id, $field, 'changed', $expectedOld, $newValue);
            } elseif ($result['status'] === 'conflict') {
                log_audit($pdo, $username, $table, (string)$id, $field, 'conflict', $result['current_value'], $newValue);
            }
            $pdo->commit();
            if ($result['status'] === 'conflict') {
                json_error('Der Wert wurde inzwischen von anderer Seite geaendert.', 409, ['current_value' => $result['current_value']]);
            }
            if ($result['status'] === 'not_found') {
                json_error('Der Eintrag existiert nicht mehr (wurde inzwischen geloescht).', 404);
            }
            notify_change('patch', ['table' => $table, 'id' => $id, 'field' => $field, 'value' => $newValue, 'username' => $username]);
            json_ok(['status' => 'ok']);
            break;

        case 'create':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $result = handle_create($pdo, $body, $username);
            notify_change('create', array_merge(['entity' => $body['entity'] ?? ''], $result));
            json_ok($result);
            break;

        case 'upload_file':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            if (empty($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) {
                json_error('Datei-Upload fehlgeschlagen (evtl. zu gross oder kein Feld "file").');
            }
            $sectionId = (int)($_POST['section_id'] ?? 0);
            if (!$sectionId) json_error('Keine Sektion angegeben.', 400);
            $f = $_FILES['file'];
            $maxBytes = 15 * 1024 * 1024;
            if ($f['size'] > $maxBytes) json_error('Datei zu gross (max. 15 MB).');
            $ext = strtolower(pathinfo($f['name'], PATHINFO_EXTENSION));
            $allowed = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'txt'];
            if (!in_array($ext, $allowed, true)) json_error('Dateityp nicht erlaubt.');

            $uploadsBase = uploads_base();
            if (!$uploadsBase) json_error('Upload-Ordner fehlt auf dem Server.', 500);
            $subdir = date('Y') . '/' . date('m');
            $targetDir = $uploadsBase . '/' . $subdir;
            if (!is_dir($targetDir)) mkdir($targetDir, 0755, true);
            $storedFilename = $subdir . '/' . bin2hex(random_bytes(12)) . '.' . $ext;
            if (!move_uploaded_file($f['tmp_name'], $uploadsBase . '/' . $storedFilename)) {
                json_error('Datei konnte nicht gespeichert werden.');
            }
            $chk = $pdo->prepare('SELECT 1 FROM sections WHERE id = ?'); $chk->execute([$sectionId]);
            if (!$chk->fetchColumn()) { @unlink($uploadsBase . '/' . $storedFilename); json_error('Die Sektion existiert nicht (mehr).', 404); }
            $stmt = $pdo->prepare('INSERT INTO files (section_id, name, stored_filename, position) VALUES (?, ?, ?, ?)');
            $stmt->execute([$sectionId, $f['name'], $storedFilename, (int)($_POST['position'] ?? 0)]);
            $id = (int)$pdo->lastInsertId();
            log_audit($pdo, $username, 'files', (string)$id, 'ganze Datei', 'created', null, $f['name']);
            notify_change('create', ['entity' => 'file', 'id' => $id, 'section_id' => $sectionId, 'username' => $username]);
            json_ok(['id' => $id, 'name' => $f['name'], 'section_id' => $sectionId]);
            break;

        case 'download_file':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            $fileId = (int)($_GET['id'] ?? 0);
            $stmt = $pdo->prepare('SELECT name, stored_filename FROM files WHERE id = ?');
            $stmt->execute([$fileId]);
            $row = $stmt->fetch();
            if (!$row) json_error('Datei nicht gefunden.', 404);
            $target = stored_path($row['stored_filename']);
            if (!$target) json_error('Datei nicht gefunden.', 404);
            $ext = strtolower(pathinfo($target, PATHINFO_EXTENSION));
            $mimeMap = [
                'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'png' => 'image/png',
                'gif' => 'image/gif', 'webp' => 'image/webp', 'pdf' => 'application/pdf',
                'txt' => 'text/plain; charset=utf-8',
            ];
            $inline = !empty($_GET['inline']);
            header('Content-Type: ' . ($mimeMap[$ext] ?? 'application/octet-stream'));
            header('Content-Disposition: ' . ($inline ? 'inline' : 'attachment') . '; filename="' . preg_replace('/[^\x20-\x7E]|["\\\\]/', '_', basename($row['name'])) . '"; filename*=UTF-8\'\'' . rawurlencode(basename($row['name'])));
            header('Content-Length: ' . filesize($target));
            readfile($target);
            exit;

        case 'delete':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $table = $body['table'] ?? '';
            $id = (int)($body['id'] ?? 0);
            if (!in_array($table, DELETABLE_TABLES, true)) json_error("Tabelle '$table' ist nicht loeschbar.", 400);
            if ($table === 'columns_tbl') {
                $st = $pdo->prepare('SELECT (SELECT COUNT(*) FROM cards WHERE column_id = ?) + (SELECT COUNT(*) FROM cities ci WHERE ci.column_id = ? AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.city_name = ci.name))');
                $st->execute([$id, $id]);
                if ((int)$st->fetchColumn() > 0) json_error('Die Spalte enthält noch Städte oder Plätze - erst verschieben oder löschen.', 400);
            }
            // Dateien auf der Platte erst entfernen, wenn die Zeilen wirklich weg sind (auch bei ganzen Sektionen/Karten)
            $stored = stored_files_below($pdo, $table, $id);
            // DAV: nichts vorzumerken - der Sync-Dienst vergleicht Soll und Ist und loescht, was es hier nicht mehr gibt.
            $pdo->prepare("DELETE FROM `$table` WHERE id = ?")->execute([$id]);
            if ($table === 'cards') $pdo->prepare("DELETE FROM history WHERE entity_type = 'card' AND entity_id = ?")->execute([(string)$id]);
            unlink_stored($stored);
            log_audit($pdo, $username, $table, (string)$id, 'ganze Zeile', 'deleted', null, null);
            notify_change('delete', ['table' => $table, 'id' => $id, 'username' => $username]);
            json_ok(['status' => 'ok']);
            break;

        case 'test_connection':
            // Verbindungstest mit den (noch ungespeicherten) Werten aus dem Formular - nur Admins.
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $type = (string)($body['type'] ?? '');
            $c = is_array($body['config'] ?? null) ? $body['config'] : [];
            if ($type === 'smtp') {
                if (empty($c['server']) || empty($c['username']) || empty($c['password'])) json_ok(['ok' => true, 'success' => false, 'message' => 'Server, Benutzername und Passwort ausfüllen.']);
                try {
                    (new SmtpMailer((string)$c['server'], (int)($c['port'] ?: 587), (string)$c['username'], (string)$c['password']))->test();
                    json_ok(['ok' => true, 'success' => true, 'message' => 'Verbindung und Anmeldung erfolgreich.']);
                } catch (Throwable $e) {
                    json_ok(['ok' => true, 'success' => false, 'message' => $e->getMessage()]);
                }
            } elseif ($type === 'caldav' || $type === 'carddav') {
                $r = dav_test((string)($c['url'] ?? ''), (string)($c['username'] ?? ''), (string)($c['password'] ?? ''), $type);
                json_ok(['ok' => true, 'success' => $r['ok'], 'message' => $r['message']]);
            } else {
                json_error('Unbekannter Typ.', 400);
            }
            break;

        case 'sync_request':
            // "Jetzt synchronisieren": die App spricht nie selbst mit dem DAV-Server, sie beauftragt nur den Sync-Dienst.
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $type = (string)($body['type'] ?? '');
            if (!in_array($type, ['caldav', 'carddav'], true)) json_error('Unbekannter Typ.', 400);
            $pdo->prepare('UPDATE dav_state SET requested_at = NOW(3) WHERE type = ?')->execute([$type]);
            json_ok(['ok' => true]);
            break;

        case 'sync_status':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $rows = $pdo->query("SELECT s.type, (s.requested_at IS NOT NULL) AS pending, UNIX_TIMESTAMP(s.last_ok_at) AS last_ok, s.last_error, s.last_synced, s.last_deleted,
                                        (s.heartbeat_at > NOW() - INTERVAL 120 SECOND) AS alive, (SELECT COUNT(*) FROM dav_objects o WHERE o.type = s.type) AS objects FROM dav_state s")->fetchAll();
            $out = [];
            foreach ($rows as $row) $out[$row['type']] = ['pending' => (bool)$row['pending'], 'last_ok' => $row['last_ok'] !== null ? (int)$row['last_ok'] : null, 'error' => $row['last_error'],
                'synced' => (int)$row['last_synced'], 'deleted' => (int)$row['last_deleted'], 'alive' => (bool)$row['alive'], 'objects' => (int)$row['objects']];
            json_ok($out);
            break;

        case 'audit_log':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $where = []; $args = [];
            if (($_GET['entity_id'] ?? '') !== '') { $where[] = '(entity_id = ? OR username = ?)'; $args[] = $_GET['entity_id']; $args[] = $_GET['entity_id']; }
            if (($_GET['action_type'] ?? '') !== '') { $where[] = 'action = ?'; $args[] = $_GET['action_type']; }
            $limit = min(500, max(1, (int)($_GET['limit'] ?? 200)));
            $st = $pdo->prepare('SELECT UNIX_TIMESTAMP(created_at) AS ts, username, entity_type, entity_id, field, action, old_value, new_value FROM audit_log'
                . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . " ORDER BY id DESC LIMIT $limit");
            $st->execute($args);
            json_ok(['entries' => $st->fetchAll()]);
            break;

        case 'replace_list':
            // Fuer Listen ohne sinnvolle eigene Kennung aus Nutzersicht (Telefonnummern,
            // E-Mails) - ersetzt die komplette Liste eines Elternteils in einem Rutsch,
            // statt dass der Client einzelne Zeilen-IDs kennen muesste.
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $entity = $body['entity'] ?? '';
            $tables = ['contact_phone' => ['contact_phones', 'contact_id', 'phone'], 'contact_email' => ['contact_emails', 'contact_id', 'email']];
            if (!isset($tables[$entity])) json_error("Unbekannte Liste '$entity'.", 400);
            [$table, $parentField, $valueField] = $tables[$entity];
            $parentId = (int)($body['parent_id'] ?? 0);
            $values = array_values(array_filter((array)($body['values'] ?? []), fn($v) => $v !== ''));
            $pdo->beginTransaction();
            $chk = $pdo->prepare('SELECT 1 FROM contacts WHERE id = ? FOR UPDATE'); $chk->execute([$parentId]);   // sperrt den Kontakt, auch wenn die Liste noch leer ist
            if (!$chk->fetchColumn()) { $pdo->rollBack(); json_error('Der Eintrag existiert nicht mehr (wurde inzwischen geloescht).', 404); }
            // Compare-and-swap wie bei einzelnen Feldern: nur ersetzen, wenn die Liste noch so aussieht,
            // wie der Client sie zuletzt gesehen hat - sonst wuerde eine veraltete Liste neuere Eintraege
            // anderer Nutzer ueberschreiben.
            if (array_key_exists('expected_old', $body)) {
                $cur = $pdo->prepare("SELECT `$valueField` FROM `$table` WHERE `$parentField` = ? ORDER BY position, id FOR UPDATE");
                $cur->execute([$parentId]);
                $currentList = array_values(array_filter($cur->fetchAll(PDO::FETCH_COLUMN), fn($v) => $v !== ''));
                $expected = array_values(array_filter((array)$body['expected_old'], fn($v) => $v !== ''));
                if ($currentList !== $expected && $currentList !== array_map('strval', $values)) {
                    $pdo->rollBack();
                    json_error('Die Liste wurde inzwischen von anderer Seite geaendert.', 409, ['current_value' => $currentList]);
                }
            }
            $pdo->prepare("DELETE FROM `$table` WHERE `$parentField` = ?")->execute([$parentId]);
            $ins = $pdo->prepare("INSERT INTO `$table` (`$parentField`, `$valueField`, position) VALUES (?, ?, ?)");
            foreach ($values as $i => $v) { $ins->execute([$parentId, $v, $i]); }
            $pdo->commit();
            notify_change('replace_list', ['entity' => $entity, 'parent_id' => $parentId, 'values' => $values, 'username' => $username]);
            json_ok(['status' => 'ok']);
            break;

        case 'patch_settings':
            // Einstellungen (Organisationsname, Mail-Vorlage, CalDAV/CardDAV/SMTP, ...) -
            // eine einzelne Zeile, mit compare-and-swap (expected_old), wie bei Karten:
            // aendert jemand anders dasselbe Feld inzwischen, gewinnt der Server-Wert (409).
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $fieldMap = [
                'orgName' => 'org_name', 'portfolioLink' => 'portfolio_link', 'mailTemplate' => 'mail_template',
                'sortMode' => 'sort_mode', 'auditLogEnabled' => 'audit_log_enabled', 'syncConfig' => 'sync_config',
            ];
            $field = $body['field'] ?? '';
            if (!isset($fieldMap[$field])) json_error("Unbekanntes Einstellungsfeld '$field'.", 400);
            // syncConfig enthaelt Zugangsdaten (CalDAV/CardDAV/SMTP-Passwoerter) - nur Admins
            // duerfen das aendern, genau wie sie es als Einzige zu sehen bekommen.
            if ($field === 'syncConfig') require_admin();
            $column = $fieldMap[$field];
            $value = $body['value'] ?? null;
            $wanted = $value;
            if ($field === 'syncConfig') $value = sync_config_encode($value);   // Passwoerter verschluesselt ablegen
            elseif ($field === 'auditLogEnabled') $value = $value ? 1 : 0;
            // Compare-and-swap: nur wenn der Client seinen Ausgangswert mitschickt (expected_old). Weicht der
            // aktuelle Wert ab, hat jemand anders inzwischen geaendert -> 409, der Server-Wert gewinnt.
            if (array_key_exists('expected_old', $body)) {
                $pdo->beginTransaction();
                $cur = $pdo->query("SELECT `$column` FROM settings WHERE id = 1 FOR UPDATE")->fetchColumn();
                $norm = function ($v) use (&$norm) {
                    if (is_array($v)) { ksort($v); return array_map($norm, $v); }
                    return $v;
                };
                if ($field === 'syncConfig') {
                    $curVal = sync_config_decode($cur === null ? '' : (string)$cur);
                    $same = json_encode(sync_config_norm($curVal)) === json_encode(sync_config_norm($body['expected_old'] ?? []))
                        || json_encode(sync_config_norm($curVal)) === json_encode(sync_config_norm($wanted));
                } elseif ($field === 'auditLogEnabled') {
                    $curVal = (int)$cur; $same = $curVal === (int)(bool)$body['expected_old'] || $curVal === $value;
                    $curVal = (bool)$curVal;
                } else {
                    $curVal = $cur === null ? '' : (string)$cur;
                    $same = $curVal === (string)($body['expected_old'] ?? '') || $curVal === (string)$value;
                }
                if (!$same) {
                    $pdo->rollBack();
                    json_error('Die Einstellung wurde inzwischen von anderer Seite geaendert.', 409, ['current_value' => $curVal]);
                }
                $pdo->prepare("UPDATE settings SET `$column` = ? WHERE id = 1")->execute([$value]);
                $pdo->commit();
            } else {
                $pdo->prepare("UPDATE settings SET `$column` = ? WHERE id = 1")->execute([$value]);
            }
            log_audit($pdo, $username, 'settings', $field, $field, 'changed', null, ($field !== 'syncConfig' && is_scalar($value)) ? (string)$value : null);   // nie Zugangsdaten loggen
            // WICHTIG: bei syncConfig NICHT den tatsaechlichen Wert (Passwoerter!) an alle
            // verbundenen Browser verteilen - der WebSocket-Dienst kennt keine Nutzerrollen,
            // er wuerde sonst auch Nicht-Admins die neuen Zugangsdaten in Echtzeit zuschicken.
            // Stattdessen nur ein "es hat sich was geaendert"-Signal ohne Wert; Admin-Browser
            // holen sich den echten Stand beim naechsten eigenen Speichern/Laden.
            $notifyValue = $field === 'syncConfig' ? null : ($body['value'] ?? null);
            notify_change('patch_settings', ['field' => $field, 'value' => $notifyValue, 'username' => $username]);
            json_ok(['status' => 'ok']);
            break;

        case 'create_city':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $name = trim((string)($body['name'] ?? ''));
            if ($name === '') json_error('Name darf nicht leer sein.', 400);
            $columnId = isset($body['column_id']) ? (int)$body['column_id'] : null;
            // ON DUPLICATE statt nur INSERT IGNORE: falls die Stadt inzwischen schon (z.B.
            // ueber einen Platz) existiert, wird die Spalten-Zuordnung trotzdem nicht
            // ueberschrieben (COALESCE behaelt den vorhandenen Wert) - "erstellt unter
            // Spalte X" gilt nur beim allerersten Anlegen.
            $stmt = $pdo->prepare('INSERT INTO cities (name, column_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE column_id = COALESCE(column_id, VALUES(column_id))');
            $stmt->execute([$name, $columnId]);
            $st = $pdo->prepare('SELECT name FROM cities WHERE name = ?'); $st->execute([$name]);
            $name = (string)$st->fetchColumn();   // gab es sie schon in anderer Schreibweise, gilt die vorhandene
            log_audit($pdo, $username, 'cities', $name, 'ganze Stadt', 'created', null, $name);
            notify_change('create_city', ['name' => $name, 'column_id' => $columnId, 'username' => $username]);
            json_ok(['status' => 'ok', 'name' => $name]);
            break;

        case 'add_history':
            // Chronik-Eintrag ("Aufgabe ... als erledigt markiert"): Nutzer und Zeit setzt der SERVER (nicht der Browser),
            // danach geht der Eintrag live an alle offenen Browser.
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $type = (string)($body['entity_type'] ?? '');
            $eid = trim((string)($body['entity_id'] ?? ''));
            $text = trim((string)($body['text'] ?? ''));
            $ref = substr((string)($body['ref'] ?? ''), 0, 40);
            if (!in_array($type, ['card', 'city'], true) || $eid === '' || strlen($eid) > 150 || $text === '') json_error('Ungueltiger Chronik-Eintrag.', 400);
            if (mb_strlen($text) > 1000) $text = mb_substr($text, 0, 1000);
            if ($type === 'card') $exists = $pdo->prepare('SELECT 1 FROM cards WHERE id = ?');
            else $exists = $pdo->prepare('SELECT 1 FROM cities WHERE name = ?');
            $exists->execute([$eid]);
            if (!$exists->fetchColumn()) json_error('Eintrag existiert nicht (mehr).', 404);
            $who = trim((string)($_SESSION['full_name'] ?? '')) ?: $username; // Anzeigename, sonst Login
            $pdo->prepare('INSERT INTO history (entity_type, entity_id, username, text) VALUES (?, ?, ?, ?)')->execute([$type, $eid, $who, $text]);
            $hid = (int)$pdo->lastInsertId();
            $ts = (int)$pdo->query('SELECT UNIX_TIMESTAMP(created_at) FROM history WHERE id = ' . $hid)->fetchColumn();
            // Alte Eintraege aufraeumen: je Karte/Stadt hoechstens 200 behalten
            $pdo->prepare('DELETE FROM history WHERE entity_type = ? AND entity_id = ? AND id NOT IN (SELECT id FROM (SELECT id FROM history WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC LIMIT 200) t)')->execute([$type, $eid, $type, $eid]);
            notify_change('history', ['id' => $hid, 'entity_type' => $type, 'entity_id' => $eid, 'username' => $who, 'text' => $text, 'ts' => $ts, 'ref' => $ref]);
            json_ok(['status' => 'ok', 'id' => $hid, 'ts' => $ts, 'username' => $who]);
            break;

        case 'rename_city':
            // Umbenennen bzw. Zusammenfuehren in EINER Transaktion: Plaetze, Stadt-Sektionen (mit allem darin) und Chronik
            // werden nur umgehaengt - keine einzige Zeile wird geloescht oder neu angelegt.
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $old = trim((string)($body['old'] ?? ''));
            $new = trim((string)($body['new'] ?? ''));
            if ($old === '' || $new === '' || $old === $new || mb_strlen($new) > 150) json_error('Ungueltiger Name.', 400);
            $pdo->beginTransaction();
            $st = $pdo->prepare('SELECT name FROM cities WHERE name = ? FOR UPDATE');
            $st->execute([$old]);
            $oldName = $st->fetchColumn();
            if ($oldName === false) { $pdo->rollBack(); json_error('Diese Stadt existiert nicht mehr.', 404); }
            $st->execute([$new]);
            $target = $st->fetchColumn();
            if ($target === $oldName) {   // nur Gross-/Kleinschreibung oder Umlaut geaendert: fuer die Datenbank derselbe Schluessel -> ueber Zwischennamen
                $tmp = 'tmp-' . bin2hex(random_bytes(8));
                move_city($pdo, $oldName, $tmp);
                move_city($pdo, $tmp, $new);
            } else {
                if ($target !== false) $new = $target;
                move_city($pdo, $oldName, $new);
            }
            log_audit($pdo, $username, 'cities', $new, 'Name', 'changed', $oldName, $new);
            $pdo->commit();
            notify_change('rename_city', ['old' => $oldName, 'new' => $new, 'username' => $username]);
            json_ok(['status' => 'ok', 'name' => $new, 'merged' => $target !== false && $target !== $oldName]);
            break;

        case 'delete_city':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $name = (string)($body['name'] ?? '');
            $st = $pdo->prepare('SELECT COUNT(*) FROM cards WHERE city_name = ?');
            $st->execute([$name]);
            if ((int)$st->fetchColumn() > 0) json_error('In dieser Stadt gibt es noch Plätze (evtl. gerade von jemand anderem angelegt).', 400);
            $st = $pdo->prepare('SELECT f.stored_filename FROM files f JOIN sections s ON f.section_id = s.id WHERE s.city_name = ?');
            $st->execute([$name]);
            $stored = $st->fetchAll(PDO::FETCH_COLUMN);
            $pdo->prepare('DELETE FROM cities WHERE name = ?')->execute([$name]);
            $pdo->prepare("DELETE FROM history WHERE entity_type = 'city' AND entity_id = ?")->execute([$name]);
            unlink_stored($stored);
            log_audit($pdo, $username, 'cities', $name, 'ganze Stadt', 'deleted', $name, null);
            notify_change('delete_city', ['name' => $name, 'username' => $username]);
            json_ok(['status' => 'ok']);
            break;

        case 'reorder_list':
            // Batch-Umsortierung (z.B. Drag&Drop einer ganzen Liste) - effizienter als N
            // einzelne "patch"-Aufrufe fuer die Positionsspalte. items: [{table, id, position}]
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $items = $body['items'] ?? [];
            $pdo->beginTransaction();
            usort($items, fn($a, $b) => (int)$a['id'] <=> (int)$b['id']);   // feste Reihenfolge, damit sich gleichzeitige Umsortierungen nicht verklemmen
            foreach ($items as $item) {
                $table = $item['table'] ?? '';
                if (!isset(PATCHABLE_FIELDS[$table]) || !in_array('position', PATCHABLE_FIELDS[$table], true)) continue;
                $pdo->prepare("UPDATE `$table` SET position = ? WHERE id = ?")->execute([(int)$item['position'], (int)$item['id']]);
            }
            $pdo->commit();
            notify_change('reorder', ['items' => $items, 'username' => $username]);
            json_ok(['status' => 'ok']);
            break;

        default:
            json_error('Unbekannte Aktion.', 404);
    }
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    error_log('API-Fehler (' . $action . '): ' . $e->getMessage());
    $dbCode = $e instanceof PDOException ? (int)($e->errorInfo[1] ?? 0) : 0;
    if ($dbCode === 1406) json_error('Die Eingabe ist zu lang.', 400);
    if ($dbCode === 1452) json_error('Das zugehörige Element existiert nicht mehr (wurde inzwischen gelöscht).', 404);
    if ($dbCode === 1213 || $dbCode === 1205) json_error('Gerade viel los - bitte gleich nochmal speichern.', 503);
    json_error('Interner Fehler.', 500);
}

// Alles, was an einer Stadt haengt, an einen anderen Namen haengen (nur innerhalb einer Transaktion aufrufen)
function move_city(PDO $pdo, string $old, string $new): void
{
    $pdo->prepare('INSERT INTO cities (name, column_id, created_at) SELECT ?, column_id, created_at FROM cities o WHERE o.name = ? ON DUPLICATE KEY UPDATE column_id = COALESCE(cities.column_id, VALUES(column_id))')->execute([$new, $old]);
    $pdo->prepare('UPDATE cards SET city_name = ? WHERE city_name = ?')->execute([$new, $old]);
    $pdo->prepare('UPDATE sections SET city_name = ? WHERE city_name = ?')->execute([$new, $old]);
    $pdo->prepare("UPDATE history SET entity_id = ? WHERE entity_type = 'city' AND entity_id = ?")->execute([$new, $old]);
    $pdo->prepare('DELETE FROM cities WHERE name = ?')->execute([$old]);
}

// Im Container /config/uploads: ausserhalb des Web-Ordners, dauerhaft und im Backup enthalten.
function uploads_base(): ?string { return realpath(getenv('UPLOADS_DIR') ?: __DIR__ . '/uploads') ?: null; }
function stored_path(string $stored): ?string
{
    $base = uploads_base();
    $t = $base ? realpath($base . '/' . $stored) : false;
    return $t && strpos($t, $base . '/') === 0 && is_file($t) ? $t : null;
}
function stored_files_below(PDO $pdo, string $table, int $id): array
{
    $sql = ['files' => 'SELECT stored_filename FROM files WHERE id = ?',
            'sections' => 'SELECT stored_filename FROM files WHERE section_id = ?',
            'cards' => 'SELECT f.stored_filename FROM files f JOIN sections s ON f.section_id = s.id WHERE s.card_id = ?'][$table] ?? null;
    if ($sql === null) return [];
    $st = $pdo->prepare($sql); $st->execute([$id]);
    return $st->fetchAll(PDO::FETCH_COLUMN);
}
function unlink_stored(array $stored): void { foreach ($stored as $f) if ($p = stored_path((string)$f)) @unlink($p); }

// Kalendereinladung zur Serienmail: die Show-Termine der Karte als .ics (leer = keine Termine, kein Anhang)
function mail_invitation(PDO $pdo, int $cardId): string
{
    if (!$cardId) return '';
    $st = $pdo->prepare('SELECT city_name, place_name FROM cards WHERE id = ?'); $st->execute([$cardId]);
    $card = $st->fetch();
    if (!$card) return '';
    $st = $pdo->prepare('SELECT id, mode, date, end_date, dates_json FROM show_dates WHERE card_id = ? ORDER BY position, id'); $st->execute([$cardId]);
    $events = [];
    foreach ($st->fetchAll() as $sd) {
        $base = ['summary' => 'Show ' . $card['place_name'] . ', ' . $card['city_name']];
        if ($sd['mode'] === 'range') {
            if ($sd['date']) $events[] = $base + ['uid' => "show-{$sd['id']}@eventorg", 'date' => $sd['date'], 'end_date' => $sd['end_date'] ?: $sd['date']];
        } else foreach (current_show_dates($pdo, (int)$sd['id'], $sd['dates_json']) as $i => $d) {
            $events[] = $base + ['uid' => "show-{$sd['id']}-$i@eventorg", 'start' => $d['date'] . ' ' . $d['time']];
        }
    }
    return $events ? build_calendar($events) : '';
}

function log_audit(PDO $pdo, string $username, string $entityType, string $entityId, string $field, string $action, $old, $new): void
{
    $settings = $pdo->query('SELECT audit_log_enabled FROM settings WHERE id = 1')->fetch();
    if ($settings && !$settings['audit_log_enabled']) return;
    $stmt = $pdo->prepare('INSERT INTO audit_log (username, entity_type, entity_id, field, action, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?, ?)');
    $fmt = fn($v) => is_bool($v) ? ($v ? 'ja' : 'nein') : (is_null($v) ? null : (string)$v);
    $stmt->execute([$username, $entityType, $entityId, $field, $action, $fmt($old), $fmt($new)]);
}

// Erstellt eine neue Zeile fuer die angegebene Entitaet. Jede Entitaet hat ihre eigenen
// Pflichtfelder - bewusst nicht generisch wie "patch", da eine neue Zeile andere Regeln hat
// (Pflichtfelder, Zugehoerigkeit) als eine Aktualisierung.
// Der Browser schickt beim Anlegen ALLE Felder mit, die INSERTs unten setzen aber nur die Pflichtspalten - der Rest wird
// hier in derselben Transaktion nachgetragen. Ein Fehler bricht das Anlegen ab, statt still Werte zu verlieren.
function apply_create_extras(PDO $pdo, string $table, int $id, array $body): void
{
    $skip = $table === 'cards' ? ['group_name', 'subgroup_name'] : [];
    $refs = ['linked_task_id' => 'checklist_items', 'mainContactId' => 'contacts'];
    $sets = []; $vals = [];
    foreach (PATCHABLE_FIELDS[$table] ?? [] as $f) {
        if (in_array($f, $skip, true) || !isset($body[$f])) continue;   // null = Vorgabewert der Datenbank
        $col = resolve_column($table, $f);
        $v = $f === 'dates' ? json_encode(norm_show_dates($body[$f])) : db_value($col, $body[$f]);
        if (isset($refs[$f])) {   // Verweis nur uebernehmen, wenn der Eintrag schon existiert
            $chk = $pdo->prepare('SELECT 1 FROM `' . $refs[$f] . '` WHERE id = ?'); $chk->execute([(int)$v]);
            if (!$chk->fetchColumn()) continue;
        }
        $sets[] = "`$col` = ?"; $vals[] = $v;
    }
    if (!$sets) return;
    $vals[] = $id;
    $pdo->prepare('UPDATE `' . $table . '` SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($vals);
}

// Anlegen ist wiederholbar: jede Anlege-Anfrage traegt einen eindeutigen Schluessel (op_key). Kommt dieselbe Anfrage noch
// einmal (Zeitueberschreitung, erneutes Speichern), gibt es die schon vergebene ID zurueck statt eines Doppelgaengers.
function handle_create(PDO $pdo, array $body, string $username): array
{
    $key = substr((string)($body['op_key'] ?? ''), 0, 64);
    $tables = ['card' => 'cards', 'section' => 'sections', 'contact' => 'contacts', 'appointment' => 'appointments',
               'checklist_item' => 'checklist_items', 'custom_field' => 'custom_fields', 'show_date' => 'show_dates', 'column' => 'columns_tbl'];
    $t = $tables[$body['entity'] ?? ''] ?? null;
    $pdo->beginTransaction();
    if ($key !== '') {
        try { $pdo->prepare('INSERT INTO create_keys (op_key) VALUES (?)')->execute([$key]); }
        catch (PDOException $e) {
            if ((int)($e->errorInfo[1] ?? 0) !== 1062) throw $e;
            $pdo->rollBack();
            $st = $pdo->prepare('SELECT new_id FROM create_keys WHERE op_key = ?'); $st->execute([$key]);
            return ['id' => (int)$st->fetchColumn(), 'repeated' => true];
        }
    }
    $result = handle_create_insert($pdo, $body, $username);
    if ($t) apply_create_extras($pdo, $t, (int)$result['id'], $body);
    if ($key !== '') {
        $pdo->prepare('UPDATE create_keys SET new_id = ? WHERE op_key = ?')->execute([$result['id'], $key]);
        if (random_int(1, 100) === 1) $pdo->exec('DELETE FROM create_keys WHERE created_at < NOW() - INTERVAL 7 DAY');
    }
    $pdo->commit();
    return $result;
}

function handle_create_insert(PDO $pdo, array $body, string $username): array
{
    $entity = $body['entity'] ?? '';
    switch ($entity) {
        case 'card':
            $chk = $pdo->prepare('SELECT name FROM cities WHERE name = ?'); $chk->execute([$body['city_name']]);
            $body['city_name'] = $chk->fetchColumn() ?: $body['city_name'];
            $stmt = $pdo->prepare('INSERT INTO cards (column_id, city_name, place_name, position) VALUES (?, ?, ?, ?)');
            $stmt->execute([(int)$body['column_id'], $body['city_name'], $body['place_name'] ?? 'Neuer Platz', (int)($body['position'] ?? 0)]);
            $id = (int)$pdo->lastInsertId();
            log_audit($pdo, $username, 'cards', (string)$id, 'ganze Karte', 'created', null, $body['place_name'] ?? '');
            return ['id' => $id];

        case 'section':
            $stmt = $pdo->prepare('INSERT INTO sections (card_id, city_name, name, position) VALUES (?, ?, ?, ?)');
            $stmt->execute([$body['card_id'] ?? null, $body['city_name'] ?? null, $body['name'] ?? 'Neue Sektion', (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'contact':
            $stmt = $pdo->prepare('INSERT INTO contacts (section_id, vorname, nachname, position) VALUES (?, ?, ?, ?)');
            $stmt->execute([(int)$body['section_id'], $body['vorname'] ?? '', $body['nachname'] ?? '', (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'contact_phone':
            $stmt = $pdo->prepare('INSERT INTO contact_phones (contact_id, phone, position) VALUES (?, ?, ?)');
            $stmt->execute([(int)$body['contact_id'], $body['phone'] ?? '', (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'contact_email':
            $stmt = $pdo->prepare('INSERT INTO contact_emails (contact_id, email, position) VALUES (?, ?, ?)');
            $stmt->execute([(int)$body['contact_id'], $body['email'] ?? '', (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'appointment':
            $stmt = $pdo->prepare('INSERT INTO appointments (section_id, title, position) VALUES (?, ?, ?)');
            $stmt->execute([(int)$body['section_id'], $body['title'] ?? 'Neuer Termin', (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'checklist_item':
            $stmt = $pdo->prepare('INSERT INTO checklist_items (section_id, text, position) VALUES (?, ?, ?)');
            $stmt->execute([(int)$body['section_id'], $body['text'] ?? '', (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'custom_field':
            $stmt = $pdo->prepare('INSERT INTO custom_fields (section_id, name, value, position) VALUES (?, ?, ?, ?)');
            $stmt->execute([(int)$body['section_id'], $body['name'] ?? '', norm_value('value', $body['value'] ?? ''), (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'show_date':
            $stmt = $pdo->prepare('INSERT INTO show_dates (card_id, mode, date, end_date, position) VALUES (?, ?, ?, ?, ?)');
            $stmt->execute([(int)$body['card_id'], $body['mode'] ?? 'exact', $body['date'] ?? null, $body['end_date'] ?? null, (int)($body['position'] ?? 0)]);
            return ['id' => (int)$pdo->lastInsertId()];

        case 'column':
            $stmt = $pdo->prepare('INSERT INTO columns_tbl (title, position, color) VALUES (?, ?, ?)');
            $stmt->execute([$body['title'] ?? 'Neue Spalte', (int)($body['position'] ?? 0), $body['color'] ?? null]);
            return ['id' => (int)$pdo->lastInsertId()];

        default:
            json_error("Unbekannte Entitaet '$entity'.", 400);
    }
    return [];
}

// Baut den kompletten, verschachtelten Board-Zustand aus den einzelnen Tabellen zusammen -
// bewusst mehrere einfache Abfragen statt einem grossen JOIN (uebersichtlicher, und die
// Datenmengen sind fuer diese Anwendungsgroesse unproblematisch). Die Form entspricht
// bewusst weitgehend der alten JSON-Struktur aus v1, damit die Oberflaeche grosse Teile
// ihrer bestehenden Anzeige-Logik unveraendert weiterverwenden kann - geaendert hat sich vor
// allem WIE gespeichert wird (gezielt statt als ganzer Block), nicht wie es angezeigt wird.
function assemble_full_state(PDO $pdo): array
{
    $pdo->beginTransaction();   // ein einziger, in sich stimmiger Schnappschuss ueber alle Tabellen
    $columns = $pdo->query('SELECT id, title, position, color FROM columns_tbl ORDER BY position, id')->fetchAll();
    $cards = $pdo->query('SELECT * FROM cards ORDER BY position, id')->fetchAll();
    $sections = $pdo->query('SELECT * FROM sections ORDER BY position, id')->fetchAll();
    $contacts = $pdo->query('SELECT *, UNIX_TIMESTAMP(carddav_synced_at) AS synced_ts FROM contacts ORDER BY position, id')->fetchAll();
    $phones = $pdo->query('SELECT * FROM contact_phones ORDER BY position, id')->fetchAll();
    $emails = $pdo->query('SELECT * FROM contact_emails ORDER BY position, id')->fetchAll();
    $appointments = $pdo->query('SELECT *, UNIX_TIMESTAMP(caldav_synced_at) AS synced_ts FROM appointments ORDER BY position, id')->fetchAll();
    $checklist = $pdo->query('SELECT * FROM checklist_items ORDER BY position, id')->fetchAll();
    $customFields = $pdo->query('SELECT * FROM custom_fields ORDER BY position, id')->fetchAll();
    $files = $pdo->query('SELECT * FROM files ORDER BY position, id')->fetchAll();
    $showDates = $pdo->query('SELECT * FROM show_dates ORDER BY position, id')->fetchAll();
    $showDateEntries = $pdo->query('SELECT * FROM show_date_entries')->fetchAll();
    $cities = $pdo->query('SELECT name, column_id FROM cities')->fetchAll();
    // Neueste 3000 Eintraege; ts = Unix-Zeit (zeitzonenunabhaengig), pro Karte/Stadt spaeter aelteste zuerst und auf die letzten 100 gekappt.
    $history = array_reverse($pdo->query('SELECT id, entity_type, entity_id, username, text, UNIX_TIMESTAMP(created_at) AS ts FROM history ORDER BY id DESC LIMIT 3000')->fetchAll());
    $pdo->commit();
    sync_config_migrate($pdo);
    $settings = $pdo->query('SELECT * FROM settings WHERE id = 1')->fetch();

    $groupBy = function (array $rows, string $key) {
        $out = [];
        foreach ($rows as $r) { $out[$r[$key]][] = $r; }
        return $out;
    };
    $phonesByContact = $groupBy($phones, 'contact_id');
    $emailsByContact = $groupBy($emails, 'contact_id');
    $entriesByShowDate = $groupBy($showDateEntries, 'show_date_id');
    $contactsBySection = $groupBy($contacts, 'section_id');
    $appointmentsBySection = $groupBy($appointments, 'section_id');
    $checklistBySection = $groupBy($checklist, 'section_id');
    $customFieldsBySection = $groupBy($customFields, 'section_id');
    $filesBySection = $groupBy($files, 'section_id');
    $sectionsByCard = $groupBy(array_filter($sections, fn($s) => $s['card_id'] !== null), 'card_id');
    $sectionsByCity = $groupBy(array_filter($sections, fn($s) => $s['city_name'] !== null), 'city_name');
    $showDatesByCard = $groupBy($showDates, 'card_id');
    $historyByEntity = [];
    foreach ($history as $h) { $historyByEntity[$h['entity_type'] . ':' . $h['entity_id']][] = $h; }
    foreach ($historyByEntity as $k => $list) { if (count($list) > 100) $historyByEntity[$k] = array_slice($list, -100); }

    $buildContact = function ($c) use ($phonesByContact, $emailsByContact) {
        $c['phones'] = array_map(fn($p) => $p['phone'], $phonesByContact[$c['id']] ?? []);
        $c['emails'] = array_map(fn($e) => $e['email'], $emailsByContact[$c['id']] ?? []);
        return $c;
    };
    $buildAppointment = function ($a) {
        foreach (DATETIME_COLUMNS as $f) $a[$f] = out_value($f, $a[$f]);
        return $a;
    };
    $buildFile = function ($f) {
        $p = stored_path((string)$f['stored_filename']);
        $f['ext'] = strtolower(pathinfo((string)$f['stored_filename'], PATHINFO_EXTENSION));
        $f['size'] = $p ? (int)filesize($p) : null;
        unset($f['stored_filename']);
        return $f;
    };
    $buildSection = function ($s) use ($contactsBySection, $appointmentsBySection, $checklistBySection, $customFieldsBySection, $filesBySection, $buildContact, $buildAppointment, $buildFile) {
        $s['contacts'] = array_map($buildContact, $contactsBySection[$s['id']] ?? []);
        $s['appointments'] = array_map($buildAppointment, $appointmentsBySection[$s['id']] ?? []);
        $s['checklist'] = $checklistBySection[$s['id']] ?? [];
        $s['customFields'] = $customFieldsBySection[$s['id']] ?? [];
        $s['files'] = array_map($buildFile, $filesBySection[$s['id']] ?? []);
        return $s;
    };
    $buildShowDate = function ($sd) use ($entriesByShowDate) {
        if (!empty($sd['dates_json'])) $sd['dates'] = norm_show_dates(json_decode($sd['dates_json'], true));
        else $sd['dates'] = norm_show_dates(array_map(fn($e) => $e['date'], $entriesByShowDate[$sd['id']] ?? []));
        unset($sd['dates_json']);
        return $sd;
    };

    $cardsOut = array_map(function ($card) use ($sectionsByCard, $showDatesByCard, $buildSection, $buildShowDate, $historyByEntity) {
        // Interne Spaltennamen -> die von der Oberflaeche (aus v1) erwarteten Feldnamen.
        $card['group_name'] = $card['city_name'];
        $card['subgroup_name'] = $card['place_name'];
        $card['placeType'] = $card['place_type'];
        $card['bundeslandOverride'] = $card['bundesland_override'];
        $card['mainContactId'] = $card['main_contact_id'];
        unset($card['city_name'], $card['place_name'], $card['place_type'], $card['bundesland_override'], $card['main_contact_id']);
        $card['sections'] = array_map($buildSection, $sectionsByCard[$card['id']] ?? []);
        $card['show_dates'] = array_map($buildShowDate, $showDatesByCard[$card['id']] ?? []);
        $card['history'] = $historyByEntity['card:' . $card['id']] ?? [];
        return $card;
    }, $cards);

    $cityDataOut = [];
    foreach ($cities as $c) {
        $cityDataOut[$c['name']] = [
            'sections' => array_map($buildSection, $sectionsByCity[$c['name']] ?? []),
            'history' => $historyByEntity['city:' . $c['name']] ?? [],
            'column_id' => $c['column_id'] !== null ? (int)$c['column_id'] : null,
        ];
    }

    // Zugangsdaten (CalDAV/CardDAV/SMTP-Passwoerter, in sync_config gebuendelt) nur an
    // Admins ausliefern - alle anderen angemeldeten Nutzer sehen die restlichen
    // Einstellungen (Organisationsname etc.), aber keine Passwoerter.
    if ($settings && current_user_role() !== 'admin') {
        unset($settings['sync_config']);
    } elseif ($settings && !empty($settings['sync_config'])) {
        // Admin bekommt die Passwoerter entschluesselt (der Client vergleicht sie beim Speichern); verschluesselt liegen sie nur in der DB.
        $settings['sync_config'] = json_encode(sync_config_decode((string)$settings['sync_config']));
    }

    return [
        'columns' => $columns,
        'cards' => $cardsOut,
        'cityData' => $cityDataOut,
        'settings' => $settings,
        'version' => trim((string)@file_get_contents('/opt/eventorg/VERSION')) ?: 'dev',
    ];
}
