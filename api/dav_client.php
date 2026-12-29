<?php
// Sehr schlanker CalDAV/CardDAV-Client per cURL (PUT/DELETE/PROPFIND einzelner
// .ics/.vcf-Ressourcen). Einseitige Synchronisation App -> Server (push). Da Kalender
// und Adressbuch auf dem Baikal-Server laut Absprache dediziert nur fuer diese App sind,
// darf der volle Abgleich (siehe dav_list) auch unbekannte Ressourcen dort loeschen.

function dav_put(string $baseUrl, string $username, string $password, string $filename, string $body, string $contentType): array
{
    $url = rtrim($baseUrl, '/') . '/' . rawurlencode($filename);
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'PUT',
        CURLOPT_POSTFIELDS => $body,
        CURLOPT_HTTPHEADER => ['Content-Type: ' . $contentType],
        CURLOPT_USERPWD => $username . ':' . $password,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_FOLLOWLOCATION => true,
    ]);
    curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    return ['ok' => $code >= 200 && $code < 300, 'code' => $code, 'error' => $err ?: null];
}

function dav_delete(string $baseUrl, string $username, string $password, string $filename): array
{
    $url = rtrim($baseUrl, '/') . '/' . rawurlencode($filename);
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'DELETE',
        CURLOPT_USERPWD => $username . ':' . $password,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_FOLLOWLOCATION => true,
    ]);
    curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    // 404 zaehlt hier auch als Erfolg - die Ressource ist ja bereits weg, egal ob durch uns
    // gerade eben oder schon vorher (z.B. doppelter Sync-Lauf)
    return ['ok' => ($code >= 200 && $code < 300) || $code === 404, 'code' => $code, 'error' => $err ?: null];
}

// Listet die Dateinamen aller Ressourcen in einem CalDAV/CardDAV-Ordner (nur Namen,
// keine Inhalte - fuer den vollstaendigen Abgleich/Aufraeumen).
function dav_list(string $baseUrl, string $username, string $password): array
{
    $url = rtrim($baseUrl, '/') . '/';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'PROPFIND',
        CURLOPT_HTTPHEADER => ['Depth: 1', 'Content-Type: application/xml; charset=utf-8'],
        CURLOPT_POSTFIELDS => '<?xml version="1.0" encoding="utf-8" ?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
        CURLOPT_USERPWD => $username . ':' . $password,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_FOLLOWLOCATION => true,
    ]);
    $response = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($code < 200 || $code >= 300 || !$response) return [];

    $filenames = [];
    libxml_use_internal_errors(true);
    $xml = simplexml_load_string($response);
    if ($xml === false) return [];
    $xml->registerXPathNamespace('d', 'DAV:');
    $hrefs = $xml->xpath('//d:response/d:href') ?: [];
    foreach ($hrefs as $href) {
        $path = rtrim((string)$href, '/');
        $name = basename(rawurldecode($path));
        // Nur echte Dateien (mit Endung) - der erste Eintrag ist immer der Ordner selbst
        if ($name !== '' && strpos($name, '.') !== false) {
            $filenames[] = $name;
        }
    }
    return $filenames;
}

function ical_escape(string $s): string
{
    return str_replace(["\\", ";", ",", "\n"], ["\\\\", "\\;", "\\,", "\\n"], $s);
}

// $start/$end: "YYYY-MM-DD HH:MM" (floating/lokale Zeit, keine Zeitzonenangabe in der App)
function build_ics(string $uid, string $title, string $start, ?string $end, string $notes): string
{
    $dtStart = str_replace([' ', '-', ':'], ['T', '', ''], $start) . '00';
    $dtEnd = $end ? str_replace([' ', '-', ':'], ['T', '', ''], $end) . '00' : null;
    if (!$dtEnd) {
        // Ohne Endzeit zeigen Kalender-Apps "14:00 - 14:00". Daher Beginn + Standarddauer (.env: DAV_DEFAULT_DURATION, Minuten; 0 = keine Endzeit senden).
        $minutes = (int)(getenv('DAV_DEFAULT_DURATION') !== false && getenv('DAV_DEFAULT_DURATION') !== '' ? getenv('DAV_DEFAULT_DURATION') : 60);
        if ($minutes > 0) {
            $d = DateTime::createFromFormat('Y-m-d H:i', substr($start, 0, 16));
            if ($d) $dtEnd = $d->modify("+$minutes minutes")->format('Ymd\THis');
        }
    }
    $stamp = gmdate('Ymd\THis\Z');
    $lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//event.org//Kanban//DE',
        'BEGIN:VEVENT',
        'UID:' . $uid,
        'DTSTAMP:' . $stamp,
        'DTSTART:' . $dtStart,
    ];
    if ($dtEnd) $lines[] = 'DTEND:' . $dtEnd;
    $lines[] = 'SUMMARY:' . ical_escape($title);
    if ($notes !== '') $lines[] = 'DESCRIPTION:' . ical_escape($notes);
    $lines[] = 'END:VEVENT';
    $lines[] = 'END:VCALENDAR';
    return implode("\r\n", $lines) . "\r\n";
}

