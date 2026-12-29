<?php
declare(strict_types=1);

// Benutzer anlegen und aendern. Benutzername und E-Mail sind beide zum Anmelden da und muessen deshalb ueber alle Benutzer eindeutig sein.
function user_input(array $b): array
{
    $t = fn(string $k, int $n) => mb_substr(trim(preg_replace('/\s+/u', ' ', (string)($b[$k] ?? ''))), 0, $n);
    $u = ['username' => $t('username', 51), 'first_name' => $t('first', 80), 'last_name' => $t('last', 80), 'email' => mb_strtolower($t('email', 190)), 'role' => ($b['role'] ?? '') === 'admin' ? 'admin' : 'user', 'blocked' => empty($b['blocked']) ? 0 : 1];
    if ($u['username'] === '' || mb_strlen($u['username']) > 50) json_error('Bitte einen Benutzernamen eingeben (höchstens 50 Zeichen).', 400);
    if ($u['email'] !== '' && !filter_var($u['email'], FILTER_VALIDATE_EMAIL)) json_error('Die E-Mail-Adresse stimmt so nicht.', 400);
    return $u;
}
function user_full_name(array $u): string { return trim($u['first_name'] . ' ' . $u['last_name']) ?: $u['username']; }

// $id = 0 legt an. Gibt die ID zurueck.
function user_save(PDO $pdo, int $id, array $u, string $password = '', bool $mustChange = false): int
{
    foreach (['username' => 'Den Benutzernamen', 'email' => 'Die E-Mail-Adresse'] as $f => $what) {
        if ($u[$f] === '') continue;
        $st = $pdo->prepare('SELECT 1 FROM users WHERE id <> ? AND (username = ? OR email = ?) LIMIT 1'); $st->execute([$id, $u[$f], $u[$f]]);
        if ($st->fetchColumn()) json_error("$what gibt es schon bei einem anderen Benutzer.", 409);
    }
    $u['full_name'] = mb_substr(user_full_name($u), 0, 100);
    if (!$id) { $u['password_hash'] = password_hash($password, PASSWORD_DEFAULT); $u['must_change'] = (int)$mustChange; }
    try {
        if ($id) $pdo->prepare('UPDATE users SET ' . implode(', ', array_map(fn($k) => "`$k` = ?", array_keys($u))) . ' WHERE id = ?')->execute([...array_values($u), $id]);
        else $pdo->prepare('INSERT INTO users (`' . implode('`, `', array_keys($u)) . '`) VALUES (' . implode(', ', array_fill(0, count($u), '?')) . ')')->execute(array_values($u));
    } catch (PDOException $e) {
        if ((int)($e->errorInfo[1] ?? 0) === 1062) json_error('Den Benutzernamen gibt es schon.', 409);
        throw $e;
    }
    return $id ?: (int)$pdo->lastInsertId();
}

// Gut lesbar und vorzulesen: keine Zeichen, die man verwechselt (0/O, 1/l/I)
function random_password(): string
{
    $a = 'abcdefghjkmnpqrstuvwxyz23456789'; $s = '';
    for ($i = 0; $i < 12; $i++) $s .= ($i && $i % 4 === 0 ? '-' : '') . $a[random_int(0, strlen($a) - 1)];
    return $s;
}

