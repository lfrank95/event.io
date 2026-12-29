<?php
declare(strict_types=1);

// Legt einen Benutzer an (auch fuer den allerersten Admin nutzbar).
// Benutzung: docker compose exec app php /var/www/html/../migration/create_user.php <benutzername> <passwort> [admin|user]

if ($argc < 3) {
    fwrite(STDERR, "Benutzung: php create_user.php <benutzername> <passwort> [admin|user]\n");
    exit(1);
}
[$_, $username, $password] = $argv;
$role = $argv[3] ?? 'admin';
if (!in_array($role, ['admin', 'user'], true)) {
    fwrite(STDERR, "Rolle muss 'admin' oder 'user' sein.\n");
    exit(1);
}

require_once __DIR__ . '/../html/db.php';
$pdo = db();
$hash = password_hash($password, PASSWORD_DEFAULT);
$stmt = $pdo->prepare('INSERT INTO users (username, full_name, password_hash, role) VALUES (?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = VALUES(role)');
$stmt->execute([$username, $username, $hash, $role]);
echo "Benutzer '$username' ($role) angelegt/aktualisiert.\n";
