<?php
declare(strict_types=1);
// Wird NUR vom WebSocket-Dienst (intern) aufgerufen: prueft ein kurzlebiges Anmelde-Token.
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';
header('Content-Type: application/json');
header('Cache-Control: no-store');
$user = ws_token_check((string)($_GET['token'] ?? ''));
if ($user === null) { echo json_encode(['ok' => false]); exit; }
$st = db()->prepare('SELECT full_name FROM users WHERE username = ?'); $st->execute([$user]);
echo json_encode(['ok' => true, 'username' => $user, 'name' => trim((string)$st->fetchColumn()) ?: $user]);
