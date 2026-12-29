"""Oberflaeche im echten Browser, teils mit zwei Nutzern gleichzeitig. Aufruf: python3 tests/test_ui.py [testname ...]"""
import re
from playwright.sync_api import sync_playwright
from stack import *
up(); c = Client(); ben = Client('ben')
pw = sync_playwright().start(); br = pw.chromium.launch(); errors = []
def login(u='anna'):
    p = br.new_context(timezone_id='Europe/Berlin', locale='de-DE', viewport={'width': 1400, 'height': 1000}).new_page()
    p.route(re.compile('googleapis'), lambda r: r.abort()); p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(BASE); p.fill('#login-username', u); p.fill('#login-password', 'passwort1'); p.click('#login-form button[type=submit]'); p.wait_for_selector('.column'); p.wait_for_timeout(500); return p
def toast(p): return p.inner_text('#save-toast') if p.query_selector('#save-toast.show') else ''
def oc(p, name): p.locator('.card', has_text=name).first.click(); p.wait_for_selector('#card-modal.show'); p.wait_for_timeout(250)
def ask(p, label): p.locator('#confirm-dialog').get_by_text(label, exact=True).click()
def asking(p): return p.locator('#confirm-dialog').is_visible()
def done(p): p.context.close()

def aufgaben():
    "Haken setzen/entfernen, anpinnen"
    _, s = c.card('Aufg'); t = c.create('checklist_item', section_id=s, text='Strom', done=True); p = login(); oc(p, 'Aufg')
    p.locator('.checklist-row input[type=checkbox]').click(); p.wait_for_timeout(500); check('Haken weg', sql(f'select done from checklist_items where id={t}') == '0', toast(p))
    p.locator('.checklist-row .pin-toggle').click(); p.wait_for_timeout(300); p.locator('.checklist-row .pin-toggle').click(); p.wait_for_timeout(500); check('an- und wieder abgepinnt', sql(f'select pinned from checklist_items where id={t}') == '0', toast(p)); done(p)
def termine():
    "Termin: mehrfach verschieben, Enddatum, Vorgabezeit, verknuepfte Aufgabe"
    _, s = c.card('Term'); a = c.create('appointment', section_id=s, title='B', start_at='2027-07-05 14:00'); p = login(); oc(p, 'Term'); q = lambda: sql(f'select start_at,end_at from appointments where id={a}')
    def edit(f): p.locator('.appointment-view .icon-btn-edit').first.click(); f(); p.locator('.appointment-row [data-done]').click(); p.wait_for_timeout(400)
    for z in ('15:00', '16:00', '930'): edit(lambda: p.locator('.appointment-row .smart-time-input').first.fill(z))
    check('dreimal direkt hintereinander (930 = 09:30)', q().startswith('2027-07-05 09:30'), (q(), toast(p)))
    edit(lambda: p.click('[data-add-end]')); check('+ Enddatum = eine Stunde spaeter', q() == '2027-07-05 09:30:00\t2027-07-05 10:30:00', q())
    edit(lambda: p.locator('.appointment-row .smart-time-input').first.fill('18:00')); check('Ende wandert mit', q() == '2027-07-05 18:00:00\t2027-07-05 19:00:00', q())
    edit(lambda: p.locator('.appointment-row .smart-time-input').last.fill('12:00')); check('Ende vor Beginn wird korrigiert', q().endswith('19:00:00'), q())
    p.locator('[data-role-add="appointments"]').click(); p.fill('.appointment-row [data-f="title"]', 'Treffen'); h = (time.localtime().tm_hour + 1) % 24
    v = p.locator('.appointment-row .smart-time-input').first.input_value(); lokal = p.evaluate('new Date().getHours()'); check('Vorgabe = naechste volle Stunde', v == f'{(lokal + 1) % 24:02d}:00', v)
    p.locator('[data-link-task]').check(); p.wait_for_timeout(200); p.locator('.appointment-row [data-done]').click(); p.wait_for_timeout(700)
    check('verknuepfte Aufgabe gespeichert', sql("select k.text from appointments a join checklist_items k on k.id=a.linked_task_id where a.title='Treffen'") == 'Vorbereitung: Treffen', toast(p)); p.reload(); p.wait_for_selector('.card'); check('nach Neuladen nichts offen', not p.evaluate("document.querySelector('.ent-dirty')")); done(p)
