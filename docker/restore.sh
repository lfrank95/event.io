#!/bin/bash
# Sicherung zurueckspielen:  docker exec -it eventorg restore                 -> zeigt vorhandene Sicherungen
#                            docker exec -it eventorg restore <db-datei>      -> Datenbank + zugehoerige Uploads
set -euo pipefail
if mountpoint -q /backups; then DEST=/backups; else DEST=/config/backups; fi
if [ $# -lt 1 ]; then echo "Vorhandene Sicherungen in $DEST:"; ls -1 "$DEST" | grep '^kanban-db-' || echo '(keine)'; exit 0; fi
f="$DEST/$(basename "$1")"
[ -f "$f" ] || { echo "Nicht gefunden: $f"; exit 1; }
zcat "$f" | tail -n 1 | grep -q 'Dump completed' || { echo "Die Datei ist unvollstaendig."; exit 1; }
if [ "${2:-}" != --yes ]; then read -rp "Aktuellen Stand durch $(basename "$f") ersetzen? (ja/nein) " a; [ "$a" = ja ] || exit 1; fi
ctl() { supervisorctl -c /etc/supervisor/eventorg.conf "$@" >/dev/null; }
echo "Sichere den aktuellen Stand ..."; backup.sh once vor-restore
ctl stop app sync
trap 'ctl start app sync' EXIT
mariadb -e 'DROP DATABASE kanban; CREATE DATABASE kanban CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci'
zcat "$f" | mariadb kanban
up="${f/kanban-db-/kanban-uploads-}"; up="${up%.sql.gz}.tar.gz"
if [ -f "$up" ]; then
  find /config/uploads -mindepth 1 -delete
  tar -xzf "$up" -C /config/uploads; chown -R www-data:www-data /config/uploads
else echo "Hinweis: keine Uploads zu dieser Sicherung gefunden, vorhandene bleiben."; fi
echo "Fertig."
