<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
require_once __DIR__ . '/sync_engine.php';
require_once __DIR__ . '/smtp_mailer.php';
require_once __DIR__ . '/store.php';

require_login();
$username = current_username();
$pdo = db();
$action = $_GET['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];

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
                    (string)$smtp['senderEmail'], mail_invitation($pdo, (int)($body['place'] ?? 0)));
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
            log_user($pdo, "Benutzer „{$newUsername}“ angelegt");
            json_ok(['status' => 'ok']);
            break;

        case 'users_delete':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            require_admin();
            $body = read_json_body();
            $targetId = (int)($body['id'] ?? 0);
            if ($targetId === (int)$_SESSION['user_id']) json_error('Der eigene Benutzer kann nicht entfernt werden.', 400);
            $st = $pdo->prepare('SELECT username FROM users WHERE id = ?'); $st->execute([$targetId]);
            log_user($pdo, 'Benutzer „' . $st->fetchColumn() . '“ entfernt');
            $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$targetId]);   // laufende Sitzungen enden mit der naechsten Anfrage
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
            $body = read_json_body();
            $targetId = (int)($body['id'] ?? $_SESSION['user_id']);
            if ($targetId !== (int)$_SESSION['user_id']) require_admin();   // den eigenen Namen darf jeder aendern
            $newFullName = mb_substr(trim((string)($body['fullName'] ?? '')), 0, 100);
            if ($newFullName === '') json_error('Bitte einen Namen eingeben.', 400);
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

        case 'password':
            // Eigenes Passwort aendern
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            if (strlen((string)($body['new'] ?? '')) < 8) json_error('Das neue Passwort muss mindestens 8 Zeichen haben.', 400);
            $st = $pdo->prepare('SELECT password_hash FROM users WHERE id = ?'); $st->execute([$_SESSION['user_id']]);
            if (!password_verify((string)($body['old'] ?? ''), (string)$st->fetchColumn())) json_error('Das bisherige Passwort stimmt nicht.', 400);
            $hash = password_hash((string)$body['new'], PASSWORD_DEFAULT);
            $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([$hash, $_SESSION['user_id']]);
            kanban_session_start();
            $_SESSION['pw_mark'] = substr(hash('sha256', $hash), 0, 16);   // alle anderen Geraete fliegen raus, dieses bleibt
            $pdo->prepare('DELETE FROM remember_tokens WHERE user_id = ?')->execute([$_SESSION['user_id']]);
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
            log_user($pdo, 'Alle Geräte abgemeldet');
            json_ok(['status' => 'ok', 'count' => $count]);
            break;

        case 'ws_token':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            json_ok(['token' => ws_token_make($username)]);
            break;

        case 'state':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            sync_config_migrate($pdo);
            json_ok(load_state($pdo, current_user_role() === 'admin'));
            break;

        case 'rev':
            json_ok(['rev' => (int)$pdo->query('SELECT rev FROM meta WHERE id = 1')->fetchColumn(), 'version' => app_version()]);
            break;

        case 'ops':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            json_ok(apply_batch($pdo, (string)($body['bid'] ?? ''), (array)($body['ops'] ?? []), display_name()));
            break;

        case 'journal':
            // Verlauf eines Platzes darf jeder sehen, das ganze Protokoll nur ein Admin
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            $place = (int)($_GET['place'] ?? 0);
            if (!$place) require_admin();
            json_ok(['entries' => journal($pdo, $place ?: null, trim((string)($_GET['find'] ?? '')), (int)($_GET['before'] ?? 0), (int)($_GET['limit'] ?? 60))]);
            break;

        case 'logout':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            do_logout();
            json_ok(['status' => 'ok']);
            break;

        case 'upload_file':
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            if (empty($_FILES['file']) || $_FILES['file']['error'] !== UPLOAD_ERR_OK) json_error('Der Upload ist fehlgeschlagen (evtl. ist die Datei zu groß).');
            json_ok(add_file($pdo, $_FILES['file'], $_POST, display_name(), substr((string)($_POST['by'] ?? ''), 0, 40)));
            break;

        case 'download_file':
            if ($method !== 'GET') json_error('Methode nicht erlaubt.', 405);
            send_file($pdo, (int)($_GET['id'] ?? 0), !empty($_GET['inline']));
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

        case 'patch_settings':
            // Serienmail-Vorlage und Zugangsdaten: gespeichert wird nur, wenn niemand sonst sie inzwischen geaendert hat
            if ($method !== 'POST') json_error('Methode nicht erlaubt.', 405);
            $body = read_json_body();
            $field = (string)($body['field'] ?? '');
            $column = ['mailLink' => 'portfolio_link', 'mailTemplate' => 'mail_template', 'syncConfig' => 'sync_config'][$field] ?? null;
            if (!$column) json_error("Unbekanntes Einstellungsfeld '$field'.", 400);
            if ($field === 'syncConfig') require_admin();
            $value = $body['value'] ?? null;
            $pdo->beginTransaction();
            $cur = $pdo->query("SELECT `$column` FROM settings WHERE id = 1 FOR UPDATE")->fetchColumn();
            if ($field === 'syncConfig') { $curVal = sync_config_decode((string)$cur); $cmp = fn($v) => json_encode(sync_config_norm($v ?? [])); }
            else { $curVal = (string)$cur; $cmp = fn($v) => (string)$v; }
            if (array_key_exists('expected_old', $body) && $cmp($curVal) !== $cmp($body['expected_old']) && $cmp($curVal) !== $cmp($value)) {
                $pdo->rollBack();
                json_error('Das wurde inzwischen von jemand anderem geändert.', 409, ['current_value' => $curVal]);
            }
            $pdo->prepare("UPDATE settings SET `$column` = ? WHERE id = 1")->execute([$field === 'syncConfig' ? sync_config_encode($value) : (string)$value]);   // Passwoerter verschluesselt ablegen
            $pdo->prepare("INSERT INTO journal (username, label, text) VALUES (?, 'Einstellungen', ?)")->execute([display_name(), ['mailLink' => 'Link für die Serienmail', 'mailTemplate' => 'Vorlage der Serienmail', 'syncConfig' => 'Zugangsdaten'][$field] . ' geändert']);
            $pdo->commit();
            notify_change('settings', ['field' => $field, 'user' => display_name()] + ($field === 'syncConfig' ? [] : ['value' => (string)$value]));   // Zugangsdaten nie an alle Browser verteilen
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

