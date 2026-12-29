"""Bedient die Oberflaeche im echten Browser: eine Person, zwei Personen gleichzeitig, Funkloch, Dateien, Einstellungen, Handy."""
from stack import *
import contextlib
from playwright.sync_api import sync_playwright

up(); api_ = Client()
pw = sync_playwright().start(); browser = pw.chromium.launch(); errors = []

class Page:
    """Ein angemeldeter Browser mit kurzen Wegen zu dem, was die Tests brauchen."""
    def __init__(self, user='anna', w=1280, h=900, login=True, sw=False, **kw):
        self.c = browser.new_context(service_workers='allow' if sw else 'block', viewport=dict(width=w, height=h), locale='de-DE', timezone_id='Europe/Berlin', **kw); self.c.set_default_timeout(6000)
        self.p = p = self.c.new_page(); self.k = p.keyboard
        p.on('pageerror', lambda e: 'Service worker is disabled' in str(e) or errors.append(f'{user}: {e} {(e.stack or "")[:300]}'))   # die Vorschau der Serienmail laeuft abgeschottet
        p.goto(BASE)
        if login:
            p.fill('#li-user', user); p.fill('#li-pass', 'passwort1'); p.click('#li-go')
            p.wait_for_function('ready&&ws'); p.wait_for_selector('#board .col'); p.wait_for_timeout(300)
    def ev(self, js, a=None): return self.p.evaluate(js, a)
    def t(self, sel): return self.p.inner_text(sel).replace('\n', ' ')
    def open(self, id, form=True): self.p.locator(f'#board [data-card="{id}"]').click(); self.p.wait_for_selector('#card[open]'); form and self.form()
    def form(self): self.p.click('#mode [data-m="0"]'); self.p.wait_for_function('!look&&!$("card").getAnimations({subtree:true}).length')
    def close(self): self.k.press('Escape'); self.p.wait_for_function("!document.getElementById('card').open")
    def add(self, kind, text): self.p.fill('#a-' + kind, text); self.p.press('#a-' + kind, 'Enter')
    def field(self, name, text): self.p.locator(f'.row[data-id="{name}"] .main').click(); self.p.fill('#fe', text); self.p.press('#fe', 'Enter')
    def saved(self): return until(lambda: self.ev('ready&&!inflight&&!loading&&diff().length===0'))
    def sees(self, sel, text, sec=5): return until(lambda: text in (self.p.locator(sel).first.inner_text() if self.p.locator(sel).count() else ''), sec)
@contextlib.contextmanager
def page(*a, **k):
    x = Page(*a, **k)
    try: yield x
    finally: x.c.close()

def rows(t, p): return [r for r in api_.state()[t] if r['p'] == p]
def one(t, id): return next((r for r in api_.state()[t] if r['id'] == id), None)

def anmelden():
    "Anmelden, angemeldet bleiben, abmelden"
    with page(login=False) as a:
        a.p.fill('#li-user', 'anna'); a.p.fill('#li-pass', 'falsch'); a.p.click('#li-go'); check('Falsches Passwort wird gemeldet', a.sees('#li-err', 'alsch'), a.t('#li-err'))
        a.p.fill('#li-pass', 'passwort1'); a.p.press('#li-pass', 'Enter'); a.p.wait_for_function('ready'); check('Board erscheint', a.sees('#board', 'Angefragt'))
        a.c.clear_cookies(name='PHPSESSID'); a.p.reload(); a.p.wait_for_function('ready'); check('Bleibt angemeldet ohne Sitzung', not a.ev("document.getElementById('login').open"))
        a.p.click('#b-me'); a.p.click('[data-act=logout]'); a.p.wait_for_selector('#login[open]'); check('Abmelden', True)

def anlegen():
    "Neue Anfrage und alles auf der Karte, nur mit der Tastatur"
    with page() as a:
        a.k.press('n'); a.k.type('Hanau'); a.k.press('Tab'); a.k.type('Mainwiese'); a.k.press('Tab'); a.k.type('Frau Eva Test, 06181 555 01, 0171 555 02, eva@hanau.de, Strom'); a.k.press('Control+Enter')
        check('Gespeichert', a.saved()); c = next((x for x in api_.state()['place'] if x['place'] == 'Mainwiese'), None); check('Platz in der Datenbank', c and c['city'] == 'Hanau', c)
        p = rows('person', c['id']); check('Ansprechpartner aus einer Zeile', len(p) == 1 and p[0]['anrede'] == 'Frau' and p[0]['name'] == 'Eva Test' and p[0]['org'] == '' and p[0]['mail'] == 'eva@hanau.de', p); check('Zwei Nummern', '06181 555 01' in p[0]['tel'] and '0171 555 02' in p[0]['tel'], p)
        a.open(c['id'])
        for s in ['vertrag prüfen', 'max bauer anrufen bis 12.01.', 'plakate aufhängen']: a.add('tasks', s)
        a.add('tasks', '5.1.2027 14-16 uhr begehung'); a.add('tasks', '3.2.2027 bis 5.2.2027 vorstellung'); a.add('people', 'Herr Weber, Bauhof, Wasser, 06181 555 03')
        a.add('fields', 'Kaution 1500 brutto + Miete 300 pro tag netto 10.01.2027 + 17.01.2027'); a.p.fill('#note', 'schlüssel beim pförtner'); a.p.press('#note', 'Tab')
        check('Alles gespeichert', a.saved()); t = rows('task', c['id']); check('Aufgaben in Reihenfolge', [x['text'] for x in t] == ['Vertrag prüfen', 'Max Bauer anrufen', 'Plakate aufhängen'], t); check('Frist erkannt', t[1]['date'] == '2027-01-12' and t[1]['bis'], t[1])
        e = sorted(rows('event', c['id']), key=lambda x: x['date']); check('Termin mit Uhrzeit', e[0]['date'] == '2027-01-05' and e[0]['from'] == '14:00' and e[0]['to'] == '16:00' and e[0]['title'] == 'Begehung', e); w = rows('show', c['id']); check('Vorstellung im Terminfeld landet bei den Vorstellungen', len(e) == 1 and len(w) == 1 and w[0]['date'] == '2027-02-03' and w[0]['end'] == '2027-02-05', w)
        s = api_.state(); names = {f['id']: f['name'] for f in s['field']}; v = {names[x['f']]: x['v'] for x in s['val'] if x['p'] == c['id']}; check('Kosten landen in den Feldern', 'Kaution' in v and '17.01.2027' in v.get('Platzmiete', ''), v)
        pl = one('place', c['id'])['plan']; check('Vorstellungen für den Handy-Kalender', [x['date'] for x in pl['events'] if x['kind'] == 'show'] == ['2027-01-10', '2027-01-17'], pl); check('Notiz', one('place', c['id'])['note'].startswith('Schlüssel'), one('place', c['id'])['note'])
        a.p.locator('.row[data-k=tasks] .chk').first.click(); check('Abhaken', until(lambda: rows('task', c['id'])[0]['done']))
        a.close(); a.p.reload(); a.p.wait_for_function('ready'); a.open(c['id']); check('Nach dem Neuladen alles da', a.sees('#l-tasks', 'Plakate aufhängen') and a.sees('#l-people', 'Weber') and a.sees('#l-fields', '714') and a.ev("$('note').value").startswith('Schlüssel'), a.t('#l-fields'))

