<?php
declare(strict_types=1);
// Wird NUR vom WebSocket-Dienst (intern) aufgerufen: prueft ein kurzlebiges Anmelde-Token.
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');
$user = ws_token_check((string)($_GET['token'] ?? ''));
echo json_encode($user === null ? ['ok' => false] : ['ok' => true, 'username' => $user]);
