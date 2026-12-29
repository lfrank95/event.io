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
    json_error('Keine aktive Sitzung.', 401, ['setup' => no_users_yet()]);
}

json_ok([
    'username' => $_SESSION['username'],
    'role' => $_SESSION['role'],
    'fullName' => $_SESSION['full_name'],
    'csrf' => $_SESSION['csrf_token'],
]);
