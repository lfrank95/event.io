#!/bin/bash
# Naechtliches Backup: Datenbank-Dump (gzip) + Uploads (tar.gz) nach /backups, alte Sicherungen werden geloescht.
# Konfiguration ueber Umgebungsvariablen (kommen aus der .env): BACKUP_TIME (HH:MM), BACKUP_KEEP_DAYS, BACKUP_ON_START.
set -u
BACKUP_TIME="${BACKUP_TIME:-03:00}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
DEST="${BACKUP_DEST:-/backups}"
DB_HOST="${DB_HOST:-db}"; DB_NAME="${DB_NAME:-kanban}"; DB_USER="${DB_USER:-kanban}"
export MYSQL_PWD="${DB_PASS:-}"

log() { echo "[backup $(date '+%F %T')] $*"; }

do_backup() {
  local stamp; stamp="$(date '+%Y-%m-%d_%H-%M-%S')"
  mkdir -p "$DEST" || { log "FEHLER: $DEST nicht beschreibbar"; return 1; }
  local sql="$DEST/kanban-db-$stamp.sql.gz"
  if mariadb-dump -h "$DB_HOST" -u "$DB_USER" --single-transaction --quick --default-character-set=utf8mb4 "$DB_NAME" 2>"$DEST/.dump.err" | gzip > "$sql.part" \
     && [ "${PIPESTATUS[0]}" -eq 0 ] && gzip -t "$sql.part" && [ "$(stat -c %s "$sql.part")" -gt 30 ]; then
    mv "$sql.part" "$sql"; log "Datenbank gesichert: $sql ($(du -h "$sql" | cut -f1))"
  else
    log "FEHLER beim Datenbank-Dump: $(cat "$DEST/.dump.err" 2>/dev/null)"; rm -f "$sql.part" "$DEST/.dump.err"; return 1
  fi
  rm -f "$DEST/.dump.err"
  if [ -d /uploads ] && [ -n "$(ls -A /uploads 2>/dev/null)" ]; then
    local up="$DEST/kanban-uploads-$stamp.tar.gz"
    if tar -czf "$up.part" -C /uploads . && mv "$up.part" "$up"; then log "Uploads gesichert: $up ($(du -h "$up" | cut -f1))"
    else log "FEHLER beim Sichern der Uploads"; rm -f "$up.part"; fi
  fi
  # Aufraeumen: nur eigene Dateien, aelter als KEEP_DAYS
  find "$DEST" -maxdepth 1 -type f \( -name 'kanban-db-*.sql.gz' -o -name 'kanban-uploads-*.tar.gz' \) -mtime +"$KEEP_DAYS" -print -delete | sed 's/^/[backup] geloescht: /'
}

seconds_until() {
  local now target; now=$(date +%s); target=$(date -d "today $BACKUP_TIME" +%s 2>/dev/null) || { echo 86400; return; }
  [ "$target" -le "$now" ] && target=$(date -d "tomorrow $BACKUP_TIME" +%s)
  echo $((target - now))
}

[ "${1:-}" = "once" ] && { do_backup; exit $?; }

log "Start. Ziel=$DEST, taeglich um $BACKUP_TIME, Aufbewahrung $KEEP_DAYS Tage."
[ "${BACKUP_ON_START:-true}" = "true" ] && { sleep 20; do_backup; }
while true; do
  s=$(seconds_until); log "naechstes Backup in ${s}s"
  sleep "$s"; do_backup
  sleep 60
done
