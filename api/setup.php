<?php
declare(strict_types=1);
// Ersteinrichtung: legt den ersten Admin an. Geht genau einmal - sobald es irgendeinen Benutzer gibt, ist hier Schluss.
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') json_error('Methode nicht erlaubt.', 405);
if (!in_array($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin', ['same-origin', 'none'], true)) json_error('Nicht erlaubt.', 403);
$body = read_json_body();
$username = trim((string)($body['username'] ?? ''));
$password = (string)($body['password'] ?? '');
if ($username === '' || mb_strlen($username) > 50) json_error('Bitte einen Benutzernamen eingeben (höchstens 50 Zeichen).', 400);
require_once __DIR__ . '/users.php';
$u = user_input($body + ['role' => 'admin']);
if (strlen($password) < 8) json_error('Das Passwort muss mindestens 8 Zeichen haben.', 400);

$pdo = db();
$pdo->query("SELECT GET_LOCK('kanban_setup', 10)")->fetchColumn();   // zwei gleichzeitige Einrichtungen: nur eine gewinnt
if (!no_users_yet()) json_error('Es gibt schon einen Zugang – bitte anmelden.', 403);
user_save($pdo, 0, $u, $password, false);
if (!$pdo->query('SELECT 1 FROM columns_tbl WHERE deleted_at IS NULL LIMIT 1')->fetchColumn()) {
    $pdo->exec("INSERT INTO columns_tbl (title, position, color, in_calendar) VALUES ('Angefragt', 0, '#4a6fc2', 1), ('In Verhandlung', 1, '#9a6c0e', 1), ('Zugesagt', 2, '#1b8260', 1), ('Abgesagt', 3, '#b23a50', 0)");
}
do_login($username, $password);
json_ok(session_info());