def kontakte():
    "Kontakt anlegen, suchen, loeschen"
    cid, s = c.card('Kont'); p = login(); oc(p, 'Kont'); p.click('[data-role-add="contacts"]'); r = p.locator('.contact-row'); r.locator('[data-f=anrede]').select_option('Frau'); r.locator('[data-f=nachname]').fill('Zwiebel'); r.locator('[data-f=role]').fill('Chefin'); r.locator('[data-field=phones] input').fill('0611')
    r.locator('[data-done]').click(); p.wait_for_timeout(600); check('komplett gespeichert', sql(f"select anrede,nachname,role,phone from contacts k join contact_phones f on f.contact_id=k.id where section_id={s}") == 'Frau\tZwiebel\tChefin\t0611', toast(p))
    p.locator('.contact-main-star').click(); p.wait_for_timeout(400); check('Hauptkontakt', sql(f'select main_contact_id from cards where id={cid}') == sql(f'select id from contacts where section_id={s}')); done(p)
    p = login(); p.fill('#search-input', 'zwiebel'); p.wait_for_timeout(400); check('Suche findet Ansprechpartner', p.locator('.card').count() == 1); oc(p, 'Kont'); p.click('[data-remove-view]'); check('Name in der Rueckfrage', 'Zwiebel' in p.inner_text('#confirm-dialog'), p.inner_text('#confirm-dialog')); ask(p, 'Ja, löschen'); p.wait_for_timeout(500); check('geloescht', sql(f'select count(*) from contacts where section_id={s}') == '0'); done(p)
def schliessen():
    "Ungespeichertes geht beim Schliessen nicht verloren"
    cid, _ = c.card('Noti'); p = login(); oc(p, 'Noti'); p.click('#notes-edit-btn'); p.fill('#card-desc-input', 'wichtig'); p.mouse.click(5, 500); p.wait_for_timeout(200); check('Rueckfrage kommt', asking(p)); ask(p, 'Speichern'); p.wait_for_timeout(700)
    check('Notiz gespeichert, Fenster zu', sql(f'select description from cards where id={cid}') == 'wichtig' and not p.query_selector('#card-modal.show')); oc(p, 'Noti'); p.click('#address-edit-btn'); p.fill('#card-street-input', 'Weg 1'); p.mouse.click(5, 500); p.wait_for_timeout(200); ask(p, 'Verwerfen'); p.wait_for_timeout(400); check('Verwerfen verwirft', sql(f'select address_street from cards where id={cid}') == ''); oc(p, 'Noti'); p.mouse.click(5, 500); p.wait_for_timeout(300); check('ohne Aenderung keine Rueckfrage', not asking(p) and not p.query_selector('#card-modal.show')); done(p)
def stadt():
    "Stadt umbenennen: nichts geht verloren, nichts Fremdes verschwindet"
    for i in range(5): c.card(f'S{i}', 'Hof')
    s = c.create('section', city_name='Hof', name='Amt'); [c.create('contact', section_id=s, nachname=f'H{i}') for i in range(3)]; c.create('appointment', section_id=s, title='HT', start_at='2027-01-05 14:00'); c.upload(s)
    snap = lambda: [sql(f'select group_concat(id order by id) from {t}') for t in ('cards', 'sections', 'contacts', 'appointments', 'files')]; v = snap(); p = login(); b = login('ben'); p.on('dialog', lambda d: d.accept('Hof an der Saale'))
    p.locator('[data-open-city="Hof"]').first.click(); p.wait_for_timeout(300); p.click('#city-rename-btn'); p.wait_for_timeout(900); check('alle IDs unveraendert', snap() == v, (v, snap())); check('neue Stadt', sql("select count(*) from cards where city_name='Hof an der Saale'") == '5'); check('Fenster zeigt weiter alles', p.locator('#city-sections-list .contact-view').count() == 3)
    check('Ben sieht es sofort', b.locator('[data-open-city="Hof an der Saale"]').count() > 0 and b.locator('[data-open-city="Hof"]').count() == 0); p.click('#close-city-modal-btn'); p.wait_for_timeout(300); check('keine offenen Reste', not asking(p)); p.wait_for_timeout(500); check('spaeter immer noch alles da', snap() == v); done(p); done(b)
def ids():
    "Sehr viele Eintraege: neue ueberschreiben keine alten"
    _, s = c.card('IDs'); sql('alter table contacts auto_increment=995'); [c.create('contact', section_id=s, nachname=f'Alt{i}') for i in range(80)]; p = login(); oc(p, 'IDs'); p.click('[data-role-add="contacts"]'); r = p.locator('.contact-row'); r.locator('[data-f=nachname]').fill('NEU'); r.locator('[data-done]').click(); p.wait_for_timeout(700)
    check('80 alte + 1 neuer', sql(f"select sum(nachname like 'Alt%'),sum(nachname='NEU') from contacts where section_id={s}") == '80\t1', toast(p)); done(p)
