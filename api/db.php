<?php
declare(strict_types=1);

// Fehler nie direkt in die Antwort an den Browser durchsickern lassen (koennte interne
// Pfade/Details preisgeben) - stattdessen ins Server-Log schreiben. Jede Aktion in api.php
// faengt Fehler ohnehin selbst ab (siehe try/catch dort) und antwortet mit einer sauberen,
// generischen Fehlermeldung; das hier ist die zusaetzliche Absicherung fuer Faelle, die
// ausserhalb dieses eigenen Auffangens passieren (z.B. ein sehr fruehes Problem beim Laden).
ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

require_once __DIR__ . '/schema.php';

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $host = getenv('DB_HOST') ?: 'db';
        $name = getenv('DB_NAME') ?: 'kanban';
        $user = getenv('DB_USER') ?: 'kanban';
        $pass = getenv('DB_PASS') ?: '';
        $pdo = new PDO(
            (getenv('DB_SOCKET') ? 'mysql:unix_socket=' . getenv('DB_SOCKET') : "mysql:host=$host") . ";dbname=$name;charset=utf8mb4",
            $user,
            $pass,
            [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
            ]
        );
        ensure_schema($pdo);
    }
    return $pdo;
}

// Gemeinsames Geheimnis von App, WebSocket-Relay und Sync-Dienst; erzeugt der Container beim ersten Start selbst
function app_secret(): string
{
    $s = getenv('APP_SECRET') ?: '';
    if ($s === '') throw new RuntimeException('APP_SECRET fehlt.');
    return $s;
}

function json_error(string $message, int $code = 400, array $extra = []): void
{
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode(array_merge(['error' => $message], $extra));
    exit;
}

function json_ok(array $data = []): void
{
    header('Content-Type: application/json');
    echo json_encode($data);
    exit;
}

function read_json_body(bool $optional = false): array
{
    $raw = file_get_contents('php://input');
    if ($optional && trim((string)$raw) === '') return [];   // Aktionen ohne Parameter duerfen ohne Inhalt aufgerufen werden
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        json_error('Ungueltiger oder leerer Anfrage-Inhalt.', 400);
    }
    return $data;
}

// Meldet eine erfolgreiche Aenderung an den WebSocket-Dienst, der sie an alle verbundenen
// Browser weiterreicht. Bewusst als eigener, sehr kurzer HTTP-Aufruf innerhalb des
// Docker-Netzwerks (kein Redis/Message-Queue noetig fuer diese Groessenordnung) - schlaegt
// dieser Aufruf fehl (WS-Dienst kurz nicht erreichbar), wird die eigentliche Aenderung
// TROTZDEM ganz normal gespeichert; die naechste periodische Ergaenzungs-Abfrage der
// Clients (siehe frontend) faengt das dann ohnehin ab. Push ist eine Beschleunigung,
// keine Voraussetzung fuer Korrektheit.
function notify_change(string $type, array $payload): void
{
    $url = (getenv('WS_INTERNAL_URL') ?: 'http://ws:3001') . '/notify';
    $body = json_encode(['type' => $type, 'payload' => $payload]);
    $ctx = stream_context_create([
        'http' => [
            'method' => 'POST',
            'header' => "Content-Type: application/json\r\n" . (($t = app_secret()) ? "X-Notify-Token: $t\r\n" : ''),
            'content' => $body,
            'timeout' => 1.5, // absichtlich kurz - darf den eigentlichen Request nie spuerbar verzoegern
            'ignore_errors' => true,
        ],
    ]);
    try {
        @file_get_contents($url, false, $ctx);
    } catch (Throwable $e) {
        // bewusst verschluckt - siehe Kommentar oben, Push ist optional
    }
}

