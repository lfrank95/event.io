#!/bin/bash
# Sicherung: Datenbank-Dump (gzip) + Uploads (tar.gz). Ziel ist /backups, wenn dort ein Ordner eingebunden ist, sonst /config/backups.
#   backup once [name]   jetzt sichern          backup loop   taeglich um BACKUP_TIME (laeuft im Container)
set -u
TIME="${BACKUP_TIME:-03:00}"; KEEP="${BACKUP_KEEP_DAYS:-14}"
if mountpoint -q /backups; then DEST=/backups; else DEST=/config/backups; fi
log() { echo "[backup $(date '+%F %T')] $*"; }

do_backup() {
  local stamp part ok; stamp="$(date '+%Y-%m-%d_%H-%M-%S')${1:+_$1}"
  mkdir -p "$DEST" || { log "FEHLER: $DEST nicht beschreibbar"; return 1; }
  part="$DEST/.kanban-db-$stamp.part"
  set -o pipefail
  mariadb-dump --single-transaction --quick --default-character-set=utf8mb4 kanban | gzip > "$part"; ok=$?
  set +o pipefail
  # Vollstaendig ist ein Dump nur mit der Schlusszeile
  if [ $ok -ne 0 ] || ! zcat "$part" 2>/dev/null | tail -n 1 | grep -q 'Dump completed'; then log "FEHLER beim Datenbank-Dump"; rm -f "$part"; return 1; fi
  mv "$part" "$DEST/kanban-db-$stamp.sql.gz"
  part="$DEST/.kanban-uploads-$stamp.part"
  tar -czf "$part" -C /config/uploads . ; ok=$?
  # 1 = "Datei hat sich waehrend des Lesens geaendert" (jemand laedt gerade hoch) - kein Fehler
  [ $ok -le 1 ] && mv "$part" "$DEST/kanban-uploads-$stamp.tar.gz" || { log "FEHLER beim Sichern der Uploads"; rm -f "$part"; return 1; }
  log "gesichert: $DEST/kanban-*-$stamp ($(du -ch "$DEST"/kanban-*"-$stamp".*gz | tail -1 | cut -f1))"
  find "$DEST" -maxdepth 1 -type f \( -name 'kanban-db-*.sql.gz' -o -name 'kanban-uploads-*.tar.gz' \) -mtime +"$KEEP" -print -delete | sed 's/^/[backup] alt, geloescht: /'
  return 0
}

if [ "${1:-loop}" = once ]; then do_backup "${2:-}"; exit $?; fi
log "taeglich um $TIME nach $DEST, Aufbewahrung $KEEP Tage"
while true; do
  now=$(date +%s); next=$(date -d "today $TIME" +%s 2>/dev/null) || { log "BACKUP_TIME '$TIME' ist keine Uhrzeit - nehme 03:00"; TIME=03:00; continue; }
  [ "$next" -le "$now" ] && next=$(date -d "tomorrow $TIME" +%s)
  sleep $((next - now)) & wait $!
  do_backup || true
  sleep 61
done
