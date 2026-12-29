<?php
declare(strict_types=1);

// Automatische Datenbank-Anpassungen. Laeuft bei jedem Verbindungsaufbau (eine kleine Abfrage) und hebt aeltere
// Datenbanken selbststaendig auf den aktuellen Stand - keine Handarbeit noetig. Alle Schritte sind wiederholbar.
const SCHEMA_VERSION = 29;

function ensure_schema(PDO $pdo): void
{
    try { $v = (int)$pdo->query('SELECT version FROM schema_version')->fetchColumn(); }
    catch (PDOException $e) { $v = 0; }
    if ($v >= SCHEMA_VERSION) return;
    if ((int)$pdo->query("SELECT GET_LOCK('kanban_schema', 30)")->fetchColumn() !== 1) throw new RuntimeException('Datenbank-Anpassung laeuft noch.');
    try {
        $pdo->exec('CREATE TABLE IF NOT EXISTS schema_version (version INT NOT NULL) ENGINE=InnoDB');
        $v = (int)$pdo->query('SELECT version FROM schema_version')->fetchColumn();
        if ($v >= SCHEMA_VERSION) return;
        $pdo->exec('ALTER TABLE show_dates ADD COLUMN IF NOT EXISTS dates_json TEXT NULL');
        // Rotation des "Angemeldet bleiben"-Codes: der vorige Code gilt noch kurz weiter (gleichzeitige Anfragen)
        $pdo->exec('ALTER TABLE remember_tokens ADD COLUMN IF NOT EXISTS prev_validator_hash VARCHAR(255) NULL, ADD COLUMN IF NOT EXISTS rotated_at DATETIME NULL');
        // Wiederholte Anlege-Anfragen (z.B. nach Zeitueberschreitung) erkennen
        $pdo->exec('CREATE TABLE IF NOT EXISTS create_keys (op_key VARCHAR(64) PRIMARY KEY, new_id INT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, INDEX idx_ck_created (created_at)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
        // Was liegt gerade auf dem DAV-Server? (siehe sync_engine.php)
        $pdo->exec("CREATE TABLE IF NOT EXISTS dav_objects (type ENUM('caldav','carddav') NOT NULL, uid VARCHAR(190) NOT NULL, target CHAR(64) NOT NULL, item_id INT NOT NULL, hash CHAR(64) NOT NULL, etag VARCHAR(255) NULL, synced_at DATETIME NOT NULL, PRIMARY KEY (type, uid)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        $pdo->exec("CREATE TABLE IF NOT EXISTS dav_state (type ENUM('caldav','carddav') PRIMARY KEY, requested_at DATETIME(3) NULL, finished_at DATETIME(3) NULL, last_ok_at DATETIME NULL, last_error TEXT NULL, last_synced INT NOT NULL DEFAULT 0, last_deleted INT NOT NULL DEFAULT 0, heartbeat_at DATETIME NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");
        $pdo->exec("INSERT IGNORE INTO dav_state (type) VALUES ('caldav'), ('carddav')");
        // Spaltenauswahl: frueher "nur diese Spalten", jetzt "alle ausser diesen" - neue Spalten sind so automatisch dabei
        $raw = $pdo->query('SELECT sync_config FROM settings WHERE id = 1')->fetchColumn();
        $cfg = $raw ? json_decode((string)$raw, true) : null;
        if (is_array($cfg)) {
            $cols = array_map('intval', $pdo->query('SELECT id FROM columns_tbl')->fetchAll(PDO::FETCH_COLUMN));
            foreach (['caldav', 'carddav'] as $t) {
                if (!isset($cfg[$t]) || !is_array($cfg[$t])) continue;
                if (is_array($cfg[$t]['syncColumns'] ?? null)) $cfg[$t]['excludedColumns'] = array_values(array_diff($cols, array_map('intval', $cfg[$t]['syncColumns'])));
                unset($cfg[$t]['syncColumns']);
                if (!in_array($cfg[$t]['interval'] ?? 'manual', ['manual', 'instant'], true)) $cfg[$t]['interval'] = 'instant';
            }
            $pdo->prepare('UPDATE settings SET sync_config = ? WHERE id = 1')->execute([json_encode($cfg)]);
        }
        $pdo->exec('DELETE FROM schema_version');
        $pdo->exec('INSERT INTO schema_version (version) VALUES (' . SCHEMA_VERSION . ')');
    } finally { $pdo->query("SELECT RELEASE_LOCK('kanban_schema')")->fetchColumn(); }
}
