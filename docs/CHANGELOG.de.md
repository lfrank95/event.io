> Entwicklungsprotokoll bis zur ersten Veröffentlichung. Aufbau und Installation haben sich mit 0.1.0 geändert (ein Container) – aktuell ist die README.

# event.org Kanban v2 - Docker-Aufbau mit echter Datenbankstruktur + WebSocket-Push

## Was neu ist gegenüber der IONOS-Version

- Statt einem einzigen JSON-Blob: echte Tabellen (siehe `db/schema.sql`) - jede Karte,
  Sektion, jeder Kontakt/Termin/Aufgabe ist eine eigene Zeile.
- Jede Änderung ist eine gezielte Datenbank-Operation mit eingebauter Konflikterkennung
  ("war der Wert noch der, den ich erwartet habe") - kein JSON-Vergleich mehr nötig, damit
  auch keine Reihenfolge-Empfindlichkeit mehr möglich.
- Ein eigener WebSocket-Dienst (`ws/`) meldet Änderungen sofort an alle verbundenen Browser,
  mit einem 30-Sekunden-Abgleich als Sicherheitsnetz, falls die Verbindung mal kurz weg ist.
- CalDAV/CardDAV-Sync (`api/sync_engine.php`) arbeitet jetzt direkt auf den echten Tabellen
  statt einem JSON-Blob - inhaltlich gleiches Verhalten wie in v1 (stabile, aus IDs
  berechnete Dateikennungen, Prüfsumme pro Eintrag, automatisches Aufräumen).
- E-Mail-Versand (`api/smtp_mailer.php`, unverändert aus v1) und ein Cronjob-Endpunkt für
  automatisches, intervallgesteuertes Synchronisieren (`api/cron_sync.php`, Token statt des
  alten Setup-Tokens - siehe `.env`) sind mit portiert.
- Upload-Ordner ist jetzt über eine eigene Apache-Konfiguration abgesichert (nicht nur eine
  `.htaccess`-Datei, die je nach Servereinstellung ignoriert werden könnte) - direkter
  Zugriff und PHP-Ausführung dort sind komplett gesperrt, Downloads laufen ausschließlich
  über die App selbst.

## Achtung, noch offen

- **Nie gegen eine echte MariaDB/Docker-Umgebung getestet** - in der Entwicklungsumgebung
  stand kein PHP/keine Datenbank/kein Internetzugang zur Verfügung. Alles wurde sorgfältig
  auf Syntax geprüft und die Kernlogik (Diff-Erkennung, Ausführung, WebSocket-Verteilung)
  isoliert mit automatisierten Tests abgesichert - der erste echte Durchlauf bei euch ist
  trotzdem wichtig, bevor produktiv genutzt wird.
- CalDAV/CardDAV-Sync selbst konnte nicht gegen einen echten DAV-Server getestet werden
  (dav_client.php ist unverändert aus v1 übernommen, dort bereits bewährt - aber die neue
  Anbindung an die Tabellen ist neu und ungetestet).
- Kein Brute-Force-Schutz beim Login (bereits in v1 als offener Punkt vermerkt).
- Keine automatisierten Datenbank-Sicherungen eingerichtet - ein tägliches
  `mysqldump`/Cronjob wäre die eigentliche Ausfallsicherung, unabhängig von allem anderen.

## Erststart

1. `cp .env.example .env` und echte Passwörter eintragen.
2. `docker compose up -d --build`
3. Ersten Benutzer anlegen:
   ```
   docker compose exec app php /var/www/migration/create_user.php admin einPasswort admin
   ```

## Migration der bestehenden 5 Städte

1. Alten Stand als JSON besorgen: in der laufenden v1-App eingeloggt
   `https://eure-domain/api.php?action=state` aufrufen, das `"data"`-Feld der Antwort in
   eine Datei speichern (z.B. `alter-stand.json`).
2. Gegen die frische, leere v2-Datenbank laufen lassen:
   ```
   docker compose exec app php /var/www/migration/migrate.php /pfad/zu/alter-stand.json
   ```
3. Das Skript fügt nur hinzu (INSERT), löscht nichts - bei einem versehentlichen zweiten
   Lauf würden Karten doppelt angelegt werden. Nur einmal, gegen eine leere Datenbank,
   ausführen.

