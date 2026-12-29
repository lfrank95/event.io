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

- **Kanban board** with cards, sections, contacts, appointments, tasks, files and show dates.
- **Real database schema** (MariaDB) — every card, contact and appointment is its own row; no JSON blobs.
- **Per-entry saving** with optimistic conflict detection (compare-and-set): you never silently overwrite someone else's change.
- **Live updates** via a small WebSocket relay, plus entry locks while someone is editing.
- **Server-side history** (audit log) with readable before/after descriptions.
- **CalDAV / CardDAV sync**: appointments and contacts are mirrored one-way from the board to a dedicated calendar and address book (create, update, delete). A background worker keeps the DAV server in sync and self-heals if files go missing.
- **E-mail sending** over SMTP; DAV/SMTP passwords are stored encrypted (libsodium).
- **Nightly backups** (database dump + uploads) to a configurable directory, with retention.
- Installable as a **PWA**.

## Architecture

| Service  | Purpose                                              |
|----------|------------------------------------------------------|
| `db`     | MariaDB 11                                           |
| `app`    | PHP 8.2 / Apache — API and frontend (port **6700**)  |
| `ws`     | Node.js WebSocket relay for live updates             |
| `sync`   | CalDAV/CardDAV sync worker                           |
| `backup` | Scheduled database and upload backups                |

## Quick start

```bash
cp .env.example .env      # set real passwords and a SETTINGS_ENC_KEY
docker compose up -d --build
```

Then open `http://<host>:6700`. Create the first user:

```bash
docker compose exec app php /var/www/migration/create_user.php <name> <password> admin
```

All configurable values (paths, keys, times, intervals) are set via `.env` — see `.env.example`.

## Notes

- `db/schema.sql` runs only on first database initialisation. Later schema changes are applied automatically on startup (`api/schema.php`).
- The DAV calendar and address book must be dedicated to this app: anything else in them is deleted.
- Do not commit `.env`; it is git-ignored.
- The detailed development log (in German) is in [`docs/CHANGELOG.de.md`](docs/CHANGELOG.de.md).

## Tests

End-to-end tests start the whole stack locally (MariaDB, PHP, WebSocket relay, sync worker, a real DAV server, a real browser)
in a temporary directory:

```bash
# needs: mariadb-server, php (pdo_mysql, curl, xml), node, and
pip install -r tests/requirements.txt && playwright install chromium
bash tests/run.sh
```