def bearbeiten():
    "Bearbeiten, löschen, rückgängig"
    d = api_.place('Bearbeitungsplatz', 'Fulda'); t = api_.add('task', p=d, text='Alt'); api_.add('task', p=d, text='Zwei')
    with page() as a:
        a.open(d); a.p.locator('.row[data-k=tasks] .main').first.click(); a.p.fill('#e-text', 'neu'); a.p.locator('#f-edit .go').click(); check('Ein Klick speichert', until(lambda: one('task', t)['text'] == 'Neu'), one('task', t))
        a.k.press('Escape') if a.ev('!!edit') else None
        a.p.locator('.row[data-k=tasks] .main').first.focus(); a.k.press('Delete'); check('Löschen', until(lambda: not one('task', t))); a.p.click('#toast-u'); check('Rückgängig holt denselben Eintrag zurück', until(lambda: one('task', t)))
        a.close() if a.ev("$('card').open") else None
        a.open(d); a.p.click('#c-del'); check('Platz gelöscht', until(lambda: not one('place', d))); a.p.click('#toast-u'); check('Platz mit Aufgaben zurück', until(lambda: one('place', d) and len(rows('task', d)) == 2), rows('task', d)); check('Karte wieder auf dem Board', a.sees('#board', 'Bearbeitungsplatz'))
        a.open(d); a.p.click('#c-log'); check('Verlauf', a.sees('#lg', 'gelöscht') or a.sees('#lg', 'Anna'), a.t('#lg')); a.k.press('Escape'); a.close(); check('Alles abgeglichen', a.saved())

def verschieben():
    "Spalten und Städte"
    d = api_.place('Zugplatz', 'Gießen')
    with page() as a:
        a.p.focus(f'[data-card="{d}"]'); a.k.press('Shift+ArrowRight'); cols = [c['id'] for c in api_.state()['col']]; check('In die nächste Spalte', until(lambda: one('place', d)['col'] == cols[1])); a.k.press('Control+z'); check('Strg+Z', until(lambda: one('place', d)['col'] == cols[0]))
        a.p.wait_for_timeout(300); b = a.p.locator(f'[data-card="{d}"]').bounding_box(); a.p.mouse.move(b['x'] + 40, b['y'] + 15); a.p.mouse.down(); a.p.mouse.move(b['x'] + 70, b['y'] + 30, steps=4); q = a.p.locator('.col').nth(1).bounding_box(); a.p.mouse.move(q['x'] + 150, q['y'] + 120, steps=8); a.p.wait_for_timeout(80); a.p.mouse.up()
        check('Mit der Maus gezogen', until(lambda: one('place', d)['col'] == cols[1])); a.p.wait_for_timeout(300)
        a.p.locator('.city', has_text='Gießen').click(); a.p.fill('#w-name', 'Gießen an der Lahn'); a.p.press('#w-name', 'Enter'); check('Stadt umbenannt', until(lambda: one('place', d)['city'] == 'Gießen an der Lahn'))
        if a.ev("$('town').open"): a.k.press('Escape')
        a.p.locator('.city', has_text='Gießen').click(); a.p.click('#w-city'); a.add('people', 'Frau Amt, Ordnungsamt, 0641 1'); check('Kontakt für die ganze Stadt', until(lambda: any(c['kind'] == 'city' and c['city'].startswith('Gießen') and rows('person', c['id']) for c in api_.state()['place'])))
        a.close(); a.p.locator('.city', has_text='Gießen').click(); a.p.click('#w-city'); a.form(); check('Gleiche Stadtkarte wieder', a.sees('#l-people', 'Amt')); a.close(); check('Stadtkarte nicht auf dem Board', 'ganze Stadt' not in a.t('#board')); a.k.press('a'); check('Aber bei den Kontakten', a.sees('#pl', 'ganze Stadt'), a.t('#pl')[:200])

def zu_zweit():
    "Anna und Ben arbeiten gleichzeitig"
    d = api_.place('Gemeinschaftsplatz', 'Marburg'); p = api_.add('person', p=d, name='Klein', tel='1'); t = api_.add('task', p=d, text='Gemeinsam')
    with page() as a, page('ben') as b:
        a.open(d); b.open(d); check('Anna sieht Ben', a.sees('#c-who', 'Ben'), a.t('#c-who')); check('Ben sieht Anna', b.sees('#c-who', 'Anna'))
        a.add('tasks', 'Von Anna'); check('Kommt bei Ben an', b.sees('#l-tasks', 'Von Anna', 3)); b.add('tasks', 'Von Ben'); check('Kommt bei Anna an', a.sees('#l-tasks', 'Von Ben', 3))
        # verschiedene Felder desselben Kontakts
        a.p.locator('.row[data-k=people] .main').first.click(); b.p.locator('.row[data-k=people] .main').first.click(); a.p.fill('#e-tel', '111'); b.p.fill('#e-mail', 'k@x.de'); a.k.press('Control+Enter'); a.saved(); b.k.press('Control+Enter'); b.saved()
        r = one('person', p); check('Verschiedene Felder: beide Änderungen bleiben', r['tel'] == '111' and r['mail'] == 'k@x.de', r); check('Anna sieht beides', a.sees('#l-people', 'k@x.de'))
        # dasselbe Feld
        a.p.locator('.row[data-k=people] .main').first.click(); b.p.locator('.row[data-k=people] .main').first.click(); a.p.fill('#e-role', 'Leiterin'); b.p.fill('#e-role', 'Chefin'); a.k.press('Control+Enter'); a.saved(); b.p.wait_for_timeout(400); b.k.press('Control+Enter')
        check('Selbes Feld: Ben erfährt davon', b.sees('#toast-t', 'jemand anderem'), b.t('#toast-t')); b.saved(); check('Beide zeigen dasselbe', until(lambda: a.ev("card().people[0].role") == b.ev("card().people[0].role") == one('person', p)['role'] == 'Leiterin'))
        t0 = a.sees('#cx', 'Chefin') and a.t('#cx'); check('Beide Fassungen stehen bei beiden, mit Name und Uhrzeit', t0 and all(x in t0 for x in ['Leiterin', 'Anna, heute', 'Ben, heute', 'Uhr', 'Position', 'Zwei Fassungen']) and b.sees('#cx', 'Chefin'), a.t('#cx')); check('Zeile und Board sind markiert', a.p.locator('.row.cx2[data-k=people]').count() == 1 and a.ev("$('board').textContent.includes('zwei Fassungen')") and a.ev("$('b-cx').textContent") == '1 zu klären')
        a.p.locator('#cx button', has_text='Chefin').click(); check('Antippen entscheidet für beide', until(lambda: one('person', p)['role'] == 'Chefin' and not rows('clash', d)) and until(lambda: b.t('#cx') == ''), one('person', p)); a.p.click('#toast-u'); check('Entscheidung rückgängig', until(lambda: one('person', p)['role'] == 'Leiterin' and len(rows('clash', d)) == 1)); b.p.locator('#cx button', has_text='Leiterin').click(); check('Ben lässt es, wie es ist', until(lambda: not rows('clash', d)) and one('person', p)['role'] == 'Leiterin')
        # Kostenfeld und Tippen wird nicht gestoert
        a.p.locator('.row[data-id=Strom] .main').click(); a.p.fill('#fe', '63a am'); b.add('tasks', 'Störer'); a.p.wait_for_timeout(500); check('Tippen wird nicht unterbrochen', a.ev("document.activeElement.id==='fe'&&$('fe').value==='63a am'")); a.p.press('#fe', 'End'); a.k.type(' Verteiler'); a.k.press('Enter'); check('Feld kommt an', b.sees('#l-fields', 'Verteiler')); check('Störer nachgezeichnet', a.sees('#l-tasks', 'Störer'))
        # wirklich zeitgleich
        for i in range(8): a.ev(f"S.cards.find(c=>c.id==={d}).tasks.push(T('a{i}'));draw()"); b.ev(f"S.cards.find(c=>c.id==={d}).tasks.push(T('b{i}'));draw()")
        a.saved(); b.saved(); n = len(rows('task', d)); check('16 gleichzeitige Aufgaben, keine verloren oder doppelt', n == 4 + 16, n); check('Beide sehen dieselbe Liste', until(lambda: a.ev("card().tasks.map(t=>t.id+t.text)") == b.ev("card().tasks.map(t=>t.id+t.text)")), a.ev("card().tasks.map(t=>t.id+t.text)"))
        if a.ev('!!fe'): a.k.press('Escape')
        # loeschen, waehrend der andere bearbeitet
        i = one('task', t); b.p.locator(f'.row[data-k=tasks][data-id="{t}"] .main').click(); a.ev(f"(()=>{{const c=card();c.tasks=c.tasks.filter(x=>x.id!=={t});draw()}})()"); check('Gelöschtes während der Bearbeitung wird gemeldet', b.sees('#toast-t', 'gelöscht'), b.t('#toast-t'))
        a.close(); a.open(d); a.p.click('#c-del'); check('Platz weg: Ben wird informiert', b.sees('#toast-t', 'Anna hat diesen Platz gelöscht'), b.t('#toast-t')); check('Bens Karte ist zu', until(lambda: not b.ev("$('card').open")))

