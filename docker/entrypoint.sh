#!/bin/bash
# Bereitet /config vor (Schluessel, Datenbank, Update mit vorherigem Backup) und uebergibt dann an supervisord.
set -euo pipefail
log() { echo "[start] $*"; }

export TZ="${TZ:-Europe/Berlin}"
[ -f "/usr/share/zoneinfo/$TZ" ] || { log "Unbekannte Zeitzone '$TZ' - nehme Europe/Berlin"; TZ=Europe/Berlin; }
ln -snf "/usr/share/zoneinfo/$TZ" /etc/localtime; echo "$TZ" > /etc/timezone
sed -i '/^date.timezone/d' /usr/local/etc/eventorg-php.ini; echo "date.timezone = $TZ" >> /usr/local/etc/eventorg-php.ini

mkdir -p /config/db /config/uploads /config/sessions /run/mysqld
chown mysql:mysql /config/db /run/mysqld
chown www-data:www-data /config/uploads /config/sessions
chmod 700 /config/db /config/sessions

# Schluessel: einmal erzeugen, dann immer dieselben. SETTINGS_ENC_KEY (verschluesselt die DAV-/Mail-Passwoerter) darf auch
# von aussen vorgegeben werden - dann liegt er nicht neben den Daten.
KEYS=/config/keys.env
touch "$KEYS"; chmod 600 "$KEYS"
key() { # name
  if [ -z "${!1:-}" ]; then
    grep -q "^$1=" "$KEYS" || echo "$1=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" >> "$KEYS"
    printf -v "$1" '%s' "$(sed -n "s/^$1=//p" "$KEYS")"
  fi
  export "${1?}"
}
key SETTINGS_ENC_KEY
key APP_SECRET

export NOTIFY_TOKEN="$APP_SECRET"

fresh=0
if [ ! -d /config/db/mysql ]; then
  fresh=1; log "Neue Datenbank wird angelegt"
  mariadb-install-db --user=mysql --datadir=/config/db --auth-root-authentication-method=socket --skip-test-db >/dev/null
fi

mariadbd --user=mysql & dbpid=$!
for i in $(seq 1 120); do
  mariadb-admin ping --silent >/dev/null 2>&1 && break
  kill -0 $dbpid 2>/dev/null || { log "FEHLER: Datenbank startet nicht (Meldungen siehe oben)"; exit 1; }
  [ "$i" = 120 ] && { log "FEHLER: Datenbank antwortet nicht"; exit 1; }
  sleep 1
done

# Neue App- oder Datenbank-Version: erst sichern, dann anpassen
now="$(cat /opt/eventorg/VERSION) / $(mariadbd --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)"
last="$(cat /config/.version 2>/dev/null || true)"
if [ "$fresh" = 0 ] && [ "$now" != "$last" ]; then
  log "Update: ${last:-unbekannt} -> $now. Sichere zuerst die Daten ..."
  backup.sh once vor-update || { log "FEHLER: Backup vor dem Update fehlgeschlagen - Start abgebrochen, an den Daten wurde nichts geaendert."; mariadb-admin shutdown; exit 1; }
fi
mariadb-upgrade --silent >/dev/null 2>&1 || true
# Anmeldung ueber den Socket: der Linux-Benutzer www-data IST der Datenbank-Benutzer, es gibt kein Passwort
mariadb -e "CREATE DATABASE IF NOT EXISTS kanban CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;
            CREATE USER IF NOT EXISTS 'www-data'@'localhost' IDENTIFIED VIA unix_socket;
            GRANT ALL ON kanban.* TO 'www-data'@'localhost';"
mariadb kanban < /opt/eventorg/schema.sql
echo "$now" > /config/.version
mariadb-admin shutdown; wait $dbpid || true

log "event.org $now ist bereit"
exec /usr/bin/supervisord -c /etc/supervisor/eventorg.conf