def zwei_nutzer():
    "Zwei Nutzer gleichzeitig"
    cid, s = c.card('Zwei'); k = c.create('contact', section_id=s, nachname='Tel'); c.post('replace_list', dict(entity='contact_phone', parent_id=k, values=['111'])); p = login(); oc(p, 'Zwei'); p.click('.contact-edit-btn'); p.fill('[data-field=phones] input', '222'); f = p.locator('[data-f=notes]'); f.fill('meine Not')
    ben.card('ZweiB'); ben.patch('cards', cid, 'subgroup_name', 'Zwei', 'ZweiX'); ben.post('replace_list', dict(entity='contact_phone', parent_id=k, values=['333'], expected_old=['111'])); p.wait_for_timeout(1500)
    check('Formular bleibt offen, Eingaben bleiben', p.locator('.contact-row').count() == 1 and p.input_value('[data-field=phones] input') == '222' and f.input_value() == 'meine Not'); check('Rest wird live aktualisiert', p.locator('.card', has_text='ZweiB').count() == 1 and 'ZweiX' in p.inner_text('#card-title-display'))
    f.press_sequentially('iz'); check('Cursor bleibt im Feld', f.input_value() == 'meine Notiz'); p.click('.contact-row [data-done]'); p.wait_for_timeout(700); check('Konflikt wird gemeldet statt verschluckt', 'NICHT gespeichert' in toast(p), toast(p)); check('Rest trotzdem gespeichert, Bens Nummer gilt', sql(f"select notes,(select phone from contact_phones where contact_id={k}) from contacts where id={k}") == 'meine Notiz\t333')
    ben.post('delete', dict(table='cards', id=cid)); p.wait_for_timeout(700); check('offene Karte von anderem geloescht: Fenster zu + Hinweis', not p.query_selector('#card-modal.show') and 'gelöscht' in toast(p), toast(p)); p.wait_for_timeout(500); check('wird nicht wiederbelebt', sql("select count(*) from cards where place_name='ZweiX'") == '0'); done(p)
def sperre():
    "Sperre: wer bearbeitet, sperrt den Eintrag"
    _, s = c.card('Sperr'); c.create('contact', section_id=s, nachname='L'); p = login(); b = login('ben'); oc(p, 'Sperr'); oc(b, 'Sperr'); p.click('.contact-edit-btn'); p.wait_for_timeout(900); check('Ben sieht die Sperre', 'Anna' in b.inner_text('#card-sections-list') or 'anna' in b.inner_text('#card-sections-list')); p.click('.contact-row [data-cancel-edit]'); b.wait_for_timeout(1500); check('danach frei', b.locator('.ent-locked').count() == 0); done(p); done(b)
def verbindung():
    "WebSocket faellt aus und kommt wieder"
    cid, _ = c.card('Netz'); p = login(); stop('ws'); ben.patch('cards', cid, 'subgroup_name', 'Netz', 'NetzNeu'); p.wait_for_timeout(6500); check('Hinweis sichtbar', p.locator('#sync-status-bar').is_visible()); ws_start(); ok = until(lambda: (p.wait_for_timeout(200), p.locator('.card', has_text='NetzNeu').count())[1] > 0, 20); check('Verpasstes wird nachgeholt', ok); p.wait_for_timeout(1700); check('Hinweis wieder weg', not p.locator('#sync-status-bar').is_visible())
    p.evaluate("for(let i=0;i<5;i++) window.dispatchEvent(new Event('online'))"); p.wait_for_timeout(500); n = requests.Session(); n.trust_env = False; check('nur eine Verbindung', n.get('http://127.0.0.1:3001/health').json()['connections'] == 1); done(p)
def sitzung():
    "Sitzung laeuft ab, waehrend jemand tippt"
    cid, _ = c.card('Sitz'); p = login(); oc(p, 'Sitz'); p.click('#notes-edit-btn'); p.fill('#card-desc-input', 'Text'); [os.remove(f'{DIR}/sess/{f}') for f in os.listdir(f'{DIR}/sess')]; p.click('#notes-save-btn'); p.wait_for_timeout(600)
    check('Anmeldemaske erscheint', p.locator('#login-screen').is_visible()); p.fill('#login-password', 'passwort1'); p.click('#login-form button[type=submit]'); p.wait_for_timeout(700); check('App ist noch da', p.query_selector('#card-modal.show') is not None and not p.locator('#login-screen').is_visible()); p.click('#close-modal-btn'); p.wait_for_timeout(300)
    check('Eingabe noch da: Rueckfrage', asking(p)); ask(p, 'Speichern'); p.wait_for_timeout(700); check('gespeichert', sql(f'select description from cards where id={cid}') == 'Text', toast(p)); done(p); c.__init__(); ben.__init__('ben')