def funkloch():
    "Ohne Verbindung weiterarbeiten"
    d = api_.place('Funklochplatz', 'Alsfeld')
    with page() as a:
        a.open(d); a.c.set_offline(True); a.add('tasks', 'Offline eins'); a.add('tasks', 'Offline zwei'); check('Hinweis', until(lambda: a.p.locator('#net').is_visible())); check('Noch nichts gespeichert', not rows('task', d)); api_.add('task', p=d, text='Von anderswo'); a.c.set_offline(False)
        check('Wird nachgereicht, einmal', until(lambda: sorted(x['text'] for x in rows('task', d)) == ['Offline eins', 'Offline zwei', 'Von anderswo'], 20), rows('task', d)); check('Verpasstes kommt nach', a.sees('#l-tasks', 'Von anderswo', 15)); check('Hinweis weg', until(lambda: not a.p.locator('#net').is_visible()))
        # Antwort geht verloren: der Server hat gespeichert, der Browser weiss es nicht
        n = [0]
        def lose(r):
            n[0] += 1
            if n[0] == 1: r.fetch(); r.abort()
            else: r.continue_()
        a.p.route('**/api.php?action=ops', lose); a.add('tasks', 'Nur einmal'); r = (until(lambda: a.ev('1') and n[0] > 1), a.saved(), [x['text'] for x in rows('task', d)].count('Nur einmal')); check('Verlorene Antwort erzeugt nichts doppelt', r == (True, True, 1), r); a.p.unroute('**/api.php?action=ops')
        stop('ws'); api_.add('task', p=d, text='Ohne WebSocket'); ws_start(); check('Nach WebSocket-Neustart aktuell', a.sees('#l-tasks', 'Ohne WebSocket', 25))
        # Sitzung laeuft ab, waehrend jemand schreibt
        a.c.clear_cookies(); a.add('tasks', 'Nach Ablauf'); a.p.wait_for_selector('#login[open]'); a.p.fill('#li-pass', 'passwort1'); a.p.press('#li-pass', 'Enter'); check('Abgelaufene Sitzung verliert nichts', until(lambda: 'Nach Ablauf' in [x['text'] for x in rows('task', d)]))

def dateien():
    "Dateien hochladen, benennen, öffnen, löschen"
    d = api_.place('Dateiplatz', 'Wetzlar')
    with page() as a, page('ben') as b:
        a.open(d); b.open(d); a.p.set_input_files('#file', [{'name': 'scan0001.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF-1.4 x'}]); a.p.wait_for_selector('#e-fname'); a.p.fill('#e-fname', 'vertrag'); a.k.press('Escape') if a.p.locator('.pop:visible, .list:visible').count() else None; a.p.press('#e-fname', 'Control+Enter')
        check('Hochgeladen und benannt', until(lambda: rows('file', d) and rows('file', d)[0]['name'] != 'scan0001'), rows('file', d)); f = rows('file', d)[0]; check('Bei Ben sichtbar', b.sees('#l-files', f['name']), b.t('#l-files'))
        r = api_.s.get(BASE + f'api.php?action=download_file&inline=1&id={f["id"]}'); check('Inhalt stimmt', r.content == b'%PDF-1.4 x', r.content[:50]); check('Öffnen-Link', a.p.locator(f'#l-files a[href*="id={f["id"]}"]').count() == 1)
        a.p.set_input_files('#file', [{'name': 'boese.exe', 'mimeType': 'application/octet-stream', 'buffer': b'x'}]); check('Fremder Dateityp wird abgelehnt', a.sees('#toast-t', 'nicht erlaubt'), a.t('#toast-t')); check('und steht nicht in der Liste', len(rows('file', d)) == 1 and a.ev('card().files.length') == 1)
        if a.ev('!!edit'): a.k.press('Escape')
        a.p.locator('.row[data-k=files] .main').first.focus(); a.k.press('Delete'); check('Löschen', until(lambda: not rows('file', d))); a.p.click('#toast-u'); check('Zurückholen', until(lambda: rows('file', d)))

def einstellungen():
    "Einstellungen speichern und kommen beim anderen an"
    d = api_.place('Einstellungsplatz', 'Limburg')
    with page() as a, page('ben') as b:
        a.k.press('e'); check('Ben sieht keine Verwaltung', 'Benutzer' in a.t('#sn') and (b.k.press('e') or 'Benutzer' not in b.t('#sn')), b.t('#sn'))
        a.p.fill('#s-org', 'Testbetrieb'); a.p.press('#s-org', 'Tab'); check('Name des Betriebs', b.sees('#org', 'Testbetrieb'))
        a.p.locator('#sn button', has_text='Spalten').click(); a.p.locator('.cs input[type=text], .cs input:not([type])').first.fill('Gefragt'); a.k.press('Tab'); check('Spalte umbenannt', until(lambda: api_.state()['col'][0]['title'] == 'Gefragt'), api_.state()['col'])
        a.p.locator('[data-con]').first.uncheck(); check('Kontakte je Spalte abschaltbar', until(lambda: api_.state()['col'][0]['con'] == 0 and api_.state()['col'][0]['cal'] == 1), api_.state()['col'][0]); a.p.locator('[data-con]').first.check()
        a.p.locator('#sn button', has_text='CalDAV').click(); a.p.fill('#caldav-url', DAV + 'cal/'); a.p.fill('#caldav-username', 'u'); a.p.fill('#caldav-password', 'x'); a.p.click('[data-act="test:caldav"]'); check('Verbindungstest', until(lambda: a.ev("$('caldav-st').classList.contains('ok')")), a.t('#caldav-st'))
        a.p.click('label:has(#caldav-auto)'); a.p.locator('[data-f=caldav] .go').click(); check('Zugang gespeichert', a.sees('#caldav-st', 'Gespeichert') or a.sees('#caldav-st', 'Server'), a.t('#caldav-st')); api_.add('event', p=d, title='Handytermin', date='2027-03-03', **{'from': '10:00'}); check('Termin landet beim Handy-Kalender', until(lambda: any('Handytermin' in x for x in dav_files().values()), 20)); check('Status zeigt den Abgleich', a.sees('#caldav-st', 'auf dem Server', 15), a.t('#caldav-st'))
        a.p.reload(); a.p.wait_for_function('ready'); a.k.press('e'); a.p.locator('#sn button', has_text='CalDAV').click(); check('Nach dem Neuladen noch da', a.p.input_value('#caldav-url') == DAV + 'cal/' and a.p.is_checked('#caldav-auto') and 'Benutzername' in a.t('#sp'))
        a.p.locator('#sn button', has_text='protokoll').click(); check('Protokoll', a.sees('#jl', 'Anna')); a.p.fill('#j-find', 'Einstellungsplatz'); check('Protokoll durchsuchen', until(lambda: a.p.locator('#jl li').count() > 0 and all('Einstellungsplatz' in x for x in a.p.locator('#jl li').all_inner_texts())), a.t('#jl')[:200])
        a.p.locator('#sn button', has_text='Vorschläge').first.click(); a.p.fill('#t-new', 'Hüpfburg'); a.p.press('#t-new', 'Enter'); check('Neuer Vorschlag', until(lambda: any(t['t'] == 'Hüpfburg' for t in api_.state()['term'])) and b.ev("S.terms.some(t=>t.t==='Hüpfburg')"))
        check('Alles abgeglichen', a.saved())