function build_vcard(string $uid, string $vorname, string $nachname, string $org, string $title, array $phones, array $emails, string $notes): string
{
    // Ohne echten Namen (z.B. bei "Kein persoenlicher Kontakt") erst die Position
    // ("Geschaeftsleitung" o.ae.) als Anzeigename nehmen, erst danach den Platznamen -
    // sonst stuende im Telefon-Adressbuch nur "Wiesbaden - REWE-Parkplatz" statt etwas
    // Sinnvollem.
    $fn = trim($vorname . ' ' . $nachname);
    if ($fn === '') $fn = $title !== '' ? $title : ($org !== '' ? $org : 'Kontakt');
    $lines = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        'UID:' . $uid,
        'N:' . ical_escape($nachname) . ';' . ical_escape($vorname) . ';;;',
        'FN:' . ical_escape($fn),
    ];
    if ($org !== '') $lines[] = 'ORG:' . ical_escape($org);
    // CATEGORIES wird von den meisten Adressbuch-Apps (u.a. DAVx5 auf Android) als Gruppe
    // angezeigt/gefiltert - hier der Platzname ("Frankfurt - REWE" usw.), damit sich Kontakte
    // im Telefon nach Platz gruppieren/filtern lassen.
    if ($org !== '') $lines[] = 'CATEGORIES:' . ical_escape($org);
    if ($title !== '') $lines[] = 'TITLE:' . ical_escape($title);
    foreach ($phones as $p) if ($p !== '') $lines[] = 'TEL;TYPE=WORK:' . ical_escape($p);
    foreach ($emails as $e) if ($e !== '') $lines[] = 'EMAIL;TYPE=WORK:' . ical_escape($e);
    if ($notes !== '') $lines[] = 'NOTE:' . ical_escape($notes);
    $lines[] = 'END:VCARD';
    return implode("\r\n", $lines) . "\r\n";
}

// Verbindungstest: PROPFIND (Depth 0) auf die Adresse. Gibt ['ok' => bool, 'message' => string] zurueck.
function dav_test(string $baseUrl, string $username, string $password): array
{
    if ($baseUrl === '') return ['ok' => false, 'message' => 'Server-Adresse fehlt.'];
    $ch = curl_init(rtrim($baseUrl, '/') . '/');
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => 'PROPFIND',
        CURLOPT_HTTPHEADER => ['Depth: 0', 'Content-Type: application/xml; charset=utf-8'],
        CURLOPT_POSTFIELDS => '<?xml version="1.0" encoding="utf-8" ?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>',
        CURLOPT_USERPWD => $username . ':' . $password,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_FOLLOWLOCATION => true,
    ]);
    curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($code === 0) return ['ok' => false, 'message' => 'Server nicht erreichbar' . ($err ? ': ' . $err : '') . '.'];
    if ($code === 401 || $code === 403) return ['ok' => false, 'message' => "Anmeldung abgelehnt (HTTP $code) – Benutzername/Passwort prüfen."];
    if ($code === 404) return ['ok' => false, 'message' => 'Adresse nicht gefunden (HTTP 404) – URL des Kalenders/Adressbuchs prüfen.'];
    if ($code >= 200 && $code < 300) return ['ok' => true, 'message' => "Verbindung erfolgreich (HTTP $code)."];
    return ['ok' => false, 'message' => "Unerwartete Antwort vom Server (HTTP $code)."];
}