def dateien():
    "Datei in frisch angelegte Sektion, umbenennen, loeschen"
    cid, _ = c.card('Datei'); p = login(); msgs = []; p.on('dialog', lambda d: (msgs.append(d.message), d.accept())); oc(p, 'Datei'); p.click('[data-add="section"]'); p.wait_for_timeout(50); p.locator('[data-role-file-input]').last.set_input_files({'name': 'a.pdf', 'mimeType': 'application/pdf', 'buffer': b'x' * 2000}); p.wait_for_timeout(1200)
    q = lambda: sql(f'select f.name from files f join sections s on s.id=f.section_id where s.card_id={cid}'); check('hochgeladen', q() == 'a.pdf' and not msgs, msgs); r = p.locator('.file-row'); check('Groesse angezeigt', '2 KB' in r.inner_text(), r.inner_text()); r.locator('[data-rename]').click(); p.fill('.file-rename-input', 'Vertrag'); p.click('[data-rename-done]'); p.wait_for_timeout(600); check('umbenannt, Endung bleibt', q() == 'Vertrag.pdf', (q(), toast(p)))
    r.locator('button.row-delete').click(); ask(p, 'Ja, löschen'); p.wait_for_timeout(600); check('geloescht', q() == ''); done(p)
def board():
    "Karten ziehen, Spalten anlegen und loeschen"
    ids_ = [c.card(f'B{i}', 'Bonn', 2)[0] for i in range(4)]; p = login(); box = lambda i: p.locator(f'.card[data-card-id="{ids_[i]}"]').bounding_box(); a, b = box(3), box(1); p.mouse.move(a['x'] + 20, a['y'] + 10); p.mouse.down(); p.mouse.move(a['x'] + 22, a['y'], steps=5); p.mouse.move(b['x'] + 22, b['y'] + 5, steps=15); p.wait_for_timeout(300); p.mouse.up(); p.wait_for_timeout(700)
    zeig = p.evaluate("[...document.querySelectorAll('[data-folder-body=Bonn] .card')].map(e=>+e.dataset.cardId)"); pos = sql("select group_concat(position order by position),group_concat(id order by position) from cards where city_name='Bonn'").split('\t'); check('Reihenfolge eindeutig gespeichert', pos == ['0,1,2,3', ','.join(map(str, zeig))] and zeig[1] == ids_[3], (pos, zeig))
    n = int(sql('select count(*) from columns_tbl')); p.click('#add-column-inline-btn'); p.wait_for_timeout(500); p.locator('.column-title').last.fill('Test'); p.locator('[data-col-save]').last.click(); p.wait_for_timeout(500); check('Spalte angelegt', sql('select title from columns_tbl order by id desc limit 1') == 'Test'); p.locator('.column-delete').last.click(); ask(p, 'Ja, löschen'); p.wait_for_timeout(600); check('Spalte geloescht', int(sql('select count(*) from columns_tbl')) == n, toast(p)); done(p)
def neu():
    "Stadt und Platz neu anlegen"
    p = login(); p.locator('[data-add-city]').first.click(); p.fill('.pending-city-name-input', 'Gera'); p.keyboard.press('Enter'); p.wait_for_timeout(500); f = p.locator('.city-folder', has_text='Gera'); f.locator('.folder-add-inline-btn').click(); p.fill('.inline-add-input', 'Markt'); p.keyboard.press('Enter'); p.wait_for_timeout(900)
    check('Karte + Standard-Sektion', sql("select c.place_name,s.name from cards c join sections s on s.card_id=c.id where c.city_name='Gera'") == 'Markt\tPlatz', toast(p)); check('Chronik', sql("select count(*) from history where text like '%Gera%' or text like 'Platz%Markt%' or text='Platz erstellt'") >= '2'); p.locator('[data-add-city]').first.click(); p.fill('.pending-city-name-input', 'gera'); p.keyboard.press('Enter'); p.wait_for_timeout(500); check('gleiche Stadt anders geschrieben wird erkannt', p.locator('[data-open-city]', has_text=re.compile('^gera$', re.I)).count() == 1); done(p)
def nachladen():
    "Veraltete Antwort beim Nachladen ueberschreibt nichts"
    _, s = c.card('Race'); t = c.create('checklist_item', section_id=s, text='weg'); p = login(); oc(p, 'Race'); hold = []; p.route('**/api.php?action=state', lambda r: hold.append((r, r.fetch())) if not hold else r.continue_()); p.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); p.wait_for_timeout(500); p.click('[data-del-view]'); ask(p, 'Ja, löschen'); p.wait_for_timeout(500); hold[0][0].fulfill(response=hold[0][1]); p.wait_for_timeout(900); check('Geloeschtes bleibt geloescht', p.locator('.checklist-row').count() == 0 and sql(f'select count(*) from checklist_items where id={t}') == '0'); done(p)