def benutzer():
    "Benutzerverwaltung"
    def login(u, p): r = requests.Session(); r.trust_env = False; x = r.post(BASE + 'login.php', json=dict(username=u, password=p)); return x.status_code, x.json()
    row = lambda pg, t: pg.p.locator('#ul li', has_text=t).locator('.main')
    d = api_.place('Benutzerplatz', 'Jena')
    with page() as a, page('ben') as b:
        a.k.press('e'); a.p.locator('#sn button', has_text='Zugänge').click(); a.p.locator('[data-act="user:0"]').click()
        a.p.fill('#us-first', 'Clara'); a.p.fill('#us-last', 'von der Heide'); a.p.fill('#us-name', 'clara'); a.p.fill('#us-email', 'Clara@Example.org'); a.p.click('#us-gen'); pw = a.p.input_value('#us-pass'); a.p.locator('#f-user .go').click()
        check('Angelegt', a.sees('#ul', 'Clara von der Heide') and 'clara@example.org' in a.t('#ul') and 'noch nie angemeldet' in a.t('#ul'), a.t('#ul')); check('Erzeugtes Passwort', len(pw) == 14, pw)
        c, j = login('clara@example.org', pw); check('Anmelden mit E-Mail, eigenes Passwort verlangt', c == 200 and j['mustChange'] and j['username'] == 'clara', j)
        with page(login=False) as x:
            x.p.fill('#li-user', 'clara'); x.p.fill('#li-pass', pw); x.p.click('#li-go'); x.p.wait_for_selector('#newpw[open]'); check('Vorher sieht sie nichts', not x.ev('ready')); x.p.fill('#np-1', 'meineigenes1'); x.p.fill('#np-2', 'anders'); x.p.press('#np-2', 'Enter'); check('Ungleich wird gemeldet', x.sees('#np-err', 'nicht gleich')); x.p.fill('#np-2', 'meineigenes1'); x.p.press('#np-2', 'Enter'); check('Danach im Board', until(lambda: x.ev('ready')))
            check('Neues Passwort gilt, altes nicht', login('clara', 'meineigenes1')[1].get('mustChange') is False and login('clara', pw)[0] == 401)
            row(a, 'Clara').click(); a.p.fill('#us-name', 'clara.h'); a.p.fill('#us-email', 'ben'); a.p.locator('#f-user .go').click(); check('Falsche E-Mail abgelehnt', a.sees('#us-st', 'stimmt so nicht')); a.p.fill('#us-email', ''); a.p.fill('#us-name', 'ben'); a.p.locator('#f-user .go').click(); check('Doppelter Benutzername abgelehnt', a.sees('#us-st', 'gibt es schon'), a.t('#us-st')); a.p.fill('#us-name', 'clara.h'); a.p.fill('#us-last', 'Neu'); a.p.locator('#f-user .go').click(); check('Umbenannt', a.sees('#ul', 'Clara Neu') and 'clara.h' in a.t('#ul')); check('Sie bleibt dabei angemeldet', x.ev("call('rev').then(()=>true)"))
            row(a, 'Clara').click(); a.p.click('label:has(#us-block)'); a.p.locator('#f-user .go').click(); check('Gesperrt', a.sees('#ul', 'gesperrt')); check('Sofort draußen', x.ev("api('rev').then(()=>0,e=>e.status)") == 401); c, j = login('clara.h', 'meineigenes1'); check('Anmelden abgelehnt mit Hinweis', c == 403 and 'gesperrt' in j['error'], j)
        row(a, 'Clara').click(); a.p.click('label:has(#us-block)'); a.p.locator('#f-user .go').click(); until(lambda: 'gesperrt' not in a.t('#ul')); row(a, 'Clara').click(); a.p.click('#us-reset'); a.p.click('#us-reset'); a.p.wait_for_selector('.otp code'); pw = a.t('.otp code'); check('Einmal-Passwort', login('clara.h', pw)[1].get('mustChange') is True, pw)
        a.p.fill('#us-new', 'festgelegt1'); a.p.locator('#f-upw button', has_text='Ändern').click(); check('Passwort direkt gesetzt', until(lambda: login('clara.h', 'festgelegt1')[1].get('mustChange') is False))
        a.p.click('#us-del'); a.p.click('#us-del'); check('Entfernt', until(lambda: 'Clara' not in a.t('#ul')))
        row(a, 'das bist du').click(); check('Sich selbst nicht sperren oder entfernen', a.p.locator('#us-block, #us-del, #f-upw').count() == 0 and a.p.locator('#us-role').is_disabled()); a.k.press('Escape')
        b.p.click('#b-me'); b.p.fill('#me-first', 'Ben'); b.p.fill('#me-last', 'Beispiel'); b.p.fill('#me-email', 'ben@example.org'); b.p.press('#me-email', 'Enter'); check('Eigene Angaben ändern', b.sees('#profile-st', 'Gespeichert') and login('ben@example.org', 'passwort1')[1]['fullName'] == 'Ben Beispiel')
        z = Client('ben'); check('Verwaltung nur für Admins', [z.post(x, {'id': 1})[0] for x in ('users_save', 'users_password', 'users_delete')] == [403] * 3 and z.get('users_list')[0] == 403); z.post('profile', dict(first='Ben', last='Beispiel', role='admin', username='chef')); check('Rolle nicht über das eigene Profil änderbar', z.s.get(BASE + 'me.php').json()['role'] == 'user')
        b.p.reload(); b.p.wait_for_function('ready&&ws'); b.open(d); a.p.wait_for_timeout(500); check('Andere sehen den vollen Namen', a.ev("[...VIEWERS.values()].some(v=>v.name==='Ben Beispiel')")); check('Im Protokoll, ohne Passwort', pw not in sql('select group_concat(text) from journal') and 'zurückgesetzt' in sql('select group_concat(text) from journal'))
    sql("update users set first_name='Ben', last_name='', full_name='Ben', email='' where username='ben'")