## Dienste

| Dienst | Port | Zweck |
|---|---|---|
| `app` | 6700 | PHP-Backend + Oberfläche |
| `ws` | intern 3001 (Browser: Pfad `/ws` über Port 6700) | WebSocket-Relay |
| `db` | (intern) | MariaDB |

## Was isoliert getestet wurde (siehe frontend-sync/)

- Diff-Erkennung: neue/geänderte/gelöschte Karten, Sektionen, Kontakte, Termine, Aufgaben,
  eigene Felder, Dateien (nur Umbenennung), Städte - inkl. eines 200-Runden-Zufallstests mit
  gemischten Änderungen.
- Ausführung mit korrekter Umschreibung temporärer auf echte, vom Server vergebene IDs
  (inkl. mehrstufiger Abhängigkeiten: Karte → Sektion → Kontakt → Telefonnummer).
- Eingehende WebSocket-Nachrichten korrekt auf den lokalen Zustand anwenden.
- Der WebSocket-Dienst selbst: echter RFC-6455-Handschlag, mehrere gleichzeitige
  Verbindungen, korrekte Verteilung, sauberer Umgang mit hart getrennten Clients.

Nicht getestet werden konnte: das Zusammenspiel mit einer echten MariaDB, echtem PHP oder
einem echten CalDAV/CardDAV-Server (dafür stand in der Entwicklungsumgebung nichts davon
zur Verfügung).

## Speichern pro Eintrag (seit Paket 02)

Es gibt keinen Hintergrund-Sync und keinen zentralen Speichern-Knopf. Jeder Eintrag (Kontakt,
Termin, Aufgabe, Zusatzfeld, Show-Termin, Sektion, Notiz) hat einen gelben **💾 Speichern**-Knopf
(im Bearbeiten-Modus der bisherige Fertig-Knopf, sonst schwebend am Eintrag). Klick oder Enter
speichert NUR die geänderten Zellen dieses einen Eintrags (bei neuen Einträgen inkl. einer noch
ungespeicherten Sektion). Bewusste Einzelklicks (löschen, verschieben, anheften, Haken setzen,
Spalten/Karten/Städte anlegen, Adresse/Stadt/Ort mit „Fertig“, Einstellungen) werden sofort und
ebenfalls nur an der betroffenen Stelle gespeichert. Konflikt: der Server-Wert gewinnt für genau
dieses Feld, mit Hinweis. Keine Änderung an docker-compose.yml, .env oder der Datenbank nötig.

Neue Stadt / neuer Platz (Paket 03): beim Anlegen erscheint ein gelber Speichern-Knopf; Verlassen des Feldes bestätigt nicht mehr automatisch (nur Enter oder Knopf). Behoben: Sektionen blieben nach dem Aufklappen auf fester Pixelhöhe, neue/bearbeitete Einträge wurden abgeschnitten.

Paket 04: Enter/Speichern bei neuer Stadt/neuem Platz schliesst das Feld sofort (Board-Neuaufbau wurde faelschlich aufgeschoben); leere Bereiche einer Sektion bleiben nicht mehr als "leer" markiert (waren auf 130px abgeschnitten/ueberlagert).

Paket 05: Nach bestaetigtem Loeschen eines Platzes/einer Stadt schliesst die Detailseite ohne Rueckfrage; leere (Standard-)Sektionen werden sofort angelegt und zeigen keinen Speichern-Knopf mehr.

## Paket 06: Eintrags-Sperren per WebSocket

Aufbau: Stadt > Platz > Sektion > Eintrag (Kontakt, Termin, Aufgabe, Datei, Eigenes Feld). Wer einen
Eintrag bearbeitet (Bearbeiten-Modus, Cursor im Feld oder ungespeicherte Änderung), sperrt ihn für alle
anderen; die sehen "🔒 <Name> bearbeitet gerade" mit der Live-Eingabe. Die Sperre endet beim Speichern
bzw. Verlassen, spätestens 90 s nach dem letzten Herzschlag (Tab zu / Verbindung weg). Die Datenbank-
Konflikterkennung bleibt als Sicherheitsnetz. Der WebSocket-Dienst nimmt nur noch angemeldete
Verbindungen an (kurzlebiges Token aus der App-Sitzung, geprüft über ws_verify.php); ohne Anmeldung
gibt es weder Pushes noch Sperren. Keine Änderung an docker-compose.yml, .env oder Datenbank nötig -
aber auch den ws-Container neu bauen (Stack mit --build).

