<?php
declare(strict_types=1);

// Ablaufsteuerung des Sync-Dienstes (ohne eigene Abhaengigkeiten, damit testbar).
// Spiegel-Prinzip: DAV-Server soll immer dem Stand der App entsprechen (erstellen, aendern, loeschen).
//  - jeden Takt: geaenderte/neue Eintraege senden + ausstehende Loeschungen (schneller Lauf)
//  - alle $fullEvery Sekunden: ALLES neu senden (korrigiert Aenderungen am Server/Handy) + Unbekanntes auf dem Server loeschen
//  - Fehler: Wiederholung mit wachsender Pause (10 s, 20 s, 40 s ... max. 5 min)
function sync_worker_tick(array $cfg, array &$state, int $now, int $fullEvery, callable $runner): array
{
    $log = [];
    foreach (['caldav', 'carddav'] as $type) {
        $c = $cfg[$type] ?? [];
        if (empty($c['url']) || ($c['interval'] ?? 'manual') === 'manual') continue;
        $st = &$state[$type];
        $st = $st ?? ['lastFull' => 0, 'fails' => 0, 'next' => 0];
        if ($now < $st['next']) continue;
        $full = ($now - $st['lastFull']) >= $fullEvery;
        $res = $runner($type, $full);
        if (!($res['ok'] ?? false)) {
            $st['fails']++; $log[] = "$type: " . ($res['error'] ?? 'Fehler');
        } elseif (!empty($res['busy'])) {
            continue; // anderer Lauf aktiv, naechster Takt
        } else {
            if (($res['failed'] ?? 0) > 0) { $st['fails']++; $log[] = "$type: {$res['failed']} fehlgeschlagen: " . implode('; ', array_slice($res['errors'] ?? [], 0, 3)); }
            else {
                $st['fails'] = 0;
                if ($full) $st['lastFull'] = $now;
            }
            if (($res['synced'] ?? 0) > 0) $log[] = "$type: {$res['synced']} uebertragen" . ($full ? ' (voller Abgleich)' : '');
        }
        $st['next'] = $st['fails'] > 0 ? $now + min(300, 10 * (2 ** min($st['fails'] - 1, 5))) : 0;
    }
    return $log;
}