def vorstellungen():
    "Vorstellungen je Platz und Firma/Behörde bei Kontakten"
    d = api_.place('Showplatz', 'Gera'); api_.val(d, api_.field('Platzmiete'), '', '300 € netto, Vorstellung am 07.03.2027')
    with page() as a, page('ben') as b:
        a.open(d); b.open(d); check('Aus der Platzmiete von selbst da', a.sees('#l-shows', '07.03.2027') and 'aus Platzmiete' in a.t('#l-shows'), a.t('#l-shows'))
        a.add('shows', '10.01. + 17.01. 15 und 18 uhr abendshow'); check('Zwei Tage, zwei Zeiten', until(lambda: sorted((x['date'], x['from']) for x in rows('show', d)) == [('2027-01-10', '15:00'), ('2027-01-10', '18:00'), ('2027-01-17', '15:00'), ('2027-01-17', '18:00')]), rows('show', d))
        a.add('shows', '12.05.2024 450 besucher'); a.add('shows', 'Mai 2023'); check('Gewesene mit Datum oder nur Monat', b.sees('#l-shows', 'Mai 2023') and '450 Besucher' in b.t('#l-shows') and 'Gewesen' in b.t('#l-shows'), b.t('#l-shows')); check('Anzahl', '5 geplant, 2 gewesen' in a.t('#s-shows h3'), a.t('#s-shows h3'))
        n = len(rows('show', d)); a.add('shows', 'quatsch'); check('Ohne Datum wird nichts angelegt', a.p.input_value('#a-shows') == 'quatsch' and len(rows('show', d)) == n); a.p.fill('#a-shows', '')
        a.add('shows', '07.03.2027 11 uhr'); check('Eingetragene ersetzt die abgeleitete', until(lambda: 'aus Platzmiete' not in a.t('#l-shows')), a.t('#l-shows'))
        a.p.locator('.row[data-k=shows]', has_text='Mai 2023').locator('.main').click(); check('Monat bleibt Monat', a.p.input_value('#e-date') == 'Mai 2023', a.p.input_value('#e-date')); a.p.fill('#e-date', '14.05.2023'); a.p.fill('#e-time', '15-17'); a.p.fill('#e-note', 'regen'); a.k.press('Control+Enter'); check('Bearbeitet', until(lambda: any((x['date'], x['end'], x['from'], x['to'], x['note']) == ('2023-05-14', '', '15:00', '17:00', 'Regen') for x in rows('show', d))), rows('show', d))
        a.p.locator('.row[data-k=shows]', has_text='450').locator('.main').focus(); a.k.press('Delete'); check('Gelöscht', until(lambda: not any('450' in x['note'] for x in rows('show', d)))); a.p.click('#toast-u'); check('Zurück', until(lambda: any('450' in x['note'] for x in rows('show', d))))
        check('Serienmail nennt nur kommende', a.ev(f"shows(S.cards.find(c=>c.id==={d})).days.join()") == '2027-01-10,2027-01-17,2027-03-07', a.ev(f"shows(S.cards.find(c=>c.id==={d})).days.join()"))
        a.add('people', 'Herr Weber, Stadtwerke Gera, Strom, 0365 555 01'); check('Behörde erkannt', until(lambda: any(x['org'] == 'Stadtwerke Gera' and x['job'] == 'Strom' and x['role'] == '' for x in rows('person', d))), rows('person', d)); check('Ben sieht sie', b.sees('#l-people', 'Stadtwerke Gera'))
        a.p.locator('.row[data-k=people] .main').first.click(); a.p.fill('#e-org', 'müller gmbh'); a.k.press('Control+Enter'); check('Firma änderbar', until(lambda: rows('person', d)[0]['org'] == 'Müller GmbH'), rows('person', d))
        a.close(); a.k.press('a'); a.p.fill('#pq', 'müller'); check('In den Kontakten zu finden', a.sees('#pl', 'Müller GmbH'), a.t('#pl')); check('Alles abgeglichen', a.saved())