## Paket 07: kein Überschreiben durch alte Stände

- Die lokale Sicherung im Browser enthält keinen kompletten Stand mehr, sondern nur noch ungespeicherte
  Texteingaben (Feld, Ausgangswert, neuer Wert). Beim Neuladen werden sie nur dort zurückgespielt, wo der
  Server-Wert noch dem damaligen Ausgangswert entspricht, und müssen danach per "Speichern" bestätigt werden.
  Alte Komplett-Sicherungen aus früheren Paketen werden beim ersten Start verworfen.
- Telefonnummern- und E-Mail-Listen werden jetzt ebenfalls mit Konfliktprüfung gespeichert (vorher
  ersetzte eine veraltete Liste die neuere ungeprüft).

## Paket 08 – Bearbeiten/Speichern/Abbrechen überall
- Detailseite: Stadt/Platzname/Platztyp in einem Block mit „Speichern“/„Abbrechen“; Adressblock ebenso; Notizen mit ✏️ Bearbeiten → Speichern/Abbrechen.
- Sektionsname: nur noch über ✏️ änderbar, mit Speichern/Abbrechen (Enter speichert, Esc bricht ab).
- Jeder Bearbeiten-Modus (Kontakt, Termin, Aufgabe, Eigenes Feld, Show-Termin) hat „Abbrechen“: setzt nur diesen Eintrag auf den zuletzt gespeicherten Stand zurück; nie gespeicherte neue Einträge werden entfernt.
- Detailseite schließen mit offenen Eingaben: Dialog „Speichern“ / „Verwerfen“ (Klick daneben schließt den Dialog nicht).
- Lokales Backup/Wiederherstellen (localStorage) entfernt – gespeichert wird nur auf Knopfdruck, der Server-Stand ist maßgeblich.
- Deploy: nur `app`-Container neu bauen (`docker compose up -d --build app`); docker-compose.yml, .env und DB unverändert.

## Paket 09 – Spalten & Einstellungen mit Speichern/Abbrechen, Konfliktprüfung für Einstellungen
- Spaltentitel: ✏️ → Speichern/Abbrechen (Enter/Esc); neue Spalten starten im Bearbeiten-Modus. Farbe/Position/Löschen bleiben sofortige Einzelklicks.
- Einstellungen (Organisation, Serienmail, CalDAV/CardDAV/SMTP): Eingaben bleiben im Formular (bei DAV/SMTP in einer Entwurfskopie) und werden erst mit „Speichern“ übernommen; „Abbrechen“ setzt auf den gespeicherten Stand zurück.
- `patch_settings` mit compare-and-swap (`expected_old`, 409 + `current_value`): ändert jemand anders dasselbe Feld, gewinnt der Server-Wert, das Formular zeigt ihn an. Ältere Clients ohne `expected_old` funktionieren weiter.
- Deploy: `app`-Container neu bauen (`docker compose up -d --build app`); compose/.env/DB unverändert.
- Unverändert: Stadt-Umbenennen (bewusste Einzelaktion mit Rückfrage) ist nicht per WebSocket gesperrt.

## Paket 10 – Vorbereitung Cloudflare Tunnel (Schritt 1 von 2)
- WebSocket läuft jetzt über denselben Host/Port wie die App: `wss://<deine-domain>/ws` bzw. `ws://<unraid-ip>:6700/ws`. Apache (`app`) reicht `/ws` an den `ws`-Container weiter (mod_proxy_wstunnel). Der feste Port 6701 ist entfernt (nicht mehr veröffentlicht).
- `/notify` am WS-Dienst verlangt jetzt den Header `X-Notify-Token` (= `DB_PASSWORD`, per Compose an beide Container gereicht, keine neue .env-Variable). Von außen ist der Dienst ohnehin nicht mehr erreichbar.
- Login-Sperre: hinter dem Tunnel zählt `CF-Connecting-IP` (nur akzeptiert, wenn die Verbindung aus dem privaten Netz kommt), sonst würden alle Besucher als eine Adresse gezählt.
- Tunnel-Einstellung in Cloudflare: Public Hostname → Service `HTTP` → `<unraid-ip>:6700` (oder cloudflared im selben Docker-Netz: `http://app:80`). WebSockets sind bei Cloudflare standardmäßig an.
- Deploy: `docker compose up -d --build app ws` (docker-compose.yml geändert; .env und DB unverändert).