function users_action(PDO $pdo, string $action, array $body): array
{
    $me = (int)$_SESSION['user_id'];
    $get = function (int $id) use ($pdo): array {
        $st = $pdo->prepare('SELECT * FROM users WHERE id = ?'); $st->execute([$id]);
        return $st->fetch() ?: json_error('Den Benutzer gibt es nicht mehr.', 404);
    };
    if ($action === 'profile') {   // eigene Angaben; Benutzername, Rolle und Sperre bleiben, wie sie sind
        $old = $get($me);
        user_save($pdo, $me, user_input(['username' => $old['username'], 'role' => $old['role'], 'blocked' => $old['blocked']] + $body));
        return session_info_fresh();
    }
    require_admin();
    switch ($action) {
        case 'users_list':
            return ['users' => array_map(fn($u) => ['id' => (int)$u['id'], 'username' => $u['username'], 'first' => $u['first_name'], 'last' => $u['last_name'], 'name' => $u['full_name'] ?: $u['username'], 'email' => $u['email'], 'role' => $u['role'], 'blocked' => (bool)$u['blocked'], 'mustChange' => (bool)$u['must_change'], 'created' => (int)$u['c'], 'login' => (int)$u['l']],
                $pdo->query('SELECT *, UNIX_TIMESTAMP(created_at) AS c, UNIX_TIMESTAMP(last_login) AS l FROM users ORDER BY full_name, username')->fetchAll())];
        case 'users_save':
            $id = (int)($body['id'] ?? 0); $u = user_input($body); $pw = (string)($body['password'] ?? '');
            if (!$id) {
                if (strlen($pw) < 8) json_error('Das Passwort muss mindestens 8 Zeichen haben.', 400);
                $id = user_save($pdo, 0, $u, $pw, !empty($body['mustChange']));
                log_user($pdo, 'Benutzer „' . user_full_name($u) . '“ angelegt');
                return ['id' => $id];
            }
            $old = $get($id);
            if ($id === $me && ($u['role'] !== 'admin' || $u['blocked'])) json_error('Dir selbst kannst du die Admin-Rechte nicht nehmen und dich nicht sperren.', 400);
            user_save($pdo, $id, $u);
            if ($u['blocked'] && !$old['blocked']) $pdo->prepare('DELETE FROM remember_tokens WHERE user_id = ?')->execute([$id]);
            $what = [];
            foreach (['username' => 'Benutzername', 'first_name' => 'Vorname', 'last_name' => 'Nachname', 'email' => 'E-Mail'] as $f => $l) if ($old[$f] !== $u[$f]) $what[] = "$l: " . ($old[$f] ?: '–') . ' → ' . ($u[$f] ?: '–');
            if ($old['role'] !== $u['role']) $what[] = $u['role'] === 'admin' ? 'ist jetzt Admin' : 'ist kein Admin mehr';
            if ((int)$old['blocked'] !== $u['blocked']) $what[] = $u['blocked'] ? 'gesperrt' : 'wieder freigegeben';
            if ($what) log_user($pdo, 'Benutzer „' . ($old['full_name'] ?: $old['username']) . '“: ' . implode(', ', $what));
            return ['id' => $id];
        case 'users_password':   // ohne Passwort wird eines erzeugt und genau einmal zurueckgegeben
            $id = (int)($body['id'] ?? 0); $u = $get($id); $pw = (string)($body['password'] ?? ''); $new = $pw === '';
            if ($id === $me) json_error('Dein eigenes Passwort änderst du unter „Mein Zugang“.', 400);
            if ($new) $pw = random_password();
            if (strlen($pw) < 8) json_error('Das Passwort muss mindestens 8 Zeichen haben.', 400);
            $pdo->prepare('UPDATE users SET password_hash = ?, must_change = ? WHERE id = ?')->execute([password_hash($pw, PASSWORD_DEFAULT), $new || !empty($body['mustChange']) ? 1 : 0, $id]);
            $pdo->prepare('DELETE FROM remember_tokens WHERE user_id = ?')->execute([$id]);   // alle Geraete muessen sich neu anmelden
            $pdo->prepare('DELETE FROM login_attempts WHERE username IN (?, ?)')->execute([$u['username'], $u['email'] ?: $u['username']]);   // Sperre nach Fehlversuchen aufheben
            log_user($pdo, 'Passwort von „' . ($u['full_name'] ?: $u['username']) . '“ ' . ($new ? 'zurückgesetzt' : 'geändert'));
            return $new ? ['password' => $pw] : [];
        case 'users_delete':
            $id = (int)($body['id'] ?? 0); $u = $get($id);
            if ($id === $me) json_error('Der eigene Benutzer kann nicht entfernt werden.', 400);
            $pdo->prepare('DELETE FROM users WHERE id = ?')->execute([$id]);   // laufende Sitzungen enden mit der naechsten Anfrage
            log_user($pdo, 'Benutzer „' . ($u['full_name'] ?: $u['username']) . '“ entfernt');
            return [];
    }
    json_error('Unbekannte Aktion.', 404);
}
function session_info_fresh(): array { refresh_session_user(); return session_info(); }