function display_name(): string { return trim((string)($_SESSION['full_name'] ?? '')) ?: current_username(); }
function log_user(PDO $pdo, string $text): void { $pdo->prepare("INSERT INTO journal (username, label, text) VALUES (?, 'Benutzer', ?)")->execute([display_name(), $text]); }

// Kalendereinladung zur Serienmail: die Vorstellungen des Platzes als .ics (leer = keine Termine, kein Anhang)
function mail_invitation(PDO $pdo, int $id): string
{
    $st = $pdo->prepare('SELECT city, place, plan_json FROM places WHERE id = ? AND deleted_at IS NULL'); $st->execute([$id]);
    if (!$p = $st->fetch()) return '';
    $base = ['summary' => "Show {$p['place']}, {$p['city']}"]; $out = [];
    $plan = json_decode((string)$p['plan_json'], true) ?: [];
    foreach ($plan['events'] ?? [] as $e) if (($e['kind'] ?? '') === 'show') $out[] = $base + ['uid' => "show-$id-{$e['date']}@eventorg", 'date' => $e['date']];
    foreach ($plan['spans'] ?? [] as $e) if (($e['kind'] ?? '') === 'show') $out[] = $base + ['uid' => "show-$id-{$e['from']}@eventorg", 'date' => $e['from'], 'end_date' => $e['to']];
    $st = $pdo->prepare('SELECT * FROM shows WHERE place_id = ? AND deleted_at IS NULL ORDER BY date, time_from'); $st->execute([$id]);
    foreach ($st->fetchAll() as $e) $out[] = $base + dav_when($e['date'], (string)$e['end_date'], $e['time_from'], $e['time_to']) + ['uid' => "show-$id-t{$e['id']}@eventorg", 'last' => $e['end_date'] ?: $e['date']];
    $out = array_values(array_filter($out, fn($e) => ($e['last'] ?? $e['end_date'] ?? $e['date']) >= date('Y-m-d')));   // frueher Gespieltes gehoert nicht in die Einladung
    return $out ? build_calendar($out) : '';
}
