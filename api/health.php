<?php
declare(strict_types=1);
// Fuer den Docker-Healthcheck: Datenbank erreichbar, WebSocket-Relay und Sync-Dienst am Leben?
require_once __DIR__ . '/db.php';
$bad = [];
try {
    if (!db()->query('SELECT heartbeat_at > NOW() - INTERVAL 10 MINUTE FROM dav_state LIMIT 1')->fetchColumn()) $bad[] = 'sync';
} catch (Throwable $e) { $bad[] = 'db'; }
if (@file_get_contents((getenv('WS_INTERNAL_URL') ?: 'http://ws:3001') . '/health', false, stream_context_create(['http' => ['timeout' => 2]])) === false) $bad[] = 'ws';
if ($bad) json_error('nicht bereit: ' . implode(', ', $bad), 503);
json_ok(['ok' => true]);
