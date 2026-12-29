<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';

header('Content-Type: application/json');
kanban_session_start();

if (empty($_SESSION['user_id'])) {
    try_remember_login(); // "Angemeldet bleiben"-Cookie pruefen, bevor aufgegeben wird
}
if (!empty($_SESSION['user_id']) && !refresh_session_user()) { $_SESSION = []; session_destroy(); }
if (empty($_SESSION['user_id'])) {
    // Kennt der Browser noch einen Benutzer, den es nicht mehr gibt oder der gesperrt ist, soll er seine Offline-Kopie loeschen
    $gone = false;
    if (preg_match('/^(\d+)\.([0-9a-f]{24})$/', (string)($_GET['u'] ?? ''), $m) && hash_equals(user_tag((int)$m[1]), $m[0])) { $st = db()->prepare('SELECT blocked FROM users WHERE id = ?'); $st->execute([$m[1]]); $b = $st->fetchColumn(); $gone = $b === false || (int)$b === 1; }
    json_error('Keine aktive Sitzung.', 401, ['setup' => no_users_yet(), 'gone' => $gone]);
}

json_ok(session_info());