## Paket 11 – Öffentlicher Hostname in der .env
- Neu in `.env`: `PUBLIC_HOSTNAME` (z.B. `kanban.adrenalin-arena.eu`, ohne https://), dokumentiert in `.env.example`; leer = reiner Heimnetz-Betrieb wie bisher.
- Mit gesetztem `PUBLIC_HOSTNAME` akzeptiert der WS-Dienst nur Browser-Verbindungen von diesem Host, localhost und privaten Adressen (10.x, 192.168.x, 172.16–31.x).
- cloudflared läuft separat auf dem Unraid-Server (nicht im Stack). Im Cloudflare-Dashboard beim Public Hostname als Service `HTTP` → `<unraid-ip>:6700` eintragen (`localhost:6700`, wenn cloudflared im Host-Netzwerk läuft).
- Deploy: `docker compose up -d --build app ws` (.env um `PUBLIC_HOSTNAME` ergänzt; DB unverändert).

## Paket 13 – Diagnose WebSocket-Weiterleitung
- WS-Dienst schreibt jetzt ins Log, warum er einen Upgrade-Versuch abweist (inkl. empfangener Header), wenn eine HTTP-Anfrage ohne Upgrade ankommt und wenn `/notify` wegen falschem Token abgelehnt wird (`docker compose logs ws`).
- `app` startet erst, nachdem `ws` gestartet ist (depends_on).
- Deploy: nur `docker compose up -d --build ws` nötig für die Diagnose; die geänderte docker-compose.yml wird beim nächsten Neuerzeugen von `app` wirksam.

## Paket 14 – Fix WebSocket-Weiterleitung (/ws/ws)
- Ursache: `ProxyPassMatch "^/ws$" "ws://ws:3001/ws"` hat den Pfad doppelt angehängt (Anfrage kam als `/ws/ws` beim WS-Dienst an, der sie abwies → 502). Apache-Regel jetzt mit Rückverweis: `^/(ws)$` → `ws://ws:3001/$1`.
- WS-Dienst akzeptiert zusätzlich `/ws/ws` (greift sofort, auch ohne neu gebautes `app`).
- Diagnose-Log schreibt keine Cookies/Tokens mehr.
- Deploy: `ws` neu bauen reicht, damit es funktioniert; `app` zusätzlich neu bauen, um die saubere Apache-Regel zu bekommen.

## Paket 15 – Live-Übernahme im offenen Detailfenster
- Notizen, Stadt/Platz/Platztyp und Adresse aktualisieren sich jetzt auch live, wenn jemand anders sie ändert (vorher nur beim Neuöffnen).
- Nach einem Nachladen (z.B. weil jemand etwas neu angelegt hat) wird das offene Detailfenster mit aufgefrischt, nicht nur das Board.
- Umsortieren per Drag&Drop (Nachricht `reorder`) wird von den anderen Browsern übernommen.
- Ein nur angeklicktes, unverändertes Eingabefeld hält Änderungen anderer nicht mehr auf. Es wartet nur noch, wenn du gerade tippst (letzte 4 s) oder der Feldinhalt verändert ist.
- Deploy: nur `app` neu bauen (`docker compose up -d --build app`).

## Paket 16 – Preisfeld nach Neuladen, schnelleres Abhaken
- Fix: Eigene Felder vom Typ „Preis“ zeigten nach dem Neuladen ein leeres Eingabefeld und setzten den gespeicherten Wert beim Öffnen auf leer (der Bearbeiten-Modus kannte nur den lokalen Eingabewert). Das Feld wird jetzt aus dem gespeicherten Bruttowert vorbelegt und der Wert beim bloßen Öffnen nicht mehr angefasst. Andere Typen (Text, Zahl, Langtext, Datum, Ja/Nein) waren nicht betroffen (getestet).
- Abhaken/Anheften/Verschieben (sofortige Einzelklicks) werden nach 40 ms statt 250 ms an den Server geschickt.
- Deploy: nur `app` neu bauen.

## Paket 17 – Chronik serverseitig
- Chronik-Einträge („Aufgabe … als erledigt markiert“, „Sektion umbenannt“, …) wurden bisher nur im Browser erzeugt und nie gespeichert (die Tabelle `history` wurde nie beschrieben). Jetzt: neue Aktion `add_history` — der Server setzt Nutzer (Anzeigename) und Zeit, speichert in `history` und meldet den Eintrag per WebSocket (`history`) an alle offenen Browser; nach dem Neuladen sind die Einträge da.
- Pro Karte/Stadt werden die letzten 100 angezeigt, in der Datenbank höchstens 200 behalten. Beim Löschen einer Karte wird ihre Chronik mit entfernt.
- Einträge zu einer noch nicht gespeicherten Karte warten, bis die Karte angelegt ist, und werden dann nachgereicht.
- Die Chronik ist nicht mehr Teil des Zustandsabgleichs (macht ihn auch etwas schlanker). Keine Schema-Änderung nötig (`history` existiert bereits).
- Deploy: nur `app` neu bauen.

## Paket 18 – Chronik bei Stadt-Umbenennung
- Beim Umbenennen einer Stadt wandert ihre Chronik mit (neue Aktion `move_city_history`), danach folgt der Eintrag „Stadt umbenannt“.
- `delete_city` löscht die Chronik nicht mehr; verwaiste Stadt-Einträge (Stadt existiert nicht mehr) werden nach 1 Tag automatisch entfernt.
- Deploy: nur `app` neu bauen. Keine Änderung an docker-compose, .env oder Datenbank.

## Paket 19 – Zugangsdaten verschlüsselt speichern
- CalDAV-/CardDAV-/SMTP-Passwörter liegen in der Datenbank nur noch verschlüsselt (libsodium, `enc:v1:…`). Schlüssel: neue Variable `SETTINGS_ENC_KEY` in der `.env` (z. B. `openssl rand -hex 32`). Schlüssel sichern und nicht ändern.
- Vorhandene Klartext-Passwörter werden beim nächsten Laden automatisch verschlüsselt. Ohne Schlüssel bleibt alles wie bisher (Warnung im app-Log).
- Alte Audit-Log-Einträge zur Sync-Konfiguration (enthielten die Passwörter im Klartext) werden geleert; neue Einträge enthalten keine Werte mehr.
- Oberfläche unverändert: Admins sehen und bearbeiten die Passwörter wie vorher.
- Deploy: `SETTINGS_ENC_KEY` in die .env, dann `app` neu bauen. docker-compose geändert (eine neue Variable), Datenbank/Schema unverändert.

## Paket 20 – Nächtliches Backup
- Neuer Service `backup` (Image mariadb:11, kein eigener Build): jede Nacht um `BACKUP_TIME` ein Datenbank-Dump (`kanban-db-<Zeit>.sql.gz`) und ein Archiv der Uploads (`kanban-uploads-<Zeit>.tar.gz`) im Host-Verzeichnis `BACKUP_DIR`. Dateien älter als `BACKUP_KEEP_DAYS` werden gelöscht (nur eigene Dateien). Beim Start des Containers wird einmal gesichert (`BACKUP_ON_START=false` schaltet das ab).
- Variablen (alle in der `.env`): `BACKUP_DIR`, `BACKUP_TIME`, `BACKUP_KEEP_DAYS`, `BACKUP_ON_START`, `TZ`.
- Log: `docker logs <projekt>-backup-1`. Manuell sofort sichern: `docker exec <projekt>-backup-1 /backup.sh once`.
- **Wiederherstellen** (Datenbank): `zcat kanban-db-….sql.gz | docker exec -i <projekt>-db-1 mariadb -u kanban -p<DB_PASSWORD> kanban`. Uploads: Archiv in das Volume `uploads` entpacken. Die `.env` (v. a. `SETTINGS_ENC_KEY`) separat sichern – ohne den Schlüssel sind die Passwörter im Dump nicht lesbar.
- Deploy: `docker-compose.yml` und Ordner `backup/` ersetzen, Variablen in die `.env`, Stack neu starten. Keine Änderung an Datenbank oder App-Image.

## Paket 21 – Speichern-Knopf zuverlässig + aussagekräftige Chronik
- Fix: In Bearbeiten-Zeilen (Termin, Ansprechpartner, Eigenes Feld, Show-Termin) ging der erste Klick auf „Speichern“ ins Leere, wenn zuvor ein Feld (z. B. die Uhrzeit) bearbeitet wurde – das Feld verlor beim Klick den Fokus und die Zeile wurde neu aufgebaut. Jetzt genügt ein Klick.
- Chronik mit Vorher/Nachher, z. B. `Termin "Begehung" von 12:00 Uhr auf 15:00 Uhr verschoben` (bei Tageswechsel mit Wochentag/Datum), Ende geändert, umbenannt, Notizen geändert; Ansprechpartner (`Name`, `Position`, `Telefon von … auf …`, `E-Mail … hinzugefügt`), Eigene Felder (`von 100 auf 120 geändert`), Show-Termine (`von 14:00 Uhr auf 16:30 Uhr verschoben`). Ohne tatsächliche Änderung entsteht kein Eintrag mehr.
- Nur Frontend (`public/index.html`). Deploy: `app` neu bauen; docker-compose, `.env` und Datenbank unverändert.

## Paket 22 – DAV-Sync-Dienst (Spiegel)
- Neuer Service `sync` (gleiches Image wie `app`, Befehl `php sync_worker.php`): läuft dauerhaft, unabhängig vom Browser. Der DAV-Server (Kalender/Adressbuch) wird immer auf den Stand der App gebracht – Erstellen, Ändern, Löschen.
- Takt (`SYNC_INTERVAL`, Standard 10 s): neue/geänderte Einträge senden, in der App gelöschte entfernen. Alle `SYNC_FULL_EVERY` Sekunden (Standard 900): alles neu senden (überschreibt Änderungen am Server/Handy) und Einträge löschen, die die App nicht kennt.
- Fehler (Server nicht erreichbar o. ä.): automatische Wiederholung mit wachsender Pause (10 s … max. 5 min), Meldungen im Log (`docker logs <projekt>-sync-1`).
- Aktiv, sobald in den Einstellungen eine URL eingetragen ist und „Wie oft synchronisieren“ nicht auf „Nur manuell“ steht (z. B. „Automatisch“).
- Mehrere Auslöser (Dienst, Browser, Cronjob, Knopf) können sich nicht überschneiden (Datenbank-Sperre).
- **Achtung:** Der volle Abgleich löscht ALLES im Ziel-Adressbuch/-Kalender, was die App nicht kennt – dafür ein eigenes Adressbuch/einen eigenen Kalender verwenden.
- Außerdem: Text „(simuliert)“ im Termin-Formular entfernt.
- Deploy: `docker-compose.yml`, `.env` (zwei optionale Variablen) und Projektordner ersetzen, Stack neu starten (baut `app` und `sync`). Datenbank unverändert.

## Paket 23 – Sync-Einstellungen speichern + echter Verbindungstest
- Fix: Das erste Speichern der Kalender-/Kontakt-/SMTP-Einstellungen wurde vom Server als „Konflikt“ abgewiesen (Vergleich des Ausgangswerts mit den Vorgabewerten der Oberfläche, z. B. leere Felder, Port 587) und die Eingabe verworfen. Der Vergleich ignoriert jetzt leere Werte, Vorgabewerte und Schreibweise (587 = „587“, Spaltenreihenfolge).
- Nach einem Konflikt bleiben die Einstellungen vollständig (Vorgaben werden ergänzt) statt leer zu werden. Die Meldung neben „Speichern“ zeigt das tatsächliche Ergebnis (nicht mehr immer „✓ Gespeichert“).
- „Verbindung testen“ prüft jetzt wirklich (mit den Formularwerten, auch ungespeichert): CalDAV/CardDAV per PROPFIND (Anmeldung/Adresse), SMTP per Verbindung + Anmeldung, ohne Mail zu versenden. Neue API-Aktion `test_connection` (nur Admin).
- Texte „simuliert/Mockup“ in den Einstellungen entfernt.
- Deploy: `app` neu bauen (der Dienst `sync` nutzt dasselbe Image, ebenfalls neu bauen). docker-compose, `.env` und Datenbank unverändert.

## Paket 24 – Fix „Jetzt synchronisieren“
- Fix: „Jetzt synchronisieren“ und „Vollständig abgleichen“ meldeten „Ungültiger oder leerer Anfrage-Inhalt“, weil sie ohne Inhalt aufgerufen wurden. Der Browser sendet jetzt einen leeren Inhalt, und der Server akzeptiert bei den Sync-Aktionen auch einen komplett leeren Aufruf.
- Deploy: `app` neu bauen. docker-compose, `.env` und Datenbank unverändert.

## Paket 25 – Neu angelegte Einträge vollständig speichern, Show-Termine, Statusanzeige
- **Fix (wichtig):** Beim Anlegen eines Ansprechpartners/Termins/… speicherte der Server nur wenige Spalten (z. B. Vor-/Nachname). Anrede, Position, Notizen, Termin-Zeiten, Haken u. a. gingen verloren, weil der Browser den neuen Eintrag danach als vollständig gespeichert ansah („manchmal“ = je nachdem, ob die Felder vor oder nach dem ersten Speichern eingetragen wurden). Der Server trägt jetzt beim Anlegen alle mitgeschickten Felder nach (gilt für Karten, Sektionen, Kontakte, Termine, Aufgaben, Eigene Felder, Show-Termine, Spalten).
- **Fix (wichtig):** Die genauen Show-Termine (Datum + Uhrzeit) wurden gar nicht auf dem Server gespeichert und waren nach dem Neuladen weg bzw. zurückgesetzt. Jetzt in der neuen Spalte `show_dates.dates_json` (wird beim ersten Laden automatisch angelegt, keine manuelle Migration nötig; `schema.sql` für Neuinstallationen angepasst). Altbestand (Einzeldaten ohne Uhrzeit) wird mit 14:00 übernommen. Zeitraum-Termine (Von/Bis) waren schon vorher in Ordnung.
- Statusanzeige unten rechts („Synchron“, „Speichert …“, „Ungespeicherte Änderungen“) stammte aus dem alten Gesamt-Speichern und ist weg. Sichtbar bleiben nur Probleme (Verbindungsproblem, Konflikt). Rückmeldung zum Speichern geben die Knöpfe und „✓ Gespeichert“.
- Es gibt keinen alten Speicherweg mehr: Server und Browser verwenden ausschließlich die Aktionen create/patch/delete/replace_list/reorder_list/patch_settings.
- Deploy: `app` neu bauen (und `sync`). docker-compose und `.env` unverändert; Datenbank: Spalte `dates_json` wird automatisch ergänzt.

## Paket 26 – Einstellungen speichern (2. Speichern), Kalender-Sync robuster
- **Fix:** Wer in derselben Einstellungs-Ansicht mehrmals speicherte (z. B. Kalender, dann Kontakte, dann Kalender erneut), dessen späteres „Speichern“ ging ins Leere und zeigte trotzdem „✓ Gespeichert“. Ursache: Nach dem automatischen Sync lädt der Browser den Stand neu und ersetzte dabei die Einstellungs-Objekte, auf die das Formular noch zeigte. Jetzt bleiben die Objekte erhalten. Gibt es nichts zu speichern, steht „Keine Änderungen zu speichern.“
- **Kalender-Sync:** Termine ohne Beginn (entstanden durch den Fehler beim Anlegen, siehe Paket 25) werden übersprungen statt den ganzen Lauf abzubrechen; ein fehlerhafter Eintrag bricht weder Kalender- noch Kontakt-Sync mehr ab (er wird als Fehler gemeldet).
- Auto-Sync-Tempo: Kalender und Kontakte sind identisch (ca. 1,5 s nach dem Speichern, wenn „Wie oft synchronisieren“ des jeweiligen Bereichs auf „Automatisch“ steht – die Einstellung gilt getrennt für Kalender und Kontakte). Zusätzlich prüft der Dienst `sync` alle 10 s.
- Deploy: `app` und `sync` neu bauen; compose/.env/DB unverändert.

## Paket 27 – Termine ohne Endzeit im DAV-Kalender
- Ein Termin ohne Endzeit wurde ohne Ende exportiert; Kalender-Apps zeigten „14:00 – 14:00“. Jetzt bekommt er beim Export Beginn + Standarddauer (`DAV_DEFAULT_DURATION` in der `.env`, Minuten, Standard 60; `0` = wie bisher ohne Endzeit). In der App selbst bleibt der Termin ohne Endzeit.
- Bereits exportierte Termine werden beim nächsten vollen Abgleich (spätestens nach `SYNC_FULL_EVERY`, Standard 15 Minuten, oder per „Jetzt synchronisieren“) korrigiert.
- Deploy: `docker-compose.yml` ersetzen (neue Variable bei `app` und `sync`), `app` und `sync` neu bauen. Datenbank unverändert.

## Paket 28 – DAV: fehlende Dateien werden automatisch neu hochgeladen
- `api/sync_engine.php`: Vor jedem Lauf wird die Dateiliste des DAV-Servers gelesen. Fehlt eine bekannte
  Termin-/Kontaktdatei dort, wird sie neu hochgeladen – auch wenn sich im Kanban nichts geaendert hat
  (vorher: gleicher Hash => uebersprungen, die Datei blieb dauerhaft weg).
- Aenderungen an compose, .env oder DB: keine.

## Paket 29 – Großer Umbau: kein Datenverlust, DAV-Sync neu, Mehrbenutzer
**Neu gebaut**
- Vorläufige IDs im Browser sind negativ und stoßen nie mit echten zusammen. Jede Neuanlage trägt einen Schlüssel: nochmal speichern nach einer Zeitüberschreitung legt nichts doppelt an.
- Stadt umbenennen/zusammenführen macht der Server in einer Transaktion (`rename_city`), nichts wird gelöscht oder neu angelegt.
- DAV: nur noch der Dienst `sync` spricht mit dem DAV-Server. Soll-Ist-Abgleich über die Tabelle `dav_objects`; Löschen ganzer Karten/Städte kommt in Sekunden an. Ist die Dateiliste nicht lesbar, wird nichts angefasst. „Jetzt synchronisieren“ beauftragt den Dienst und zeigt Ergebnis bzw. Fehler.
- Nachladen ist ein Drei-Wege-Abgleich: offene Formulare und ungespeicherte Eingaben bleiben erhalten.

**Behoben**
- Uploads lagen neben dem Docker-Volume (nicht im Backup, nach Neubau weg) – jetzt im Volume.
- Haken/Pin entfernen, Termin zweimal verschieben, Spalte löschen, Datei umbenennen, Upload in neue Sektion, verknüpfte Aufgabe.
- Enddatum/Vorgabezeit/Zeiträume um 1–2 Stunden bzw. einen Tag verschoben. Das Ende wandert mit dem Beginn mit.
- Notizen/Adresse/Stadt-Block: Rückfrage beim Schließen. Sitzung abgelaufen: Anmeldung über der App, Eingaben bleiben.
- WebSocket: nach Unterbrechung wird nachgeladen, Hinweis bei Ausfall, nur eine Verbindung.
- Gelöschte Benutzer sind sofort draußen; neues Passwort meldet alle Geräte ab; „Angemeldet bleiben“ verträgt gleichzeitige Anfragen.
- Suche nach Ansprechpartnern, Hauptkontakt in der Serienmail, Bcc und Kalenderanhang, Änderungsprotokoll, Kartenreihenfolge.

**Einstellungen:** Synchronisation nur noch „Automatisch“ oder „Aus“; Spalten werden abgewählt statt ausgewählt (neue sind automatisch dabei).

**Deploy:** `app`, `sync` und `ws` neu bauen. Datenbank passt sich selbst an. `CRON_TOKEN` wird nicht mehr gebraucht (`cron_sync.php` entfällt). Tests: `tests/run.sh`.
