<?php
declare(strict_types=1);

// Einmaliges Migrationsskript von v1 (ein JSON-Blob) nach v2 (echte Tabellen).
//
// Benutzung:
//   php migrate.php pfad/zum/alten/stand.json
//
// Den alten Stand bekommt ihr entweder per Datenbank-Export:
//   SELECT data FROM app_state WHERE id = 1;   (Inhalt in eine .json-Datei speichern)
// oder direkt ueber die alte App, eingeloggt, im Browser aufgerufen:
//   https://eure-alte-domain/api.php?action=state   (das "data"-Feld daraus in eine Datei)
//
// Das Skript ist bewusst NICHT automatisch destruktiv: es fuegt nur hinzu (INSERT), loescht
// nichts. Bei einem zweiten, versehentlichen Lauf wuerden Karten & Co. doppelt angelegt -
// deshalb nur einmal, gegen eine frische/leere neue Datenbank ausfuehren.

if ($argc < 2) {
    fwrite(STDERR, "Benutzung: php migrate.php pfad/zum/alten/stand.json\n");
    exit(1);
}
$jsonPath = $argv[1];
if (!is_readable($jsonPath)) {
    fwrite(STDERR, "Datei nicht lesbar: $jsonPath\n");
    exit(1);
}
$old = json_decode(file_get_contents($jsonPath), true);
if (!is_array($old)) {
    fwrite(STDERR, "Konnte JSON nicht lesen/parsen.\n");
    exit(1);
}

require_once __DIR__ . '/../html/db.php';
$pdo = db();
$pdo->beginTransaction();