def ueberblick():
    "Überblick: abhaken, bezahlt, Kaution, Schildchen, Kategorien, Schnellzeile"
    import datetime; tag = lambda n: (datetime.date.today() + datetime.timedelta(n)).isoformat()
    d = api_.place('Blickplatz', 'Speyer'); f = api_.field; t = api_.add('task', p=d, text='Strom klären', date=tag(3), bis=1); e = api_.add('event', p=d, title='Begehung', date=tag(1), **{'from': '15:00'}); api_.add('task', p=d, text='Bauzaun anfragen')
    api_.val(d, f('Platzmiete'), '', '300 € netto, Vorstellung am 07.03.2027'); api_.val(d, f('Strom'), '', '63 A, 180 € Pauschale'); api_.val(d, f('Kaution'), '', '500 €'); api_.add('person', p=d, name='Weber', job='Strom', tel='0611 5')
    marks = lambda: [(m['k'], m['date'] != '', m['back'] != '') for m in rows('mark', d)]; m = lambda n: a.p.locator(f'#ov [data-pay="{n}"]')
    with page() as a, page('ben') as b:
        a.open(d, form=False); b.open(d, form=False); check('Öffnet mit dem Überblick', a.ev('look') and not a.p.is_visible('#l-tasks') and a.sees('#ov', 'Was ansteht'), a.t('#ov')); check('Nächste Vorstellung, zu tun, Kosten', 'Nächste Vorstellung' in a.t('.trio') and '2 offen' not in a.t('.trio') and 'Noch zu zahlen' in a.t('.trio'), a.t('.trio'))
        a.p.click(f'#ov [data-tick="tasks:{t}"]'); check('Aufgabe abgehakt', until(lambda: one('task', t)['done'])); check('Ben sieht es', until(lambda: b.p.locator(f'#ov [data-tick="tasks:{t}"]').count() == 0)); a.p.click('#toast-u'); check('Rückgängig', until(lambda: not one('task', t)['done']))
        a.p.click(f'#ov [data-tick="dates:{e}"]'); check('Termin abgehakt', until(lambda: one('event', e)['done'] == 1)); check('Auf dem Board nicht mehr der nächste Termin', a.ev(f"!$('board').querySelector('[data-card=\"{d}\"]').innerText.includes('15:00')")); a.p.click('#ov [data-dn]'); check('Erledigtes aufklappbar', a.sees('#ov .don', 'Begehung')); a.p.click(f'#ov .don [data-tick="dates:{e}"]'); check('Wieder offen', until(lambda: one('event', e)['done'] == 0))
        m('Strom').click(); check('Bezahlt', until(lambda: marks() == [('pay', True, False)]), marks()); check('Ben sieht bezahlt', b.sees('#ov .kv .pd', 'bezahlt')); m('Kaution').click(); a.p.wait_for_timeout(300); a.saved(); a.p.click('#ov [data-back="Kaution"]'); check('Kaution zurück', until(lambda: ('pay', True, True) in marks()), marks()); check('Tastatur bleibt auf dem Knopf', a.ev("document.activeElement.dataset.back==='Kaution'")); b.p.click('#ov [data-pay="Strom"]'); check('Ben nimmt den Haken zurück', until(lambda: len(marks()) == 1) and until(lambda: m('Strom').get_attribute('aria-pressed') == 'false'), marks())
        j = sql(f"select group_concat(text separator '|') from journal where place_id={d}"); check('Verlauf in Worten', all(x in j for x in ['Strom bezahlt', 'Strom wieder offen', 'Kaution: Kaution zurück', '„Begehung“ am', 'erledigt']), j)
        # Schildchen an Dateien
        a.p.set_input_files('#file', [{'name': 'plakatiergenehmigung unterzeichnet.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF-1.4 x'}, {'name': 'lageplan.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF-1.4 y'}]); a.p.wait_for_selector('#f-edit'); a.k.press('Control+Enter'); a.p.wait_for_timeout(400); a.k.press('Control+Enter'); check('Nach dem Benennen zurück im Überblick', until(lambda: a.ev('look&&!edit'))); check('Hochgeladen', until(lambda: len(rows('file', d)) == 2), rows('file', d))
        check('Stand und Kategorie von selbst', a.sees('.fl2', 'Plakatierung') and 'unterzeichnet' in a.t('.fl2') and 'Platz' in a.t('.fl2'), a.t('.fl2')); x = a.ev("['.fb','.cc2'].map(s=>[...new Set([...document.querySelectorAll('.fl2 li '+s)].map(e=>Math.round(e.getBoundingClientRect().left)))])"); check('Stand und Kategorie sitzen je in einer Spalte', len(x[0]) == 1 and len(x[1]) == 1 and x[0] < x[1], x)
        l = next(r for r in rows('file', d) if r['name'] == 'Lageplan')['id']; a.p.click(f'[data-ftag="{l}"]'); a.p.click('#cpop [data-t="ausgefüllt"]'); check('Stand gewählt', until(lambda: one('file', l)['tags'] == ['ausgefüllt']), one('file', l)); a.k.press('Escape'); check('Escape schließt nur die Auswahl', a.ev("$('cpop').hidden&&$('card').open"))
        w = {c['n']: c['id'] for c in api_.state()['cat']}; a.p.click(f'[data-cat="files:{l}"]'); a.p.click(f'#cpop [data-c="{w["Wasser"]}"]'); check('Kategorie von Hand', until(lambda: one('file', l)['cat'] == w['Wasser']), one('file', l)); check('Ben sieht sie', b.sees(f'[data-cat="files:{l}"]', 'Wasser')); a.p.click(f'[data-cat="files:{l}"]'); a.p.click('#cpop [data-c="0"]'); check('Ausdrücklich keine', until(lambda: one('file', l)['cat'] == 0)); a.p.click(f'[data-cat="files:{l}"]'); a.p.click(f'#cpop [data-c="{w["Platz"]}"]'); check('Wieder die erkannte', until(lambda: one('file', l)['cat'] is None))
        a.p.click(f'[data-flt="{w["Strom"]}"]'); check('Filter Strom', 'Strom klären' in a.t('#ov') and 'Bauzaun' not in a.t('#ov') and 'Lageplan' not in a.t('#ov') and 'Weber' in a.t('#ov'), a.t('#ov')); a.p.click('[data-flt="0"]')
        # Zeile antippen: nur dieser Teil, danach zurueck
        a.p.locator('#ov .kv li', has_text='Strom').locator('.k').click(); check('Öffnet nur das Feld', a.ev("solo==='fields'&&fe==='Strom'") and not a.p.is_visible('#s-people')); a.p.fill('#fe', '63 A, 200 € Pauschale'); a.k.press('Enter'); check('Danach wieder Überblick', until(lambda: a.ev('look')) and a.sees('#ov .kv', '200'), a.t('#ov .kv')); a.p.wait_for_timeout(350)
        a.p.locator('#ov .pp1 .nm').click(); a.k.press('Escape'); check('Escape führt zurück, nicht aus der Karte', until(lambda: a.ev("look&&$('card').open"))); a.p.wait_for_timeout(350)
        # Schnellzeile
        def q(s): a.p.fill('#q-in', s); h = a.t('#q-h'); a.p.press('#q-in', 'Enter'); return h
        a.p.focus('#card'); a.k.type('Rück'); check('Lostippen landet in der Schnellzeile', a.p.input_value('#q-in') == 'Rück'); h = q('rückruf bis 12.1.2027'); check('Aufgabe', h.startswith('Aufgabe') and until(lambda: any(r['date'] == '2027-01-12' for r in rows('task', d))), h); q('13.1.2027 15 uhr abnahme'); check('Termin', until(lambda: any(r['title'] == 'Abnahme' and r['from'] == '15:00' for r in rows('event', d))), rows('event', d))
        q('Vorstellung 21.3.2027 15 uhr'); check('Vorstellung', until(lambda: any(r['date'] == '2027-03-21' for r in rows('show', d)))); q('Herr Klein, Bauhof, Wasser, 0611 77'); check('Kontakt', until(lambda: len(rows('person', d)) == 2)); q('strom bezahlt'); check('Bezahlt per Zeile', until(lambda: len(marks()) == 2), marks()); q('notiz Schlüssel beim Pförtner'); check('Notiz', until(lambda: 'Pförtner' in one('place', d)['note'])); check('Bleibt im Überblick und in der Zeile', a.ev("look&&document.activeElement.id==='q-in'"))
        a.form(); check('Umschalten', a.p.is_visible('#l-tasks') and a.p.is_visible('#l-dates') and not a.p.is_visible('#ov')); a.p.locator('.row[data-k=dates] .chk').first.click(); check('Termin im Formular abhaken', until(lambda: any(r['done'] for r in rows('event', d)))); a.p.locator('.row[data-id=Strom] .main').focus(); a.k.press('Delete'); check('Feld geleert: nichts mehr bezahlt', until(lambda: len(marks()) == 1), marks()); a.p.click('#toast-u'); check('Rückgängig bringt beides zurück', until(lambda: len(marks()) == 2), marks()); a.close()
        # Kategorien in den Einstellungen
        a.k.press('e'); a.p.locator('#sn button', has_text='Kategorien').click(); a.p.click('[data-ka]'); a.k.type('Werbung'); a.k.press('Tab'); check('Neue Kategorie', until(lambda: any(c['n'] == 'Werbung' for c in api_.state()['cat'])), api_.state()['cat']); r = a.p.locator('[data-kid]').last; r.locator('[data-kw]').fill('bauzaun, banner'); a.k.press('Tab'); r.locator('[data-kp]').nth(6).click(); k = lambda: next(c for c in api_.state()['cat'] if c['n'] == 'Werbung'); check('Wörter und Farbe', until(lambda: k()['w'] == 'bauzaun, banner' and k()['c'] == '#b23a50'), k()); check('Gleich bei Ben an der Aufgabe', b.sees('#ov', 'Werbung'))
        a.p.locator('[data-kid]').last.locator('[data-kd]').click(); check('Gelöscht', until(lambda: not any(c['n'] == 'Werbung' for c in api_.state()['cat']))); a.p.click('#toast-u'); check('Zurück', until(lambda: any(c['n'] == 'Werbung' for c in api_.state()['cat'])))
        a.p.fill('#tg-new', 'eingereicht'); a.p.press('#tg-new', 'Enter'); a.p.locator('[data-ktc]', has_text='eingereicht').click(); check('Eigener Stand mit Farbe', until(lambda: any(x['t'] == 'eingereicht' and x['c'] == 'no2' for x in api_.state()['term'])), [x for x in api_.state()['term'] if x['t'] == 'eingereicht']); check('Alles abgeglichen', a.saved() and b.saved())