def start():
    "Server antwortet beim Start nicht"
    p = br.new_context().new_page(); p.route('**/api.php?action=state', lambda r: r.fulfill(status=500, body='{"error":"x"}')); p.goto(BASE); p.fill('#login-username', 'anna'); p.fill('#login-password', 'passwort1'); p.click('#login-form button[type=submit]'); p.wait_for_timeout(900); check('keine erfundenen Karten, Hinweis sichtbar', p.locator('.card').count() == 0 and p.locator('#sync-status-bar').is_visible()); p.unroute('**/api.php?action=state'); check('verbindet sich selbst', until(lambda: (p.wait_for_timeout(200), p.locator('.card').count())[1] > 0, 10)); done(p)
def einstellungen():
    "Einstellungen und Sync-Knopf"
    worker_start(); p = login(); p.click('[data-view=settings]'); p.get_by_text('Synchronisation (Kalender & Kontakte)').click(); sec = p.locator('.settings-section', has_text='CalDAV').first; i = sec.locator('.settings-fields input'); i.nth(0).fill(DAV + 'cal/'); i.nth(1).fill('u'); i.nth(2).fill('x'); sec.get_by_text('Verbindung testen').click(); p.wait_for_timeout(600); check('Test ok', '✓' in sec.locator('.settings-status').inner_text(), sec.locator('.settings-status').inner_text())
    sec.locator('select').select_option('instant'); sec.get_by_text('💾 Speichern').click(); p.wait_for_timeout(500); check('gespeichert', '✓' in sec.locator('.settings-status').inner_text()); sec.get_by_text('Jetzt synchronisieren').click(); check('Knopf meldet Ergebnis', until(lambda: (p.wait_for_timeout(200), 'hochgeladen' in sec.locator('.settings-status').inner_text())[1], 20), sec.locator('.settings-status').inner_text())
    i.nth(0).fill('http://127.0.0.1:5232/u/card/'); sec.get_by_text('Verbindung testen').click(); p.wait_for_timeout(600); check('Adressbuch statt Kalender wird erkannt', 'kein Kalender' in sec.locator('.settings-status').inner_text()); p.locator('summary', has_text='Änderungsprotokoll').click(); p.click('#audit-refresh-btn'); p.wait_for_timeout(500); check('Protokoll zeigt Eintraege', p.locator('#audit-log-result tbody tr').count() > 5); done(p)
def zeitraum():
    "Show-Zeitraum im Kalender"
    cid, _ = c.card('Zeit'); m = time.strftime('%Y-%m'); c.create('show_date', card_id=cid, mode='range', date=m + '-10', end_date=m + '-11'); p = login(); p.click('[data-view=calendar]'); p.wait_for_timeout(400); d = p.evaluate("[...document.querySelectorAll('#calendar-view *')].filter(e=>e.children.length===0&&/Zeitraum/.test(e.textContent)).map(e=>{let n=e;while(n&&!/^\\s*\\d{1,2}\\b/.test(n.textContent))n=n.parentElement;return parseInt(n.textContent)})"); check('10. und 11., nicht einen Tag frueher', d == [10, 11], d); done(p)
def ersteinrichtung():
    "Frische Installation: Admin im Browser anlegen"
    sql('delete from users'); p = br.new_context().new_page(); p.goto(BASE); p.wait_for_timeout(600); check('Einrichtung wird angeboten', 'Admin-Zugang' in p.inner_text('#login-form')); p.fill('#login-username', 'chef'); p.fill('#login-password', 'geheim123'); p.fill('#login-password2', 'anders'); p.click('#login-form button[type=submit]'); p.wait_for_timeout(300); check('Tippfehler im Passwort faellt auf', 'verschieden' in p.inner_text('#login-error'))
    p.fill('#login-password2', 'geheim123'); p.click('#login-form button[type=submit]'); p.wait_for_selector('.column'); check('Admin angelegt und angemeldet', sql('select username,role from users') == 'chef\tadmin'); done(p)
def js():
    "JavaScript-Fehler"
    check('keine', not errors, errors)
run([aufgaben, termine, kontakte, schliessen, stadt, ids, zwei_nutzer, sperre, verbindung, dateien, board, neu, nachladen, start, einstellungen, zeitraum, sitzung, ersteinrichtung, js])