try {
    // 1) Spalten (Kanban-Spalten wie "Angefragt", "Bestaetigt", ...)
    $columnIdMap = [];
    foreach (($old['columns'] ?? []) as $i => $col) {
        $stmt = $pdo->prepare('INSERT INTO columns_tbl (title, position, color) VALUES (?, ?, ?)');
        $stmt->execute([$col['title'] ?? ('Spalte ' . ($i + 1)), $i, $col['color'] ?? null]);
        $columnIdMap[$col['id']] = (int)$pdo->lastInsertId();
    }
    echo 'Spalten migriert: ' . count($columnIdMap) . "\n";

    // 2) Alle Staedte einsammeln - sowohl aus den Karten (group_name) als auch aus cityData
    //    (staedteweite Sektionen ohne eigenen Platz), damit keine doppelt/fehlt.
    $allCityNames = [];
    foreach (($old['cards'] ?? []) as $card) {
        if (!empty($card['group_name'])) $allCityNames[$card['group_name']] = true;
    }
    foreach (array_keys($old['cityData'] ?? []) as $name) { $allCityNames[$name] = true; }
    $cityStmt = $pdo->prepare('INSERT IGNORE INTO cities (name) VALUES (?)');
    foreach (array_keys($allCityNames) as $name) { $cityStmt->execute([$name]); }
    echo 'Staedte migriert: ' . count($allCityNames) . "\n";

    // Hilfsfunktion: eine Sektion (mit allen Unterpunkten) fuer eine Karte ODER eine Stadt anlegen
    $insertSection = function (array $sec, ?int $cardId, ?string $cityName, int $position) use ($pdo) {
        $stmt = $pdo->prepare('INSERT INTO sections (card_id, city_name, name, locked, position) VALUES (?, ?, ?, ?, ?)');
        $stmt->execute([$cardId, $cityName, $sec['name'] ?? '', !empty($sec['locked']) ? 1 : 0, $position]);
        $sectionId = (int)$pdo->lastInsertId();

        foreach (($sec['contacts'] ?? []) as $ci => $c) {
            $cs = $pdo->prepare('INSERT INTO contacts (section_id, vorname, nachname, anrede, role, notes, pinned, position, carddav_uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
            $cs->execute([$sectionId, $c['vorname'] ?? '', $c['nachname'] ?? '', $c['anrede'] ?? '', $c['role'] ?? '', $c['notes'] ?? '', !empty($c['pinned']) ? 1 : 0, $ci, $c['carddav_uid'] ?? null]);
            $contactId = (int)$pdo->lastInsertId();
            foreach ((array)($c['phones'] ?? []) as $pi => $phone) {
                if ($phone === '') continue;
                $pdo->prepare('INSERT INTO contact_phones (contact_id, phone, position) VALUES (?, ?, ?)')->execute([$contactId, $phone, $pi]);
            }
            foreach ((array)($c['emails'] ?? []) as $ei => $email) {
                if ($email === '') continue;
                $pdo->prepare('INSERT INTO contact_emails (contact_id, email, position) VALUES (?, ?, ?)')->execute([$contactId, $email, $ei]);
            }
        }
        foreach (($sec['appointments'] ?? []) as $ai => $a) {
            $pdo->prepare('INSERT INTO appointments (section_id, title, start_at, end_at, notes, create_task, pinned, position, caldav_uid) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                ->execute([$sectionId, $a['title'] ?? '', $a['start_at'] ?? null, $a['end_at'] ?? null, $a['notes'] ?? '', !empty($a['create_task']) ? 1 : 0, !empty($a['pinned']) ? 1 : 0, $ai, $a['caldav_uid'] ?? null]);
        }
        foreach (($sec['checklist'] ?? []) as $ki => $k) {
            $pdo->prepare('INSERT INTO checklist_items (section_id, text, done, pinned, position) VALUES (?, ?, ?, ?, ?)')
                ->execute([$sectionId, $k['text'] ?? '', !empty($k['done']) ? 1 : 0, !empty($k['pinned']) ? 1 : 0, $ki]);
        }
        foreach (($sec['customFields'] ?? []) as $fi => $f) {
            $pdo->prepare('INSERT INTO custom_fields (section_id, name, value, type, pinned, position) VALUES (?, ?, ?, ?, ?, ?)')
                ->execute([$sectionId, $f['name'] ?? '', $f['value'] ?? '', $f['type'] ?? 'text', !empty($f['pinned']) ? 1 : 0, $fi]);
        }
        foreach (($sec['files'] ?? []) as $fi => $f) {
            $pdo->prepare('INSERT INTO files (section_id, name, stored_filename, position) VALUES (?, ?, ?, ?)')
                ->execute([$sectionId, $f['name'] ?? '', $f['name'] ?? '', $fi]);
        }
    };

    // 3) Karten (Plaetze) samt Sektionen und Show-Terminen
    $cardCount = 0;
    foreach (($old['cards'] ?? []) as $card) {
        $colId = $columnIdMap[$card['column_id']] ?? array_values($columnIdMap)[0] ?? null;
        $stmt = $pdo->prepare(
            'INSERT INTO cards (column_id, city_name, place_name, position, description, address_street, address_plz, address_city, place_type, bundesland_override) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        $stmt->execute([
            $colId, $card['group_name'] ?? '', $card['subgroup_name'] ?? '', $card['position'] ?? 0,
            $card['description'] ?? '', $card['address_street'] ?? '', $card['address_plz'] ?? '',
            $card['address_city'] ?? '', $card['placeType'] ?? '', $card['bundeslandOverride'] ?? null,
        ]);
        $cardId = (int)$pdo->lastInsertId();
        $cardCount++;

        foreach (($card['sections'] ?? []) as $si => $sec) {
            $insertSection($sec, $cardId, null, $si);
        }
        foreach (($card['show_dates'] ?? []) as $di => $sd) {
            $sdStmt = $pdo->prepare('INSERT INTO show_dates (card_id, mode, date, end_date, pinned, position) VALUES (?, ?, ?, ?, ?, ?)');
            $sdStmt->execute([$cardId, $sd['mode'] ?? 'exact', $sd['date'] ?? null, $sd['end_date'] ?? null, !empty($sd['pinned']) ? 1 : 0, $di]);
            $showDateId = (int)$pdo->lastInsertId();
            foreach ((array)($sd['dates'] ?? []) as $d) {
                if (!$d) continue;
                $pdo->prepare('INSERT INTO show_date_entries (show_date_id, date) VALUES (?, ?)')->execute([$showDateId, $d]);
            }
        }
        foreach (($card['history'] ?? []) as $h) {
            $pdo->prepare('INSERT INTO history (entity_type, entity_id, username, text) VALUES (?, ?, ?, ?)')
                ->execute(['card', (string)$cardId, $h['username'] ?? 'unbekannt', $h['text'] ?? '']);
        }
    }
    echo "Karten migriert: $cardCount\n";

    // 4) Staedteweite Sektionen (cityData) - nicht an einen bestimmten Platz gebunden
    $citySectionCount = 0;
    foreach (($old['cityData'] ?? []) as $cityName => $cityInfo) {
        foreach (($cityInfo['sections'] ?? []) as $si => $sec) {
            $insertSection($sec, null, $cityName, $si);
            $citySectionCount++;
        }
        foreach (($cityInfo['history'] ?? []) as $h) {
            $pdo->prepare('INSERT INTO history (entity_type, entity_id, username, text) VALUES (?, ?, ?, ?)')
                ->execute(['city', $cityName, $h['username'] ?? 'unbekannt', $h['text'] ?? '']);
        }
    }
    echo "Staedteweite Sektionen migriert: $citySectionCount\n";

    // 5) Einstellungen
    $pdo->prepare('UPDATE settings SET org_name = ?, portfolio_link = ?, mail_template = ?, sync_config = ?, sort_mode = ? WHERE id = 1')
        ->execute([
            $old['orgName'] ?? 'Adrenalin Arena', $old['portfolioLink'] ?? '', $old['mailTemplate'] ?? '',
            json_encode($old['syncConfig'] ?? new stdClass()), $old['sortMode'] ?? 'manual',
        ]);
    echo "Einstellungen migriert.\n";

    $pdo->commit();
    echo "\nMigration abgeschlossen.\n";
} catch (Throwable $e) {
    $pdo->rollBack();
    fwrite(STDERR, 'Fehler, nichts wurde uebernommen (Transaktion zurueckgerollt): ' . $e->getMessage() . "\n");
    exit(1);
}
