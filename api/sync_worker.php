<?php
declare(strict_types=1);

// Dauerlaeufer fuer den CalDAV/CardDAV-Abgleich (Docker-Service "sync"). Einstellungen aus der .env:
//   SYNC_INTERVAL    Sekunden zwischen zwei Takten (Standard 10)
//   SYNC_FULL_EVERY  Sekunden zwischen vollen Abgleichen (Standard 900)
// Beendet sich bei einem Datenbankfehler - Docker startet den Dienst dann neu.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require_once __DIR__ . '/db.php';
require_once __DIR__ . '/sync_engine.php';
require_once __DIR__ . '/sync_worker_lib.php';

$interval = max(2, (int)(getenv('SYNC_INTERVAL') ?: 10));
$fullEvery = max(60, (int)(getenv('SYNC_FULL_EVERY') ?: 900));
$state = [];
fwrite(STDOUT, '[sync ' . date('H:i:s') . "] Start: Takt {$interval}s, voller Abgleich alle {$fullEvery}s\n");
$runner = function (string $type, bool $full): array {
    return $type === 'caldav' ? run_caldav_sync($full, $full) : run_carddav_sync($full, $full);
};
while (true) {
    try {
        $cfg = get_sync_config(db());
        foreach (sync_worker_tick($cfg, $state, time(), $fullEvery, $runner) as $line) {
            fwrite(STDOUT, '[sync ' . date('H:i:s') . "] $line\n");
        }
    } catch (Throwable $e) {
        fwrite(STDERR, '[sync] Fehler: ' . $e->getMessage() . "\n");
        exit(1);
    }
    sleep($interval);
}
