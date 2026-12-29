<?php
declare(strict_types=1);

// Sehr schlanker CalDAV/CardDAV-Client per cURL (PUT/DELETE/PROPFIND einzelner .ics/.vcf-Ressourcen) und die Erzeugung
// der Dateiinhalte. Wird nur vom Sync-Dienst und vom Verbindungstest benutzt - nie waehrend des Speicherns im Browser.

function dav_request(string $method, string $url, array $cfg, array $headers = [], ?string $body = null, int $timeout = 15): array
{
    $etag = null;
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_USERPWD => ($cfg['username'] ?? '') . ':' . ($cfg['password'] ?? ''),
        CURLOPT_HTTPAUTH => CURLAUTH_BASIC | CURLAUTH_DIGEST,   // Baikal kann beides
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$etag) {
            if (stripos($line, 'etag:') === 0) $etag = trim(substr($line, 5));
            return strlen($line);
        },
    ]);
    if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    $response = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return ['ok' => $code >= 200 && $code < 300, 'code' => $code, 'error' => $err, 'etag' => $etag, 'body' => is_string($response) ? $response : ''];
}
function dav_error_text(array $r): string
{
    if ($r['code'] === 0) return 'Server nicht erreichbar' . ($r['error'] ? ' (' . $r['error'] . ')' : '');
    if ($r['code'] === 401 || $r['code'] === 403) return "Anmeldung abgelehnt (HTTP {$r['code']})";
    return 'HTTP ' . $r['code'];
}
// Betrifft der Fehler den ganzen Server (dann Lauf abbrechen) oder nur diesen einen Eintrag?
function dav_is_server_problem(array $r): bool
{
    return $r['code'] === 0 || in_array($r['code'], [401, 403, 404, 429, 502, 503, 504], true);
}

function dav_put(array $cfg, string $filename, string $body, string $contentType): array
{
    return dav_request('PUT', rtrim($cfg['url'], '/') . '/' . rawurlencode($filename), $cfg, ['Content-Type: ' . $contentType], $body);
}
function dav_delete(array $cfg, string $filename): array
{
    $r = dav_request('DELETE', rtrim($cfg['url'], '/') . '/' . rawurlencode($filename), $cfg);
    if ($r['code'] === 404 || $r['code'] === 410) $r['ok'] = true;   // schon weg ist auch weg
    return $r;
}

const DAV_PROPFIND = '<?xml version="1.0" encoding="utf-8" ?><d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>';

// Alle Dateien des Ordners als [Dateiname => ETag|null]. Laesst sich die Liste nicht sicher lesen, wird eine Ausnahme
// geworfen - eine leere Liste bedeutet hier immer "der Ordner ist wirklich leer".
function dav_list(array $cfg): array
{
    $r = dav_request('PROPFIND', rtrim($cfg['url'], '/') . '/', $cfg, ['Depth: 1', 'Content-Type: application/xml; charset=utf-8'], DAV_PROPFIND, 30);
    if ($r['code'] !== 207) throw new RuntimeException('Dateiliste nicht lesbar: ' . dav_error_text($r));
    $prev = libxml_use_internal_errors(true);
    $xml = simplexml_load_string($r['body']);
    libxml_use_internal_errors($prev);
    if ($xml === false) throw new RuntimeException('Dateiliste nicht lesbar: unverständliche Antwort');
    $xml->registerXPathNamespace('d', 'DAV:');
    $responses = $xml->xpath('//d:response') ?: [];
    if (!$responses) throw new RuntimeException('Dateiliste nicht lesbar: leere Antwort');   // der Ordner selbst fehlt nie
    $files = [];
    foreach ($responses as $resp) {
        $resp->registerXPathNamespace('d', 'DAV:');
        $href = (string)(($resp->xpath('d:href') ?: [''])[0]);
        if (($resp->xpath('.//d:resourcetype/d:collection') ?: []) || substr($href, -1) === '/') continue;
        $name = basename(rawurldecode($href));
        $etag = (string)(($resp->xpath('.//d:getetag') ?: [''])[0]);
        if ($name !== '') $files[$name] = $etag !== '' ? $etag : null;
    }
    return $files;
}
function dav_etag(?string $e): ?string { return $e === null ? null : trim(preg_replace('/^W\//', '', trim($e)), '"'); }

// Verbindungstest: PROPFIND (Depth 0) auf die Adresse. Gibt ['ok' => bool, 'message' => string] zurueck.
function dav_test(string $baseUrl, string $username, string $password, string $type = ''): array
{
    if ($baseUrl === '') return ['ok' => false, 'message' => 'Server-Adresse fehlt.'];
    $r = dav_request('PROPFIND', rtrim($baseUrl, '/') . '/', ['username' => $username, 'password' => $password],
        ['Depth: 0', 'Content-Type: application/xml; charset=utf-8'], DAV_PROPFIND, 10);
    if ($r['code'] === 0) return ['ok' => false, 'message' => dav_error_text($r) . '.'];
    if ($r['code'] === 401 || $r['code'] === 403) return ['ok' => false, 'message' => "Anmeldung abgelehnt (HTTP {$r['code']}) – Benutzername/Passwort prüfen."];
    if ($r['code'] === 404) return ['ok' => false, 'message' => 'Adresse nicht gefunden (HTTP 404) – URL des Kalenders/Adressbuchs prüfen.'];
    if (!$r['ok']) return ['ok' => false, 'message' => "Unerwartete Antwort vom Server (HTTP {$r['code']})."];
    $want = ['caldav' => 'calendar', 'carddav' => 'addressbook'][$type] ?? null;
    if ($want && !preg_match('/<([a-z0-9_-]+:)?' . $want . '[\s\/>]/i', $r['body'])) {
        return ['ok' => false, 'message' => 'Erreichbar, aber das ist kein ' . ($type === 'caldav' ? 'Kalender' : 'Adressbuch') . ' – die URL muss bis zum ' . ($type === 'caldav' ? 'Kalender' : 'Adressbuch') . ' selbst gehen.'];
    }
    return ['ok' => true, 'message' => 'Verbindung erfolgreich.'];
}

