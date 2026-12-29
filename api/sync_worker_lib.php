<?php
declare(strict_types=1);

// Ablaufsteuerung des Sync-Dienstes (ohne Datenbank/Netz, damit einzeln testbar).
//  - jeden Takt: Aenderungen uebertragen (schneller Lauf)
//  - alle $fullEvery Sekunden und auf Knopfdruck ("Jetzt synchronisieren"): voller Abgleich mit der Dateiliste des Servers
//  - Fehler: Wiederholung mit wachsender Pause (10 s, 20 s, 40 s ... max. 5 min); der Knopf versucht es sofort
// $requested: [type => bool], $runner(type, full): Ergebnis von dav_sync(), $report(type, result, wasRequested)
function sync_worker_tick(array $cfg, array &$state, int $now, int $fullEvery, array $requested, callable $runner, callable $report): array
{
    $log = [];
    foreach (['caldav', 'carddav'] as $type) {
        $asked = !empty($requested[$type]);
        $auto = !empty($cfg[$type]['url']) && ($cfg[$type]['interval'] ?? 'manual') !== 'manual';
        if (!$auto && !$asked) { unset($state[$type]); continue; }
        $server = ($cfg[$type]['url'] ?? '') . '|' . ($cfg[$type]['username'] ?? '') . '|' . ($cfg[$type]['password'] ?? '');
        if (($state[$type]['server'] ?? null) !== $server) $state[$type] = ['server' => $server, 'lastFull' => 0, 'fails' => 0, 'next' => 0];   // neue Zugangsdaten: sofort voll pruefen
        $st = &$state[$type];
        if (!$asked && $now < $st['next']) { unset($st); continue; }
        $full = $asked || ($now - $st['lastFull']) >= $fullEvery;
        $res = $runner($type, $full);
        if (!empty($res['busy'])) { unset($st); continue; }
        $bad = !$res['ok'] || $res['failed'] > 0;
        if ($bad) { $st['fails']++; $log[] = "$type: " . implode('; ', array_slice($res['errors'], 0, 3)); }
        else { $st['fails'] = 0; }
        if ($full && $res['ok']) $st['lastFull'] = $now;
        $st['next'] = $bad ? $now + min(300, 10 * (2 ** min($st['fails'] - 1, 5))) : 0;
        if ($res['synced'] || $res['deleted']) $log[] = "$type: {$res['synced']} hochgeladen, {$res['deleted']} gelöscht" . ($full ? ' (voller Abgleich)' : '');
        $report($type, $res, $asked);
        unset($st);
    }
    return $log;
}
