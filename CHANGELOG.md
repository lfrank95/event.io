# Changelog

## [0.4.0] - 2026-12-29

- **Works without the server.** Install event.org from the browser as an app (needs HTTPS). It starts from the device, shows the last known state and accepts changes, new places and file uploads offline. Everything is sent once the server is back, even if the app was closed in between.
- **Files on the device**: files of places in "Zugesagt" are taken along automatically; choose other columns in the settings or keep single places offline.
- **Two versions instead of overwriting**: if two people change the same field, both versions stay on the card with name and time until someone picks one. The same applies when one person deletes something another one has changed offline. Places with open decisions are marked on the board and counted in the header.
- Signing out or blocking a user removes the copy from the device. Mail and DAV credentials are never stored there.
- Uploads continue after a lost connection.

## [0.3.0] - 2026-12-29

A place now opens with an **overview** for looking things up; the familiar form is one animated click away under "Bearbeiten".

- **Overview**: next show, what is due and what is still to be paid at a glance, followed by everything coming up in order, contacts with call button, costs, files and what is still missing. Tapping a line opens only that part and returns afterwards.
- **Tick off everything**: tasks, appointments, poster dates, and costs once they are paid. Deposits can be marked as returned.
- **Categories** (power, water, posters, site) with your own names, colours and recognition words in the settings. They are recognised automatically, can be changed with a tap and filter the overview.
- **Files** show their status (signed, filled in, …) and category in neatly aligned columns. File statuses and their colours can be managed in the settings.
- **Quick entry**: one line for tasks, appointments, shows, contacts, costs, notes and "Strom bezahlt". The app recognises what is meant.
- Tasks and appointments share one list and one input in the form.
- Fixed: cost fields with a single line had a yellow frame.

## [0.2.2] - 2026-12-29

- **Proper user management**: click a user to edit first name, last name, user name, e-mail and role, block the account, set a password or reset it to a one-time password that has to be replaced at the next sign-in. The list shows who signed in when.
- Sign in with user name or e-mail address. Everyone can edit their own name and e-mail.
- Board columns are 50% wider.

## [0.2.1] - 2026-12-29

- **Company or authority** for contacts, recognised while typing, with suggestions and sent to the phone.
- **Shows per place**: planned and past ones in their own list, several days and times at once, past ones also as just "Mai 2024". Existing appointments called "Vorstellung" or "Show" move there automatically.
- Full name can be entered during first-time setup and changed later in the settings; admins can also change the names of other users.
- The name (instead of the user name) is shown to others looking at the same place.
- Board columns have a fixed width instead of stretching across the page.

## [0.2.0] - 2026-12-29

Completely rebuilt interface, data model and synchronisation. Existing data is converted automatically on first start, after an automatic backup.

- **Type instead of filling in forms.** One line is enough: "Mrs Klein, power, phone, mail" becomes a contact, "12.01. 15 Uhr" an appointment in the next matching year, "300 € per day net, 10.01 + 17.01" two show days with the final gross price.
- **Costs are calculated**: rent times show days, posters by piece, side and day, net/gross, deposits and totals. Show days and poster periods appear in the calendar automatically.
- **Everything saves immediately**, with undo. Works entirely by keyboard, including moving places and cities.
- **New views**: calendar, address book, settings. Suggestions, abbreviations and custom fields can be managed there.
- **Files** get tidy names and tags while uploading.
- **Contacts, tasks and appointments for a whole city**, not only for a single place.
- **Reliable multi-user editing**: changes are sent as atomic batches, compared field by field. Entry locks are gone; if two people change the same field, both are told and can pick either version. Work continues while offline.
- **Phone sync** now includes show days, poster periods and task deadlines; calendar and contacts can be switched off per column.
- Fonts are bundled, no requests to third parties.
- Removed: sections. Their contents moved to the place itself.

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
