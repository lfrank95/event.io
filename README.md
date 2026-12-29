<p align="center">
  <img src="docs/img/icon.png" alt="event.org icon" width="128" height="128">
</p>

<h1 align="center">event.org</h1>

<p align="center">
  A self-hosted Kanban board for managing event, permit and venue requests — built for a touring show business.<br>
  Live multi-user editing, per-entry saving with conflict detection, and one-way CalDAV/CardDAV mirroring to your phone.
</p>

---

## Features

- **Kanban board** grouped by city, with contacts, appointments, tasks, files, notes and custom fields per place or for a whole city.
- **Understands what you type** (German): contacts, dates, rents, deposits and poster fees are recognised from a single line, neatly formatted and calculated.
- **Overview per place**: what is due, what is still to be paid, whom to call, with tick boxes and your own colour-coded categories.
- **Offline app**: installable on phone and desktop, keeps working without the server and synchronises later. Conflicting edits are kept side by side until someone decides. Needs HTTPS.
- **Calendar and address book** built from the board; show days and poster periods appear on their own.
- **Keyboard first**, with completion, undo and instant saving; equally usable on a phone.
- **Real database schema** (MariaDB) — every card, contact and appointment is its own row; no JSON blobs.
- **Per-entry saving** with optimistic conflict detection (compare-and-set): you never silently overwrite someone else's change.
- **Live updates** via a small WebSocket relay; you see who is looking at the same place. Short connection losses are bridged.
- **History** of who changed what, per place and overall.
- **CalDAV / CardDAV sync**: appointments, deadlines, show days and contacts are mirrored one-way from the board to a dedicated calendar and address book (create, update, delete). A background worker keeps the DAV server in sync and self-heals if files go missing.
- **E-mail sending** over SMTP; DAV/SMTP passwords are stored encrypted (libsodium).
- **Nightly backups** (database dump + uploads) to a configurable directory, with retention.
- Installable as a **PWA**.

## Installation

Everything, database included, runs in a single container.

**Docker**

```bash
docker run -d --name eventorg --restart unless-stopped --stop-timeout 60 \
  -p 6700:80 -e TZ=Europe/Berlin \
  -v /path/to/config:/config -v /path/to/backups:/backups \
  ghcr.io/lfrank95/event.io:latest
```

**Docker Compose:** download [`docker-compose.yml`](docker-compose.yml) and run `docker compose up -d`.

**Unraid:** in the Unraid terminal, fetch the template once, then add the container via *Docker → Add Container → Template → eventorg*:

```bash
wget -O /boot/config/plugins/dockerMan/templates-user/my-eventorg.xml \
  https://raw.githubusercontent.com/lfrank95/event.io/main/unraid/eventorg.xml
```

Then open `http://<host>:6700` and create your admin account. Do this right away: until it exists, anyone who can reach the page can create it.

| Path / variable | Default | Purpose |
|---|---|---|
| `/config` | – | Database, uploads, keys |
| `/backups` | `/config/backups` | Nightly backups; ideally on another disk |
| `TZ` | `Europe/Berlin` | Time zone |
| `BACKUP_TIME`, `BACKUP_KEEP_DAYS` | `03:00`, `14` | When to back up, how long to keep |
| `PUBLIC_HOSTNAME` | – | Set when the app is reachable from the internet |
| `SETTINGS_ENC_KEY` | generated | Encrypts stored DAV/mail passwords; set it yourself to keep it apart from the data |
| `SYNC_INTERVAL`, `SYNC_FULL_EVERY` | `10`, `900` | DAV sync: seconds between checks / full comparisons |
| `DAV_DEFAULT_DURATION` | `60` | Minutes for appointments without an end time |

## Backups and updates

- A backup runs every night, and automatically before a new app or database version starts for the first time. If that backup fails, the container stops without touching the data.
- Back up now: `docker exec eventorg backup once`
- List backups: `docker exec -it eventorg restore`
- Restore one: `docker exec -it eventorg restore kanban-db-….sql.gz`
- `/config/keys.env` is **not** part of the backups. Without it, everything can be restored except the stored DAV and mail passwords, which then have to be entered again.
- Forgot the password? `docker exec -u www-data eventorg php /opt/eventorg/create_user.php <name> <new password> admin`

## Notes

- The DAV calendar and address book must be dedicated to this app: anything else in them is deleted.
- For access from the internet, put it behind a reverse proxy or tunnel with HTTPS.

## Under the hood

One Debian-based image runs MariaDB 11.8 (local socket only, no network port), Apache/PHP, a Node.js WebSocket relay, the DAV sync worker
and the backup job, supervised by `supervisord`. The image is rebuilt monthly for security updates.

The front end is plain JavaScript without a build step (`public/js`). Bundled fonts: Inter and Space Grotesk (SIL Open Font License, see `public/fonts`).

## Tests

End-to-end tests start the whole stack locally (MariaDB, PHP, WebSocket relay, sync worker, a real DAV server, a real browser)
in a temporary directory:

```bash
# needs: mariadb-server, php (pdo_mysql, curl, xml), node, and
pip install -r tests/requirements.txt && playwright install chromium
bash tests/run.sh

# the finished image
docker build -t eventorg:test . && python3 tests/test_container.py eventorg:test
```
