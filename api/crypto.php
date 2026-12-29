<?php
declare(strict_types=1);

// Verschluesselung der Zugangsdaten (CalDAV/CardDAV/SMTP-Passwoerter) in settings.sync_config.
// Schluessel kommt aus der Umgebungsvariable SETTINGS_ENC_KEY (.env). Verfahren: libsodium secretbox
// (XSalsa20-Poly1305, authentifiziert). Gespeichert wird "enc:v1:" + base64(nonce + chiffrat).
// Ohne Schluessel bleibt alles beim Alten (Klartext) und es wird eine Warnung ins Log geschrieben.
// Bereits vorhandene Klartext-Passwoerter werden weiter gelesen und beim naechsten Zugriff verschluesselt.

const SECRET_PREFIX = 'enc:v1:';
const SECRET_SECTIONS = ['caldav', 'carddav', 'smtp'];

function secret_key(): ?string
{
    $k = getenv('SETTINGS_ENC_KEY') ?: '';
    if ($k === '') return null;
    return hash('sha256', 'kanban-settings-v1|' . $k, true);
}

function secret_encrypt(string $plain): string
{
    if ($plain === '' || str_starts_with($plain, SECRET_PREFIX)) return $plain;
    $key = secret_key();
    if ($key === null) return $plain;
    $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    return SECRET_PREFIX . base64_encode($nonce . sodium_crypto_secretbox($plain, $nonce, $key));
}

function secret_decrypt(string $stored): string
{
    if (!str_starts_with($stored, SECRET_PREFIX)) return $stored;   // Altbestand im Klartext
    $key = secret_key();
    if ($key === null) { error_log('SETTINGS_ENC_KEY fehlt - gespeicherte Passwoerter koennen nicht entschluesselt werden.'); return ''; }
    $raw = base64_decode(substr($stored, strlen(SECRET_PREFIX)), true);
    $n = SODIUM_CRYPTO_SECRETBOX_NONCEBYTES;
    if ($raw === false || strlen($raw) <= $n) return '';
    $plain = sodium_crypto_secretbox_open(substr($raw, $n), substr($raw, 0, $n), $key);
    if ($plain === false) { error_log('Passwort konnte nicht entschluesselt werden (falscher SETTINGS_ENC_KEY?).'); return ''; }
    return $plain;
}

// JSON aus der DB -> Array mit Klartext-Passwoertern (nur im Speicher verwenden, nie loggen).
function sync_config_decode(?string $json): array
{
    if ($json === null || $json === '') return [];
    $cfg = json_decode($json, true);
    if (!is_array($cfg)) return [];
    foreach (SECRET_SECTIONS as $s) {
        if (isset($cfg[$s]['password']) && is_string($cfg[$s]['password'])) {
            $cfg[$s]['password'] = secret_decrypt($cfg[$s]['password']);
        }
    }
    return $cfg;
}

// Array mit Klartext-Passwoertern -> JSON fuer die DB (Passwoerter verschluesselt).
function sync_config_encode($cfg): string
{
    if (!is_array($cfg)) $cfg = [];
    foreach (SECRET_SECTIONS as $s) {
        if (isset($cfg[$s]['password']) && is_string($cfg[$s]['password'])) {
            $cfg[$s]['password'] = secret_encrypt($cfg[$s]['password']);
        }
    }
    return json_encode($cfg);
}

// Einmalig/laufend: Klartext-Altbestand verschluesseln und alte Audit-Log-Eintraege mit Passwoertern bereinigen.
function sync_config_migrate(PDO $pdo): void
{
    if (secret_key() === null) { error_log('WARNUNG: SETTINGS_ENC_KEY ist nicht gesetzt - Zugangsdaten werden im Klartext gespeichert.'); return; }
    $raw = $pdo->query('SELECT sync_config FROM settings WHERE id = 1')->fetchColumn();
    if ($raw) {
        $cfg = json_decode((string)$raw, true);
        $plain = false;
        if (is_array($cfg)) foreach (SECRET_SECTIONS as $s) {
            $p = $cfg[$s]['password'] ?? '';
            if (is_string($p) && $p !== '' && !str_starts_with($p, SECRET_PREFIX)) $plain = true;
        }
        if ($plain) {
            $pdo->prepare('UPDATE settings SET sync_config = ? WHERE id = 1 AND sync_config = ?')
                ->execute([sync_config_encode($cfg), $raw]);
        }
    }
    $pdo->exec("UPDATE audit_log SET old_value = NULL, new_value = NULL WHERE entity_type = 'settings' AND field = 'syncConfig' AND (old_value IS NOT NULL OR new_value IS NOT NULL)");
}

// Vergleichsform fuer die Konflikt-Pruefung (compare-and-swap) der Sync-Einstellungen: leere Werte und die
// Vorgabewerte der Oberflaeche zaehlen als "nicht gesetzt", Zahlen/Texte sind gleichwertig ("587" = 587),
// Listen (z. B. ausgenommene Spalten) sind ungeordnet. Sonst meldet der erste Speichervorgang faelschlich einen Konflikt.
function sync_config_norm($cfg): array
{
    $defaults = ['smtp' => ['port' => '587', 'senderName' => 'Adrenalin-Arena'], '*' => ['interval' => 'manual']];
    $clean = function ($v) use (&$clean) {
        if (is_array($v)) {
            $isList = array_keys($v) === range(0, count($v) - 1);
            $out = array_map($clean, $v);
            $out = array_filter($out, fn($x) => !($x === '' || $x === null || $x === []));
            if ($isList) { $out = array_map('strval', array_values($out)); sort($out); }
            else ksort($out);
            return $out;
        }
        return is_scalar($v) ? (string)(is_bool($v) ? (int)$v : $v) : '';
    };
    $out = [];
    foreach ((is_array($cfg) ? $cfg : []) as $section => $vals) {
        if (!is_array($vals)) continue;
        $vals = $clean($vals);
        foreach (array_merge($defaults['*'], $defaults[$section] ?? []) as $k => $d) {
            if (isset($vals[$k]) && $vals[$k] === $d) unset($vals[$k]);
        }
        if ($vals) $out[$section] = $vals;
    }
    ksort($out);
    return $out;
}
