<?php
declare(strict_types=1);

require_once __DIR__ . '/db.php';
require_once __DIR__ . '/auth.php';

header('Content-Type: application/json');
$body = read_json_body();
$username = trim((string)($body['username'] ?? ''));
$password = (string)($body['password'] ?? '');
$rememberMe = !empty($body['rememberMe']);
// Hinter dem Cloudflare Tunnel sieht die App nur die interne Adresse von cloudflared - client_ip()
// nimmt dann CF-Connecting-IP (nur von privaten Absenderadressen akzeptiert), sonst die direkte Adresse.
$ip = client_ip();

if ($username === '' || $password === '') {
    json_error('Benutzername und Passwort erforderlich.', 400);
}

if (is_login_locked($username, $ip)) {
    // Eigener, klar erkennbarer Hinweis (statt derselbe wie bei falschem Passwort) - das
    // verraet keine sicherheitsrelevante Information (nur "diese Sperre ist gerade aktiv",
    // nicht ob der Benutzername ueberhaupt existiert), hilft aber echten Nutzern zu
    // verstehen, dass es kurz warten und nicht ihr Passwort ist.
    json_error('Zu viele fehlgeschlagene Versuche. Bitte in ein paar Minuten erneut versuchen.', 429);
}

if (!do_login($username, $password, $rememberMe)) {
    record_login_attempt($username, $ip, false);
    json_error('Benutzername oder Passwort falsch.', 401);
}
record_login_attempt($username, $ip, true);

kanban_session_start();
json_ok([
    'username' => $_SESSION['username'],
    'role' => $_SESSION['role'],
    'fullName' => $_SESSION['full_name'],
    'csrf' => $_SESSION['csrf_token'],
]);
