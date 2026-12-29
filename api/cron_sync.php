<?php
declare(strict_types=1);

// Fuer automatisches Synchronisieren nach Intervall (unabhaengig davon, ob gerade jemand
// die App offen hat): als Cronjob einrichten, der diese URL regelmaessig aufruft (z.B. alle
// 15 Minuten), mit dem CRON_TOKEN aus der Umgebung als Schutz davor, dass Fremde diese URL
// missbrauchen koennen, um beliebig oft einen Sync auszuloesen.
//
// Aufruf: cron_sync.php?token=DEIN_CRON_TOKEN
//
// Prueft anhand des in den Einstellungen gewaehlten Intervalls (syncConfig.caldav.interval /
// syncConfig.carddav.interval), ob gerade wirklich synchronisiert werden soll - bei "manual"
// wird hier nichts gemacht, auch wenn der Cronjob laeuft.

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/sync_engine.php';

header('Content-Type: text/plain; charset=utf-8');

$expectedToken = getenv('CRON_TOKEN') ?: '';
$token = $_GET['token'] ?? '';
if ($expectedToken === '' || !hash_equals($expectedToken, $token)) {
    http_response_code(403);
    die("Falscher oder fehlender Token.\n");
}

$pdo = db();
$cfg = get_sync_config($pdo);
$intervalMinutes = ['15min' => 15, 'hourly' => 60, 'daily' => 1440];

// Zeitpunkt des letzten Laufs direkt in der settings-Zeile mitgefuehrt (eigene, kleine
// Spalten statt einer eigenen Tabelle - fuer diese zwei Werte ausreichend).
$lastRuns = json_decode($pdo->query("SELECT cron_last_run FROM settings WHERE id = 1")->fetchColumn() ?: '{}', true) ?: [];
$now = time();

$caldavInterval = $cfg['caldav']['interval'] ?? 'manual';
if (isset($intervalMinutes[$caldavInterval]) && ($now - ($lastRuns['caldav'] ?? 0)) >= $intervalMinutes[$caldavInterval] * 60) {
    $result = run_caldav_sync();
    echo 'CalDAV: ' . json_encode($result) . "\n";
    $lastRuns['caldav'] = $now;
} else {
    echo "CalDAV: nicht faellig (Intervall: $caldavInterval).\n";
}

$carddavInterval = $cfg['carddav']['interval'] ?? 'manual';
if (isset($intervalMinutes[$carddavInterval]) && ($now - ($lastRuns['carddav'] ?? 0)) >= $intervalMinutes[$carddavInterval] * 60) {
    $result = run_carddav_sync();
    echo 'CardDAV: ' . json_encode($result) . "\n";
    $lastRuns['carddav'] = $now;
} else {
    echo "CardDAV: nicht faellig (Intervall: $carddavInterval).\n";
}

$pdo->prepare('UPDATE settings SET cron_last_run = ? WHERE id = 1')->execute([json_encode($lastRuns)]);