def ohne_server():
    "Server aus: App startet vom Gerät, alles wird später nachgereicht"
    col = lambda t: next(c['id'] for c in api_.state()['col'] if c['title'] == t); z = api_.add('place', col=col('Zugesagt'), city='Trier', place='Offlineplatz'); q = api_.place('Nebenplatz', 'Trier', api_.state()['col'][0]['id']); t = api_.add('task', p=z, text='Strom klären'); w = api_.add('person', p=z, name='Weber', tel='1'); api_.val(z, api_.field('Strom'), '', '63 A, 180 € Pauschale')
    fz = api_.upload(z, 'vertrag.pdf', b'%PDF-1.4 vertrag')[1]['row']['id']; fq = api_.upload(q, 'skizze.pdf', b'%PDF-1.4 skizze')[1]['row']['id']; url = lambda i: f'api.php?action=download_file&inline=1&id={i}'
    with page(sw=True) as a:
        check('Dateien zugesagter Plätze sind mitgenommen, andere nicht', until(lambda: a.ev("(async()=>(await (await caches.open('files')).keys()).map(r=>+r.url.split('id=')[1]))()").count(fz) == 1) and fq not in a.ev("(async()=>(await (await caches.open('files')).keys()).map(r=>+r.url.split('id=')[1]))()"))
        until(lambda: a.ev("(async()=>!!(await navigator.serviceWorker.ready).active&&kept)()")); check('Keine Zugangsdaten auf dem Gerät', 'syncConfig' not in a.ev("(async()=>JSON.stringify(await store('kv','readonly',s=>s.get('snap'))))()") and a.ev("(async()=>(await store('kv','readonly',s=>s.get('snap'))).me.csrf)()") == '')
        stop('php'); stop('ws'); a.p.reload(); a.p.wait_for_function('ready'); check('Startet ohne Server', a.sees('#board', 'Offlineplatz')); check('Hinweis mit Stand', a.sees('#net', 'Offline', 15) and 'Stand heute' in a.t('#net'), a.t('#net'))
        a.open(z, form=False); a.p.click(f'#ov [data-tick="tasks:{t}"]'); a.p.click('#ov [data-pay="Strom"]'); a.p.fill('#q-in', 'Bauzaun bis 12.1.2027'); a.p.press('#q-in', 'Enter'); a.p.set_input_files('#file', [{'name': 'unterwegs.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF-1.4 unterwegs'}]); a.p.wait_for_selector('#f-edit'); a.k.press('Control+Enter'); a.p.wait_for_timeout(400); check('Wartende Änderungen werden gezählt', until(lambda: '4 Änderungen warten' in a.t('#net')), a.t('#net')); a.close()
        a.k.press('n'); a.k.type('Konz'); a.k.press('Tab'); a.k.type('Moselufer'); a.k.press('Tab'); a.k.type('Frau Neu, 06501 1'); a.k.press('Control+Enter'); a.p.wait_for_timeout(600)
        with a.c.expect_page() as x: a.ev(f"window.open('{url(fz)}')")
        x.value.wait_for_timeout(300); r = a.ev(f"fetch('{url(fz)}').then(r=>r.text())"); check('Mitgenommene Datei öffnet offline', r == '%PDF-1.4 vertrag', r[:80]); check('Andere sagt, woran es liegt', 'nicht auf dem Gerät' in a.ev(f"fetch('{url(fq)}').then(r=>r.text())")); x.value.close()
        b = a.c.new_page(); a.p.close(); b.goto(BASE); b.wait_for_function('ready'); a.p = b; a.k = b.keyboard; b.on('pageerror', lambda e: errors.append(f'offline: {e} {(e.stack or "")[:300]}')); check('App geschlossen und offline neu geöffnet: alles noch da', a.sees('#board', 'Moselufer') and a.ev(f"(c=>c.tasks.length+'|'+c.tasks[0].done+'|'+c.marks.length+'|'+c.files.length)(S.cards.find(c=>c.id==={z}))") == '2|true|1|2', a.ev(f"(c=>c.tasks.length+'|'+c.tasks[0].done+'|'+c.marks.length+'|'+c.files.length)(S.cards.find(c=>c.id==={z}))"))
        php_start(); ws_start(); check('Server wieder da: Hinweis weg', until(lambda: not a.p.locator('#net').is_visible(), 30), a.t('#net')); check('Nachgereicht', until(lambda: one('task', t)['done'] and len(rows('task', z)) == 2 and len(rows('mark', z)) == 1), rows('task', z)); m = [p for p in api_.state()['place'] if p['place'] == 'Moselufer']; check('Neuer Platz genau einmal, mit Kontakt', len(m) == 1 and len(rows('person', m[0]['id'])) == 1, m); check('Datei genau einmal, mit Inhalt', until(lambda: len(rows('file', z)) == 2, 20) and api_.s.get(BASE + url(max(f['id'] for f in rows('file', z)))).content == b'%PDF-1.4 unterwegs', rows('file', z)); check('Alles abgeglichen', a.saved() and until(lambda: a.ev("(async()=>(await store('kv','readonly',s=>s.getAllKeys())).join())()") == 'snap'), a.ev("(async()=>(await store('kv','readonly',s=>s.getAllKeys())).join())()"))
        # beide aendern dasselbe, einer davon offline
        old = lambda: a.ev("(()=>{for(const v of TYPED.values())v.at-=720000;inflight?.ops.forEach(o=>{if(typeof o.w==='object')for(const k in o.w)o.w[k]-=720000;else o.w-=720000});keepNow()})()"); c2 = Client('ben'); g = api_.add('person', p=z, name='Gelöscht', tel='5'); k = api_.add('person', p=z, name='Behalten', tel='6'); y = api_.place('Wegplatz', 'Trier'); until(lambda: a.ev(f"S.cards.some(c=>c.id==={y})&&S.cards.find(c=>c.id==={z}).people.length===3"))
        a.c.set_offline(True); c = f"S.cards.find(c=>c.id==={z})"; a.ev(f"(()=>{{const c={c};c.people[0].tel='222';c.f.Strom='32 A';c.people[1].tel='55';c.people.splice(2,1);S.cards.find(c=>c.id==={y}).tasks.push(T('Noch schnell'));draw()}})()"); a.p.wait_for_timeout(300); old(); a.p.wait_for_timeout(300)
        f = api_.field('Strom'); c2.set('person', w, tel=['1', '111']); c2.val(z, f, '63 A, 180 € Pauschale', '125 A'); c2.rm('person', g); c2.set('person', k, tel=['6', '66']); c2.rm('place', y)
        n = a.c.new_page(); a.p.close(); a.p = n; a.k = n.keyboard; n.goto(BASE); n.wait_for_function('ready'); a.c.set_offline(False); n.wait_for_function('ready&&ws', timeout=30000); check('Abgeglichen', a.saved()); cl = {(x['t'], x['i'], x['f']): x for x in api_.state()['clash']}; check('Telefon: beide Fassungen mit Namen und Zeit der Eingabe', ('person', w, 'tel') in cl and (cl[('person', w, 'tel')]['a']['v'], cl[('person', w, 'tel')]['a']['who'], cl[('person', w, 'tel')]['b']['v'], cl[('person', w, 'tel')]['b']['who']) == ('111', 'Ben', '222', 'Anna') and 600000 < cl[('person', w, 'tel')]['a']['at'] - cl[('person', w, 'tel')]['b']['at'] < 800000, cl)
        check('Kostenfeld ebenso', ('place', z, f'v{f}') in cl, cl); check('Gelöscht, aber offline geändert: ist wieder da und fragt', ('person', g, 'del') in cl and one('person', g)['tel'] == '55', cl); check('Offline gelöscht, aber geändert: bleibt und fragt', ('person', k, 'del') in cl and one('person', k)['tel'] == '66', cl); check('Gelöschter Platz mit neuer Aufgabe kommt zurück', ('place', y, 'del') in cl and [r['text'] for r in rows('task', y)] == ['Noch schnell'], cl)
        check('Knopf oben zählt', until(lambda: a.ev("$('b-cx').textContent") == '5 zu klären'), a.ev("$('b-cx').textContent")); a.open(z, form=False); check('Auf der Karte in Worten', all(s in a.t('#cx') for s in ['Telefon bei Kontakt „Weber“', '111', '222', 'Ben, heute', 'Anna, heute', '32 A', '125 A', 'gelöscht von Ben', 'gelöscht von Anna']), a.t('#cx')); a.p.screenshot(path=f'{DIR}/../clash.png')
        a.p.locator('#cx button', has_text='222').click(); check('Meine Fassung gewählt', until(lambda: one('person', w)['tel'] == '222')); a.p.locator('.cx', has_text='„Gelöscht“').locator('button', has_text='Löschen').click(); check('Doch löschen', until(lambda: not one('person', g))); a.p.locator('.cx', has_text='„Behalten“').locator('button', has_text='Behalten').first.click(); check('Behalten', until(lambda: len([x for x in api_.state()['clash'] if x['p'] == z]) == 1) and one('person', k) is not None); a.p.locator('#cx button', has_text='125 A').click(); check('Alles geklärt', until(lambda: not rows('clash', z)) and until(lambda: a.t('#cx') == '')); a.close()
        # Einzelner Platz, neue Fassung der App, Zugang gesperrt
        a.open(q, form=False); a.p.click('#ov [data-pin]'); check('„Offline behalten“ holt die Dateien', until(lambda: a.ev(f"(async()=>!!await (await caches.open('files')).match(fileUrl({fq})))()"))); a.close(); a.k.press('e'); a.p.locator('#sn button', has_text='Offline').click(); check('Einstellungen zeigen, was da ist', a.sees('#off-st', 'Dateien auf dem Gerät'), a.t('#sp')); a.p.click('[data-v=board]')
        a.ev("window.alt=1"); open(f'{DIR}/web/js/text.js', 'a').write('\n// neu\n'); a.ev("void reg.update()"); a.p.wait_for_function('window.alt===undefined', timeout=15000); check('Neue Fassung der App kommt von selbst', True); a.p.wait_for_function('ready')
    with page('ben', sw=True) as b:
        until(lambda: b.ev("(async()=>!!(await navigator.serviceWorker.ready).active&&kept)()")); sql("update users set blocked=1 where username='ben'"); b.p.reload(); check('Gesperrt: Kopie ist weg', until(lambda: b.p.locator('#login[open]').count() and b.ev("(async()=>(await store('kv','readonly',s=>s.getAllKeys())).length)()") == 0 and b.ev('S.cards.length') == 0, 20)); sql("update users set blocked=0 where username='ben'")
    with page('ben', sw=True) as b:
        until(lambda: b.ev("(async()=>!!(await navigator.serviceWorker.ready).active&&kept)()")); b.p.click('#b-me'); b.p.click('[data-act=logout]'); b.p.wait_for_selector('#login[open]'); check('Abmelden leert das Gerät', b.ev("(async()=>(await store('kv','readonly',s=>s.getAllKeys())).length)()") == 0)

