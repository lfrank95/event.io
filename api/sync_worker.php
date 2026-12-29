<?php
declare(strict_types=1);

// Dauerlaeufer fuer den CalDAV/CardDAV-Abgleich (Docker-Service "sync"). Einstellungen aus der .env:
//   SYNC_INTERVAL    Sekunden zwischen zwei Takten (Standard 10)
//   SYNC_FULL_EVERY  Sekunden zwischen vollen Abgleichen (Standard 900)
// Beendet sich bei einem Datenbankfehler - Docker startet den Dienst dann neu.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/sync_engine.php';
require_once __DIR__ . '/sync_worker_lib.php';
require_once __DIR__ . '/store.php';

$interval = max(2, (int)(getenv('SYNC_INTERVAL') ?: 10));
$fullEvery = max(60, (int)(getenv('SYNC_FULL_EVERY') ?: 900));
$state = [];
$say = fn(string $m) => fwrite(STDOUT, '[sync ' . date('H:i:s') . "] $m\n");
$say("Start: Takt {$interval}s, voller Abgleich alle {$fullEvery}s");
// Beim Start des Containers braucht die Datenbank ein paar Sekunden
for ($i = 0; $i < 60; $i++) {
    try { db(); break; } catch (PDOException $e) { sleep(1); }
}
try {
    $pdo = db();
    $askedAt = [];
    $report = function (string $type, array $res, bool $asked) use ($pdo, &$askedAt) {
        $good = $res['ok'] && !$res['failed'];
        $changed = $res['synced'] || $res['deleted'] || $asked;
        $pdo->prepare('UPDATE dav_state SET last_ok_at = IF(?, NOW(), last_ok_at), last_error = ?, last_synced = IF(?, ?, last_synced), last_deleted = IF(?, ?, last_deleted) WHERE type = ?')
            ->execute([(int)$good, $good ? null : implode('; ', array_slice($res['errors'], 0, 3)), (int)$changed, $res['synced'], (int)$changed, $res['deleted'], $type]);
        // Auftrag nur abhaken, wenn inzwischen kein neuer kam
        if ($asked) $pdo->prepare('UPDATE dav_state SET requested_at = NULL WHERE type = ? AND requested_at = ?')->execute([$type, $askedAt[$type]]);
    };
    $purged = 0;
    while (true) {
        if (time() - $purged > 86400) { $purged = time(); if ($n = purge_deleted($pdo)) $say("$n seit über 30 Tagen gelöschte Einträge endgültig entfernt"); }
        $askedAt = $pdo->query('SELECT type, requested_at FROM dav_state')->fetchAll(PDO::FETCH_KEY_PAIR);
        $pdo->exec('UPDATE dav_state SET heartbeat_at = NOW()');
        foreach (sync_worker_tick(get_sync_config($pdo), $state, time(), $fullEvery, $askedAt, 'dav_sync', $report) as $line) $say($line);
        // Bis zum naechsten Takt jede Sekunde nachsehen, ob jemand auf "Jetzt synchronisieren" gedrueckt hat
        for ($i = 0; $i < $interval; $i++) {
            sleep(1);
            if ($pdo->query('SELECT COUNT(*) FROM dav_state WHERE requested_at IS NOT NULL')->fetchColumn() > 0) break;
        }
    }
} catch (Throwable $e) {
    fwrite(STDERR, '[sync] Fehler: ' . $e->getMessage() . "\n");
    exit(1);
}
