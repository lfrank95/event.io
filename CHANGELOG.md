# Changelog

## [0.1.0] - 2026-12-29

First public release.

- Everything in **one container**: MariaDB, web app, WebSocket relay, CalDAV/CardDAV sync and nightly backups.
- No passwords to configure: keys are generated on first start, the admin account is created in the browser.
- Automatic backup before every update, `restore` command, health check, clean shutdown.
- Kanban board with contacts, appointments, tasks, files, custom fields and show dates.
- Live multi-user editing with entry locks, conflict detection and history.
- One-way CalDAV/CardDAV mirror to a dedicated calendar and address book.
- Mail merge over SMTP with a copy to the sender and an attached calendar file.

The earlier development log (in German) is in [`docs/CHANGELOG.de.md`](docs/CHANGELOG.de.md).