// ---------- Dateiinhalte ----------
function ical_escape(string $s): string
{
    return str_replace(["\r\n", "\r", "\\", ";", ",", "\n"], ["\n", "\n", "\\\\", "\\;", "\\,", "\\n"], $s);
}
// Zeilen laenger als 75 Byte muessen laut Standard umgebrochen werden (ohne Umlaute zu zerschneiden)
function ical_join(array $lines): string
{
    $out = '';
    foreach ($lines as $line) {
        $first = true;
        do {
            $part = mb_strcut($line, 0, $first ? 75 : 74, 'UTF-8');
            $out .= ($first ? '' : ' ') . $part . "\r\n";
            $line = substr($line, strlen($part));
            $first = false;
        } while ($line !== '');
    }
    return $out;
}
function default_duration_minutes(): int
{
    $v = getenv('DAV_DEFAULT_DURATION');
    return $v !== false && $v !== '' ? max(0, (int)$v) : 60;
}

// Mehrere Termine als Kalenderdatei. Je Termin: uid, summary, notes und entweder start/end ("YYYY-MM-DD HH:MM", lokale
// Zeit) oder date/end_date (ganztaegig). Ein Ende, das nicht nach dem Beginn liegt, ist ungueltig und wird wie "ohne
// Endzeit" behandelt (Standarddauer) - Handys werfen solche Termine sonst weg.
function build_calendar(array $events, string $stamp = ''): string
{
    $stamp = $stamp ?: gmdate('Ymd\THis\Z');
    $lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//event.org//Kanban//DE', 'CALSCALE:GREGORIAN'];
    foreach ($events as $e) {
        array_push($lines, 'BEGIN:VEVENT', 'UID:' . $e['uid'], 'DTSTAMP:' . $stamp);
        if (isset($e['date'])) {
            $end = new DateTime(max($e['end_date'] ?? $e['date'], $e['date']));
            $lines[] = 'DTSTART;VALUE=DATE:' . (new DateTime($e['date']))->format('Ymd');
            $lines[] = 'DTEND;VALUE=DATE:' . $end->modify('+1 day')->format('Ymd');   // Ende ist bei Ganztagsterminen exklusiv
        } else {
            $start = new DateTime($e['start']);
            $end = !empty($e['end']) ? new DateTime($e['end']) : null;
            if ($end !== null && $end <= $start) $end = null;
            if ($end === null && ($m = default_duration_minutes()) > 0) $end = (clone $start)->modify("+$m minutes");
            $lines[] = 'DTSTART:' . $start->format('Ymd\THis');
            if ($end) $lines[] = 'DTEND:' . $end->format('Ymd\THis');
        }
        $lines[] = 'SUMMARY:' . ical_escape($e['summary']);
        if (($e['notes'] ?? '') !== '') $lines[] = 'DESCRIPTION:' . ical_escape($e['notes']);
        $lines[] = 'END:VEVENT';
    }
    $lines[] = 'END:VCALENDAR';
    return ical_join($lines);
}

function build_vcard(string $uid, string $vorname, string $nachname, string $org, string $title, array $phones, array $emails, string $notes, string $company = ''): string
{
    // Ohne echten Namen (z.B. bei "Kein persoenlicher Kontakt") erst die Position als Anzeigename, danach den Platznamen.
    $fn = trim($vorname . ' ' . $nachname);
    if ($fn === '') $fn = $company !== '' ? $company : ($title !== '' ? $title : ($org !== '' ? $org : 'Kontakt'));
    $lines = ['BEGIN:VCARD', 'VERSION:3.0', 'UID:' . $uid,
        'N:' . ical_escape($nachname) . ';' . ical_escape($vorname) . ';;;', 'FN:' . ical_escape($fn)];
    // CATEGORIES zeigen die meisten Adressbuch-Apps (u.a. DAVx5) als Gruppe an
    if ($org !== '') array_push($lines, 'ORG:' . ($company !== '' ? ical_escape($company) . ';' : '') . ical_escape($org), 'CATEGORIES:' . ical_escape($org));
    if ($title !== '') $lines[] = 'TITLE:' . ical_escape($title);
    foreach ($phones as $p) $lines[] = 'TEL;TYPE=WORK:' . ical_escape($p);
    foreach ($emails as $e) $lines[] = 'EMAIL;TYPE=WORK:' . ical_escape($e);
    if ($notes !== '') $lines[] = 'NOTE:' . ical_escape($notes);
    $lines[] = 'END:VCARD';
    return ical_join($lines);
}