// ---------- Werte vereinheitlichen ----------
// Browser und Datenbank schreiben denselben Wert unterschiedlich (true/1, "14:00"/"14:00:00", null/""). Verglichen und
// gespeichert wird deshalb immer die einheitliche Form - sonst entstehen Konflikte, die keine sind.
const FLAG_COLUMNS = ['done', 'pinned', 'locked', 'create_task'];
const DATETIME_COLUMNS = ['start_at', 'end_at'];
const DATE_COLUMNS = ['date', 'end_date'];
const ID_COLUMNS = ['linked_task_id', 'main_contact_id', 'column_id', 'position'];

function norm_value(string $column, $v): string
{
    if (in_array($column, FLAG_COLUMNS, true)) return $v ? '1' : '0';
    if ($v === null || $v === false) return '';
    if ($v === true) return '1';
    if (is_array($v)) return json_encode($v);
    $v = (string)$v;
    if (in_array($column, DATETIME_COLUMNS, true) && $v !== '') return substr(str_replace('T', ' ', $v), 0, 16);
    if (in_array($column, DATE_COLUMNS, true)) return substr($v, 0, 10);
    return $v;
}
// Wert, der in die Datenbank geschrieben wird
function db_value(string $column, $v)
{
    $n = norm_value($column, $v);
    if ($column === 'position' || in_array($column, FLAG_COLUMNS, true)) return (int)$n;
    if ($n === '' && ($v === null || in_array($column, array_merge(DATETIME_COLUMNS, DATE_COLUMNS, ID_COLUMNS), true))) return null;
    if (in_array($column, ID_COLUMNS, true)) return (int)$n;
    return $n;
}
// Wert, wie ihn die Oberflaeche bekommt
function out_value(string $column, $v)
{
    return $v !== null && in_array($column, DATETIME_COLUMNS, true) ? substr((string)$v, 0, 16) : $v;
}

// Compare-and-swap fuer ein einzelnes Feld: gespeichert wird nur, wenn in der Datenbank noch der Wert steht, den der
// Client zuletzt gesehen hat. Steht der gewuenschte Wert schon da (wiederholte Anfrage), ist das ebenfalls ein Erfolg.
// "position" ist reine Sortierung - dort gewinnt einfach der letzte. $field/$table kommen nur aus Positivlisten.
function cas_update(PDO $pdo, string $table, int $id, string $field, $expectedOld, $newValue): array
{
    $stmt = $pdo->prepare("SELECT `$field` FROM `$table` WHERE id = ? FOR UPDATE");
    $stmt->execute([$id]);
    $row = $stmt->fetch(PDO::FETCH_NUM);
    if (!$row) return ['status' => 'not_found'];
    $cur = norm_value($field, $row[0]);
    $new = db_value($field, $newValue);
    if ($cur === norm_value($field, $new)) return ['status' => 'ok', 'value' => out_value($field, $new)];
    if ($field !== 'position' && $cur !== norm_value($field, $expectedOld)) {
        return ['status' => 'conflict', 'current_value' => out_value($field, $row[0])];
    }
    $pdo->prepare("UPDATE `$table` SET `$field` = ?" . ($table === 'files' ? '' : ', version = version + 1') . ' WHERE id = ?')->execute([$new, $id]);
    return ['status' => 'ok', 'value' => out_value($field, $new)];
}

// Echte Besucher-Adresse: direkt per REMOTE_ADDR - ausser die Verbindung kommt aus dem privaten Netz
// (z.B. cloudflared im Docker-Netz), dann zaehlt der von Cloudflare gesetzte Header CF-Connecting-IP.
// Von aussen kann der Header nicht eingeschleust werden, weil nur Verbindungen aus privaten Adressen ihm vertrauen.
function client_ip(): string
{
    $remote = $_SERVER['REMOTE_ADDR'] ?? 'unbekannt';
    $cf = $_SERVER['HTTP_CF_CONNECTING_IP'] ?? '';
    if ($cf !== '' && filter_var($cf, FILTER_VALIDATE_IP) && filter_var($remote, FILTER_VALIDATE_IP)
        && filter_var($remote, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
        return $cf;
    }
    return $remote;
}
