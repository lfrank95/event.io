<?php
declare(strict_types=1);

// Erkennt HTTPS auch hinter einem Reverse-Proxy/Tunnel (z.B. Cloudflare Tunnel) - dort
// spricht der Besucher zwar HTTPS mit Cloudflare, die Verbindung vom Tunnel-Dienst zum
// eigenen Container laeuft dahinter aber intern oft als normales HTTP. $_SERVER['HTTPS']
// allein wuerde das faelschlich als "kein HTTPS" werten. Der X-Forwarded-Proto-Header wird
// von Cloudflare (und praktisch jedem anderen Reverse-Proxy) zuverlaessig mitgeschickt und
// verraet das urspruengliche Protokoll des Besuchers.
function is_https(): bool
{
    if (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') return true;
    return strtolower($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
}

function kanban_session_start(): void
{
    if (session_status() === PHP_SESSION_NONE) {
        ini_set('session.gc_maxlifetime', '43200');   // 12 Stunden Leerlauf statt 24 Minuten
        session_set_cookie_params([
            'httponly' => true,
            'samesite' => 'Lax',
            // Nur ueber HTTPS senden, wenn tatsaechlich per HTTPS zugegriffen wird - sonst
            // wuerde das Sitzungs-Cookie im eigenen Netzwerk (z.B. http://192.168.x.x)
            // ueberhaupt nicht gesetzt. Bei HTTPS-Betrieb (z.B. online erreichbar) greift
            // es automatisch, genau wie beim "Angemeldet bleiben"-Cookie.
            'secure' => is_https(),
        ]);
        session_start();
    }
}

function require_login(): void
{
    kanban_session_start();
    if (empty($_SESSION['user_id'])) {
        try_remember_login(); // "Angemeldet bleiben"-Cookie pruefen, bevor aufgegeben wird
    }
    // Benutzer jedes Mal frisch nachschlagen: geloeschte Zugaenge sind sofort draussen, neue Rollen gelten sofort.
    if (!empty($_SESSION['user_id']) && !refresh_session_user()) { $_SESSION = []; session_destroy(); }
    if (empty($_SESSION['user_id'])) {
        json_error('Nicht angemeldet.', 401);
    }
    // CSRF-Schutz fuer alles ausser einfachen GET-Abfragen - Token wird beim Login vergeben
    // und muss bei aendernden Anfragen im Header mitgeschickt werden.
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
        $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
        if (empty($_SESSION['csrf_token']) || !hash_equals($_SESSION['csrf_token'], $sent)) {
            json_error('Ungueltiges CSRF-Token.', 403, ['csrf' => true]);
        }
    }
    // Sitzung sofort wieder freigeben: PHP sperrt sie sonst bis zum Ende der Anfrage, und eine langsame Anfrage
    // (Mailversand, Verbindungstest) haelt alle anderen desselben Nutzers auf. $_SESSION bleibt lesbar.
    session_write_close();
}

// false = Benutzer gibt es nicht mehr, ist gesperrt oder das Passwort wurde seit der Anmeldung geaendert
function refresh_session_user(): bool
{
    $st = db()->prepare('SELECT username, role, full_name, password_hash, blocked, must_change FROM users WHERE id = ?');
    $st->execute([$_SESSION['user_id']]);
    $u = $st->fetch();
    if (!$u || $u['blocked']) return false;
    $mark = substr(hash('sha256', $u['password_hash']), 0, 16);
    if (isset($_SESSION['pw_mark']) && $_SESSION['pw_mark'] !== $mark) return false;
    $_SESSION['pw_mark'] = $mark;
    $_SESSION['username'] = $u['username'];
    $_SESSION['role'] = $u['role'] ?: 'user';
    $_SESSION['full_name'] = $u['full_name'];
    $_SESSION['must_change'] = (bool)$u['must_change'];
    return true;
}

function current_username(): string { return $_SESSION['username'] ?? ''; }
function current_user_role(): string { return $_SESSION['role'] ?? 'user'; }

function require_admin(): void
{
    if (current_user_role() !== 'admin') {   // require_login() lief bereits am Anfang von api.php
        json_error('Nur fuer Admins.', 403);
    }
}

function do_login(string $username, string $password, bool $rememberMe = false): bool
{
    kanban_session_start();
    // Anmelden geht mit dem Benutzernamen oder der E-Mail-Adresse (beides ist eindeutig, siehe user_save)
    $stmt = db()->prepare("SELECT id, username, password_hash, role, full_name, blocked, must_change FROM users WHERE username = ? OR (email <> '' AND email = ?)");
    $stmt->execute([$username, $username]);
    $row = $stmt->fetch();
    if (!$row || !password_verify($password, $row['password_hash'])) {
        return false;
    }
    if ($row['blocked']) json_error('Dieser Zugang ist gesperrt. Bitte wende dich an einen Admin.', 403);
    session_regenerate_id(true);
    $_SESSION['user_id'] = $row['id'];
    $_SESSION['pw_mark'] = substr(hash('sha256', $row['password_hash']), 0, 16);
    $_SESSION['must_change'] = (bool)$row['must_change'];
    $_SESSION['username'] = $row['username'];
    db()->prepare('UPDATE users SET last_login = NOW() WHERE id = ?')->execute([$row['id']]);
    $_SESSION['role'] = $row['role'] ?: 'user';
    $_SESSION['full_name'] = $row['full_name'];
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
    if ($rememberMe) {
        create_remember_token((int)$row['id']);
    }
    return true;
}

// Ausweis fuer die Offline-Kopie: damit fragt ein abgemeldeter Browser, ob es seinen Benutzer noch gibt, ohne dass andere Namen ausprobieren koennen
function user_tag(int $id): string { return $id . '.' . substr(hash_hmac('sha256', "offline:$id", app_secret()), 0, 24); }

// Was der Browser ueber den angemeldeten Benutzer wissen muss
function session_info(): array
{
    $st = db()->prepare('SELECT first_name, last_name, email, must_change FROM users WHERE id = ?'); $st->execute([$_SESSION['user_id']]); $u = $st->fetch();
    return ['username' => $_SESSION['username'], 'role' => $_SESSION['role'], 'fullName' => $_SESSION['full_name'], 'first' => $u['first_name'], 'last' => $u['last_name'], 'email' => $u['email'], 'mustChange' => (bool)$u['must_change'], 'csrf' => $_SESSION['csrf_token'], 'tag' => user_tag((int)$_SESSION['user_id'])];
}

function no_users_yet(): bool { return !db()->query('SELECT 1 FROM users LIMIT 1')->fetchColumn(); }

const REMEMBER_COOKIE = 'remember_token';
const REMEMBER_DAYS = 30;
const REMEMBER_MAX_DAYS = 90; // feste Obergrenze, siehe Kommentar bei first_login_at im Schema

// "Angemeldet bleiben" - bewusst NICHT einfach die normale Sitzung sehr lange gueltig
// gemacht (das waere riskanter, ein einzelner gestohlener Sitzungs-Cookie bliebe dann
// wochenlang gueltig), sondern ein separates, eigenes Cookie nach dem bewaehrten
// Selector+Validator-Muster:
// - "selector" (oeffentlich, dient nur zum schnellen Auffinden der Zeile) und "validator"
//   (geheim, beweist den Besitz) werden beide zufaellig erzeugt.
// - In der Datenbank landet NUR ein Hash des Validators - wie beim Passwort. Selbst bei
//   einem Datenbank-Leck laesst sich daraus kein gueltiges Cookie mehr basteln.
// - Bei JEDER Benutzung wird der Validator ausgetauscht (Rotation) - ein einmal benutztes
//   Cookie ist damit wertlos. Taucht ein bereits ausgetauschter (alter) Validator nochmal
//   auf, ist das ein klares Anzeichen fuer Diebstahl - dann werden vorsorglich ALLE
//   "Angemeldet bleiben"-Cookies dieses Nutzers gesperrt.
// - expires_at verlaengert sich bei jeder Nutzung (gleitendes Fenster), first_login_at
//   bleibt aber fest - spaetestens REMEMBER_MAX_DAYS nach dem allerersten Login ist so
//   oder so wieder eine echte Passwort-Anmeldung noetig.
function create_remember_token(int $userId): void
{
    $selector = bin2hex(random_bytes(9));
    $validator = bin2hex(random_bytes(33));
    $now = date('Y-m-d H:i:s');
    $expiresAt = date('Y-m-d H:i:s', time() + REMEMBER_DAYS * 86400);
    db()->prepare('INSERT INTO remember_tokens (user_id, selector, validator_hash, expires_at, first_login_at) VALUES (?, ?, ?, ?, ?)')
        ->execute([$userId, $selector, hash('sha256', $validator), $expiresAt, $now]);
    set_remember_cookie($selector, $validator);
    // Abgelaufene Eintraege gleich mit aufraeumen (kein Cronjob dafuer noetig) - faellt nur
    // gelegentlich an, damit das nicht bei jedem Login zusaetzliche Arbeit macht.
    if (random_int(1, 20) === 1) {
        db()->exec('DELETE FROM remember_tokens WHERE expires_at < NOW()');
    }
}

function set_remember_cookie(string $selector, string $validator): void
{
    setcookie(REMEMBER_COOKIE, $selector . ':' . $validator, [
        'expires' => time() + REMEMBER_DAYS * 86400,
        'path' => '/',
        'httponly' => true,
        // "Secure" nur erzwingen, wenn tatsaechlich per HTTPS zugegriffen wird - im
        // eigenen Netzwerk (z.B. http://192.168.x.x:6700) waere das Cookie sonst
        // schlicht nie gesetzt worden. Ueber HTTPS betrieben, greift es automatisch.
        'secure' => is_https(),
        'samesite' => 'Lax',
    ]);
}

function clear_remember_cookie(): void
{
    setcookie(REMEMBER_COOKIE, '', ['expires' => time() - 3600, 'path' => '/']);
}

// Wird von require_login() aufgerufen, wenn keine aktive Sitzung besteht - versucht, anhand
// des "Angemeldet bleiben"-Cookies automatisch wieder einzuloggen.
function try_remember_login(): void
{
    $cookie = $_COOKIE[REMEMBER_COOKIE] ?? '';
    if (!$cookie || strpos($cookie, ':') === false) return;
    [$selector, $validator] = explode(':', $cookie, 2);

    $stmt = db()->prepare('SELECT id, user_id, validator_hash, prev_validator_hash, rotated_at, expires_at, first_login_at FROM remember_tokens WHERE selector = ?');
    $stmt->execute([$selector]);
    $row = $stmt->fetch();
    if (!$row) return; // unbekannter Selector - Cookie ignorieren, aber nicht als Angriff werten

    $tooOld = strtotime($row['first_login_at']) < time() - REMEMBER_MAX_DAYS * 86400;
    if (strtotime($row['expires_at']) < time() || $tooOld) {
        db()->prepare('DELETE FROM remember_tokens WHERE id = ?')->execute([$row['id']]);
        clear_remember_cookie();
        return;
    }

    // Mehrere Anfragen gleichzeitig (Seite + Bilder + WebSocket) kommen alle mit demselben Cookie an. Die erste tauscht den
    // Code aus, die uebrigen duerfen den vorigen noch 60 Sekunden benutzen - das ist kein Diebstahl.
    $given = hash('sha256', $validator);
    $isPrev = !hash_equals($row['validator_hash'], $given) && $row['prev_validator_hash'] && hash_equals($row['prev_validator_hash'], $given)
        && $row['rotated_at'] && strtotime($row['rotated_at']) > time() - 60;
    if (!$isPrev && !hash_equals($row['validator_hash'], $given)) {
        // Der Selector war bekannt, aber der Validator passt nicht mehr - das bedeutet, ein
        // BEREITS ROTIERTES (also schon einmal benutztes) Cookie wurde hier nochmal
        // vorgelegt. Das ist das eigentliche Diebstahl-Warnsignal des Verfahrens: der
        // rechtmaessige Besitzer haette laengst den NEUEN Validator, nicht mehr den alten.
        // Vorsichtshalber ALLE "Angemeldet bleiben"-Cookies dieses Nutzers sperren.
        db()->prepare('DELETE FROM remember_tokens WHERE user_id = ?')->execute([$row['user_id']]);
        clear_remember_cookie();
        return;
    }

    // Gueltig - einloggen UND das Cookie sofort rotieren (neuer Validator, alter verfaellt).
    $userStmt = db()->prepare('SELECT id, username, role, full_name FROM users WHERE id = ? AND blocked = 0');
    $userStmt->execute([$row['user_id']]);
    $user = $userStmt->fetch();
    if (!$user) return;
    db()->prepare('UPDATE users SET last_login = NOW() WHERE id = ?')->execute([$user['id']]);

    session_regenerate_id(true);
    $_SESSION['user_id'] = $user['id'];
    $_SESSION['username'] = $user['username'];
    $_SESSION['role'] = $user['role'] ?: 'user';
    $_SESSION['full_name'] = $user['full_name'];
    $_SESSION['csrf_token'] = bin2hex(random_bytes(32));

    if ($isPrev) return;   // Code wurde gerade eben schon ausgetauscht
    $newValidator = bin2hex(random_bytes(33));
    // Verlaengerung nie ueber die feste 90-Tage-Obergrenze hinaus, egal wie oft
    // zwischendurch genutzt wird.
    $slidingExpiry = time() + REMEMBER_DAYS * 86400;
    $hardCap = strtotime($row['first_login_at']) + REMEMBER_MAX_DAYS * 86400;
    $newExpiresAt = date('Y-m-d H:i:s', min($slidingExpiry, $hardCap));
    // Nur wer den aktuellen Code wirklich noch vorfindet, tauscht aus (gleichzeitige Anfragen)
    $upd = db()->prepare('UPDATE remember_tokens SET prev_validator_hash = validator_hash, rotated_at = ?, validator_hash = ?, expires_at = ? WHERE id = ? AND validator_hash = ?');
    $upd->execute([date('Y-m-d H:i:s'), hash('sha256', $newValidator), $newExpiresAt, $row['id'], $given]);
    if ($upd->rowCount() === 1) set_remember_cookie($selector, $newValidator);
}

// Bremst wiederholte Anmeldeversuche aus: pro Benutzername UND pro IP-Adresse getrennt
// gezaehlt (Benutzername allein liesse sich sonst gezielt fuer andere sperren, IP allein
// waere bei mehreren Leuten im selben Buero/WLAN zu grob). Nach $maxAttempts
// fehlgeschlagenen Versuchen innerhalb von $windowMinutes wird der naechste Versuch
// abgelehnt, OHNE ueberhaupt das Passwort zu pruefen.
function is_login_locked(string $username, string $ip, int $maxAttempts = 5, int $windowMinutes = 15): bool
{
    $stmt = db()->prepare(
        'SELECT COUNT(*) AS cnt FROM login_attempts
         WHERE success = 0 AND attempted_at > (NOW() - INTERVAL ? MINUTE)
           AND (username = ? OR ip_address = ?)'
    );
    $stmt->execute([$windowMinutes, $username, $ip]);
    return (int)$stmt->fetch()['cnt'] >= $maxAttempts;
}

function record_login_attempt(string $username, string $ip, bool $success): void
{
    db()->prepare('INSERT INTO login_attempts (username, ip_address, success) VALUES (?, ?, ?)')
        ->execute([$username, $ip, $success ? 1 : 0]);
    // Aufraeumen alter Eintraege gleich mit erledigen (kein Cronjob dafuer noetig) - die
    // Tabelle waechst sonst dauerhaft, obwohl nur die letzten 15 Minuten je gebraucht werden.
    if (random_int(1, 20) === 1) {
        db()->exec("DELETE FROM login_attempts WHERE attempted_at < (NOW() - INTERVAL 1 DAY)");
    }
}

function do_logout(): void
{
    kanban_session_start();
    $cookie = $_COOKIE[REMEMBER_COOKIE] ?? '';
    if ($cookie && strpos($cookie, ':') !== false) {
        [$selector] = explode(':', $cookie, 2);
        db()->prepare('DELETE FROM remember_tokens WHERE selector = ?')->execute([$selector]);
    }
    clear_remember_cookie();
    $_SESSION = [];
    session_destroy();
}


// ---------- Kurzlebiges Token fuer die WebSocket-Anmeldung ----------
// Der WebSocket-Dienst (eigener Container) kennt keine PHP-Sitzung. Deshalb stellt die App
// nach erfolgreichem Login ein kurzlebiges, signiertes Token aus (60s gueltig), das der
// Browser beim Verbinden an den WebSocket-Dienst schickt; der Dienst laesst es von ws_verify.php
// pruefen.
function ws_token_secret(): string
{
    return hash('sha256', 'kanban-ws-token|' . app_secret());
}
function ws_token_make(string $username): string
{
    $payload = base64_encode(json_encode(['u' => $username, 'exp' => time() + 60]));
    return $payload . '.' . hash_hmac('sha256', $payload, ws_token_secret());
}
function ws_token_check(string $token): ?string
{
    $parts = explode('.', $token, 2);
    if (count($parts) !== 2) return null;
    if (!hash_equals(hash_hmac('sha256', $parts[0], ws_token_secret()), $parts[1])) return null;
    $data = json_decode((string)base64_decode($parts[0], true), true);
    if (!is_array($data) || empty($data['u']) || ($data['exp'] ?? 0) < time()) return null;
    return (string)$data['u'];
}
