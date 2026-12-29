-- event.org Kanban v2 - echtes relationales Schema statt einem einzelnen JSON-Blob.
--
-- Der zentrale Architektur-Wechsel gegenueber v1: JEDE bearbeitbare Einheit (Karte,
-- Sektion, Kontakt, Termin, ...) ist jetzt eine eigene Zeile mit eigener id. Eine Aenderung
-- ist eine gezielte UPDATE-Anweisung auf GENAU EINE Spalte einer GENAU EINEN Zeile -
-- Konflikte werden direkt von der Datenbank per "war der alte Wert noch der, den ich
-- erwartet habe" (compare-and-swap, siehe api/) erkannt. Das ersetzt den kompletten
-- Feld-fuer-Feld-JSON-Vergleich aus v1 (merge_engine.php) strukturell - es gibt keine
-- Reihenfolge-Empfindlichkeit mehr, weil nichts mehr in Text verglichen wird, sondern echte
-- SQL-Spalten mit echten Typen.
--
-- Jede Tabelle hat `updated_at` (automatisch) UND `version` (manuell hochgezaehlt bei jedem
-- Update) - `version` wird fuer den compare-and-swap gebraucht (zuverlaessiger als ein
-- Zeitstempel, der bei zwei Aenderungen in derselben Millisekunde nicht eindeutig waere).

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  full_name VARCHAR(100) NOT NULL DEFAULT '',
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS columns_tbl (
  id INT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(100) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  color VARCHAR(20) DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Name bewusst "columns_tbl" statt "columns" - "columns" ist in MariaDB/MySQL kein
-- reserviertes Wort, aber INFORMATION_SCHEMA nutzt es intern haeufig genug, dass es in der
-- Praxis oft Verwirrung stiftet - lieber eindeutig benennen.

-- Eine Stadt existiert als eigene Zeile, SOBALD sie einen Namen hat - eine gerade erst
-- angelegte, noch unbenannte Stadt ("editing"-Zustand aus v1) existiert bewusst NUR lokal im
-- Browser und wird NIE in die Datenbank geschrieben, solange sie nicht benannt wurde. Das
-- macht die ganze Klasse von Fehlern aus v1 (lokaler UI-Zustand, der versehentlich an alle
-- verteilt wird) strukturell unmoeglich - es gibt schlicht nichts zu synchronisieren, bevor
-- ein Name feststeht.
CREATE TABLE IF NOT EXISTS cities (
  name VARCHAR(150) PRIMARY KEY,
  -- Merkt sich, unter welcher Spalte die Stadt angelegt wurde - wird nur benutzt, solange
  -- die Stadt noch KEINEN Platz hat (siehe assemble_full_state()/Oberflaeche): sobald ein
  -- Platz existiert, ergibt sich die Anzeige-Spalte wieder ganz normal aus dessen eigener
  -- column_id. ON DELETE SET NULL statt RESTRICT - eine platzlose Stadt soll nicht das
  -- Loeschen einer Spalte blockieren koennen, sie zeigt dann eben in keiner Spalte mehr an.
  column_id INT DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (column_id) REFERENCES columns_tbl(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS cards (
  id INT AUTO_INCREMENT PRIMARY KEY,
  column_id INT NOT NULL,
  city_name VARCHAR(150) NOT NULL,
  place_name VARCHAR(150) NOT NULL,
  position INT NOT NULL DEFAULT 0,
  description TEXT,
  address_street VARCHAR(200) DEFAULT '',
  address_plz VARCHAR(20) DEFAULT '',
  address_city VARCHAR(150) DEFAULT '',
  place_type VARCHAR(50) DEFAULT '',
  bundesland_override VARCHAR(50) DEFAULT NULL,
  main_contact_id INT DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (column_id) REFERENCES columns_tbl(id) ON DELETE RESTRICT,
  FOREIGN KEY (city_name) REFERENCES cities(name) ON DELETE RESTRICT,
  INDEX idx_column (column_id),
  INDEX idx_city (city_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Sektionen gehoeren ENTWEDER zu einer Karte (Platz) ODER direkt zu einer Stadt (fuer
-- stadtweite Kontakte/Termine, die an keinen bestimmten Platz gebunden sind) - genau wie in
-- v1, nur jetzt strukturell erzwungen statt per Konvention.
CREATE TABLE IF NOT EXISTS sections (
  id INT AUTO_INCREMENT PRIMARY KEY,
  card_id INT DEFAULT NULL,
  city_name VARCHAR(150) DEFAULT NULL,
  name VARCHAR(150) NOT NULL DEFAULT '',
  locked TINYINT(1) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
  FOREIGN KEY (city_name) REFERENCES cities(name) ON DELETE CASCADE,
  CONSTRAINT chk_section_owner CHECK (
    (card_id IS NOT NULL AND city_name IS NULL) OR (card_id IS NULL AND city_name IS NOT NULL)
  ),
  INDEX idx_card (card_id),
  INDEX idx_city_section (city_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS contacts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  section_id INT NOT NULL,
  vorname VARCHAR(100) DEFAULT '',
  nachname VARCHAR(100) DEFAULT '',
  anrede VARCHAR(20) DEFAULT '',
  role VARCHAR(100) DEFAULT '',
  notes TEXT,
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0,
  carddav_uid VARCHAR(255) DEFAULT NULL,
  carddav_synced_at DATETIME DEFAULT NULL,
  synced_hash VARCHAR(64) DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
  INDEX idx_section_contact (section_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Telefonnummern/E-Mails als eigene Zeilen statt eines JSON-Arrays im Kontakt - die
-- Reihenfolge bleibt ueber "position" erhalten (z.B. Hauptnummer zuerst), ist aber jetzt
-- eine echte, explizite Spalte statt implizit ueber die Array-Position.
CREATE TABLE IF NOT EXISTS contact_phones (
  id INT AUTO_INCREMENT PRIMARY KEY,
  contact_id INT NOT NULL,
  phone VARCHAR(50) NOT NULL DEFAULT '',
  position INT NOT NULL DEFAULT 0,
  FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
  INDEX idx_contact_phone (contact_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS contact_emails (
  id INT AUTO_INCREMENT PRIMARY KEY,
  contact_id INT NOT NULL,
  email VARCHAR(255) NOT NULL DEFAULT '',
  position INT NOT NULL DEFAULT 0,
  FOREIGN KEY (contact_id) REFERENCES contacts(id) ON DELETE CASCADE,
  INDEX idx_contact_email (contact_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS appointments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  section_id INT NOT NULL,
  title VARCHAR(200) DEFAULT '',
  start_at DATETIME DEFAULT NULL,
  end_at DATETIME DEFAULT NULL,
  notes TEXT,
  create_task TINYINT(1) NOT NULL DEFAULT 0,
  linked_task_id INT DEFAULT NULL,
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0,
  caldav_uid VARCHAR(255) DEFAULT NULL,
  caldav_synced_at DATETIME DEFAULT NULL,
  synced_hash VARCHAR(64) DEFAULT NULL,
  version INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
  INDEX idx_section_appt (section_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS checklist_items (
  id INT AUTO_INCREMENT PRIMARY KEY,
  section_id INT NOT NULL,
  text VARCHAR(500) DEFAULT '',
  done TINYINT(1) NOT NULL DEFAULT 0,
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
  INDEX idx_section_checklist (section_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS custom_fields (
  id INT AUTO_INCREMENT PRIMARY KEY,
  section_id INT NOT NULL,
  name VARCHAR(150) DEFAULT '',
  value VARCHAR(1000) DEFAULT '',
  type VARCHAR(30) DEFAULT 'text',
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
  INDEX idx_section_customfield (section_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS files (
  id INT AUTO_INCREMENT PRIMARY KEY,
  section_id INT NOT NULL,
  name VARCHAR(255) DEFAULT '',
  stored_filename VARCHAR(255) NOT NULL,
  uploaded_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  position INT NOT NULL DEFAULT 0,
  FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
  INDEX idx_section_file (section_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS show_dates (
  id INT AUTO_INCREMENT PRIMARY KEY,
  card_id INT NOT NULL,
  mode VARCHAR(20) NOT NULL DEFAULT 'exact',
  date DATE DEFAULT NULL,
  end_date DATE DEFAULT NULL,
  dates_json TEXT NULL,
  pinned TINYINT(1) NOT NULL DEFAULT 0,
  position INT NOT NULL DEFAULT 0,
  version INT NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE,
  INDEX idx_card_showdate (card_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Bei mehreren Einzeldaten (mode='multiple' in v1) - eigene Zeilen statt JSON-Array.
CREATE TABLE IF NOT EXISTS show_date_entries (
  id INT AUTO_INCREMENT PRIMARY KEY,
  show_date_id INT NOT NULL,
  date DATE NOT NULL,
  FOREIGN KEY (show_date_id) REFERENCES show_dates(id) ON DELETE CASCADE,
  INDEX idx_showdate_entry (show_date_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Menschenlesbare Chronik - inhaltlich wie in v1, aber jetzt eine echte Tabelle statt eines
-- JSON-Arrays je Karte/Stadt. entity_type+entity_id zeigen auf cards.id bzw. cities.name.
CREATE TABLE IF NOT EXISTS history (
  id INT AUTO_INCREMENT PRIMARY KEY,
  entity_type ENUM('card','city') NOT NULL,
  entity_id VARCHAR(150) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  username VARCHAR(50) NOT NULL,
  text VARCHAR(1000) NOT NULL,
  INDEX idx_history_entity (entity_type, entity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Technisches Aenderungsprotokoll (aus v1 uebernommen, Struktur unveraendert sinnvoll).
CREATE TABLE IF NOT EXISTS audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  username VARCHAR(50) NOT NULL,
  entity_type VARCHAR(20) NOT NULL,
  entity_id VARCHAR(100) NOT NULL,
  field VARCHAR(200) NOT NULL,
  action VARCHAR(20) NOT NULL,
  old_value TEXT,
  new_value TEXT,
  INDEX idx_audit_entity (entity_type, entity_id),
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Wird ein Kontakt/Termin geloescht, der bereits eine CalDAV/CardDAV-UID hatte, muss diese
-- eine Datei auch auf dem externen Server geloescht werden - die Zeile selbst existiert
-- dann aber schon nicht mehr, um die UID daraus neu zu berechnen. Deshalb hier kurz
-- gemerkt, bis der naechste Sync-Lauf die Loeschung auf dem Server nachgeholt hat.
CREATE TABLE IF NOT EXISTS pending_dav_deletions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  type ENUM('caldav', 'carddav') NOT NULL,
  uid VARCHAR(255) NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Einstellungen: genau eine Zeile, wie der alte app_state - aber jetzt NUR noch fuer
-- wirklich globale, selten gleichzeitig bearbeitete Einstellungen (kein Konflikt-Risiko wie
-- bei Karten, deshalb hier bewusst weiterhin ein einfaches Key-Value-Modell ausreichend).
CREATE TABLE IF NOT EXISTS settings (
  id INT PRIMARY KEY DEFAULT 1,
  org_name VARCHAR(150) DEFAULT 'Adrenalin Arena',
  portfolio_link VARCHAR(500) DEFAULT '',
  mail_template TEXT,
  sync_config JSON,
  sort_mode VARCHAR(30) DEFAULT 'manual',
  audit_log_enabled TINYINT(1) NOT NULL DEFAULT 1,
  cron_last_run JSON
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT IGNORE INTO settings (id) VALUES (1);

-- "Angemeldet bleiben"-Cookies (getrennt von der normalen Sitzung, siehe auth.php fuer die
-- genaue Funktionsweise: Selector+Validator-Muster mit Rotation bei jeder Benutzung).
CREATE TABLE IF NOT EXISTS remember_tokens (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  selector VARCHAR(24) NOT NULL UNIQUE,
  validator_hash VARCHAR(255) NOT NULL,
  expires_at DATETIME NOT NULL,
  -- Bleibt beim Rotieren des Codes UNVERAENDERT (anders als expires_at, das sich bei jeder
  -- Nutzung verlaengert) - dient als feste Obergrenze: spaetestens 90 Tage nach dem
  -- allerersten Anmelden mit "Geraet vertrauen" muss sich der Nutzer sowieso nochmal mit
  -- Passwort anmelden, egal wie oft er das Cookie zwischendurch genutzt hat.
  first_login_at DATETIME NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_selector (selector)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Bremst wiederholte Anmeldeversuche aus: jeder Versuch (erfolgreich oder nicht) wird hier
-- vermerkt. Vor jedem neuen Versuch wird geprueft, ob es in der juengsten Vergangenheit schon
-- zu viele fehlgeschlagene gab - falls ja, wird nicht mal mehr das Passwort geprueft.
CREATE TABLE IF NOT EXISTS login_attempts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL,
  ip_address VARCHAR(45) NOT NULL,
  success TINYINT(1) NOT NULL,
  attempted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_login_lookup (username, attempted_at),
  INDEX idx_login_ip (ip_address, attempted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