def serienmail():
    "Serienmail"
    d = api_.place('Mailplatz', 'Dillenburg'); api_.add('person', p=d, anrede='Frau', name='Dr. Eva von der Heide', mail='eva@example.org'); e = api_.place('Ohne Mail', 'Dillenburg'); api_.val(d, api_.field('Platzmiete'), '', '300 € netto, Vorstellung am 10.01.2027 und 17.01.2027')
    with page() as a:
        sent = []; a.p.route('**/api.php?action=send_mail', lambda r: (sent.append(r.request.post_data_json), r.fulfill(json={'success': True})))
        a.p.click('#b-mail'); a.p.locator(f'[data-card="{d}"]').click(); a.p.locator(f'[data-card="{e}"]').click(); check('Auswahl statt Öffnen', '2 Plätze' in a.t('#sel-n') and not a.ev("$('card').open"), a.t('#sel-n')); a.p.click('#sel-go')
        check('Vorschau', a.sees('#ml', 'eva@example.org')); h = a.ev(f"mailHtml(S.cards.find(c=>c.id==={d}),target(MM[0]))"); check('Anrede und Termine', 'Sehr geehrte Frau von der Heide,' in h and '10.01.2027, 17.01.2027' in h and 'ausschließlich sonntags' in h, h); check('Nur eine Mail möglich', a.t('#mm-go') == '1 Mail senden', a.t('#mm-go'))
        a.p.click('#mm-go'); check('Gesendet', a.sees('#mm-hint', 'Alles gesendet')); check('An die richtige Adresse', len(sent) == 1 and sent[0]['to'] == 'eva@example.org' and sent[0]['place'] == d, sent); check('Aufgabe als erledigt vermerkt', until(lambda: any(t['text'] == 'Anfrage-Mail versendet' and t['done'] for t in rows('task', d))), rows('task', d))
        check('Feiertage', a.ev("[holiday('2027-05-17','HE'),holiday('2027-11-17','SN'),holiday('2027-08-15','BY'),holiday('2027-08-14','BY')].join('|')") == 'Pfingstmontag|Buß- und Bettag|Mariä Himmelfahrt|')

def handy():
    "Handy: nichts ragt über den Rand"
    d = api_.place('Ein ziemlich langer Platzname am Industriegebiet Nord', 'Villingen-Schwenningen'); api_.add('person', p=d, name='Lang', mail='eine.sehr.lange.adresse@stadtverwaltung-villingen.de', tel='07721 1, 0171 2', job='Strom, Wasser'); api_.add('task', p=d, text='Genehmigung für die Plakatierung beim Ordnungsamt einreichen', date='2027-01-05', bis=1); api_.val(d, api_.field('Strom'), '', '63 A am Verteiler neben der Feuerwehrzufahrt, 180 € Pauschale, 200 € Kaution')
    with page(w=360, h=740, is_mobile=True, has_touch=True) as a:
        wide = lambda: a.ev("[document.documentElement,...document.querySelectorAll('dialog[open]')].map(d=>d.scrollWidth-d.clientWidth)")
        for v in ['cal', 'people', 'settings', 'board']: a.p.tap(f'[data-v={v}]'); a.p.wait_for_timeout(150); check(f'Ansicht {v}', max(wide()) <= 1, wide())
        for s in a.p.locator('#sn button').all(): pass
        a.p.tap('[data-v=settings]')
        for i in range(a.p.locator('#sn button').count()): a.p.locator('#sn button').nth(i).tap(); a.p.wait_for_timeout(200); w = wide(); check('Einstellung ' + a.ev('sec'), max(w) <= 1, w)
        a.p.tap('[data-v=board]'); a.ev(f'openCard({d})'); a.p.wait_for_timeout(300); check('Karte', max(wide()) <= 1, wide()); a.p.tap('#mode [data-m="1"]'); a.p.wait_for_timeout(400); check('Überblick', max(wide()) <= 1, wide()); a.p.screenshot(path=f'{DIR}/handy.png')

def erster_start():
    "Allererster Start ohne Benutzer (läuft zuletzt)"
    sql('DELETE FROM users')
    with page(login=False) as a:
        a.p.wait_for_selector('#login[open]'); check('Begrüßung', a.sees('#li-h', 'Willkommen')); a.p.fill('#li-first', 'Lena'); a.p.fill('#li-last', 'Chefin'); a.p.fill('#li-user', 'chef'); a.p.fill('#li-pass', 'langgenug1'); a.p.click('#li-go'); check('Drin', until(lambda: a.ev('ready')), a.t('#li-err')); check('Als Admin mit vollem Namen', a.ev("me&&me.role+me.fullName") == 'adminLena Chefin')

def skriptfehler():
    "Keine JavaScript-Fehler in allen Durchläufen"
    check('Keine Fehler', not errors, errors[:5]); php = [l for l in (open(f'{DIR}/php-error.log').read().splitlines() if os.path.exists(f'{DIR}/php-error.log') else [])]; check('Keine PHP-Fehler', not php, php[:5])

worker_start()
run([anmelden, anlegen, bearbeiten, verschieben, zu_zweit, funkloch, dateien, einstellungen, benutzer, vorstellungen, ueberblick, ohne_server, serienmail, handy, erster_start, skriptfehler])
