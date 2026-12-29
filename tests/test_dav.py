"""Sync-Dienst gegen einen echten DAV-Server (Radicale) und einen kaputten. Aufruf: python3 tests/test_dav.py"""
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from stack import *
up(); c = Client(); worker_start()
AUTH = ('u', 'x'); H = requests.Session(); H.trust_env = False
def cfg(cal=DAV + 'cal/', interval='instant', **x):
    k = {'caldav': dict(url=cal, username='u', password='x', interval=interval, **x), 'carddav': dict(url=DAV + 'card/', username='u', password='x', interval='instant')}
    assert c.post('patch_settings', {'field': 'syncConfig', 'value': k})[0] == 200
ics = lambda i: dav_files().get(f'termin-{i}@eventorg.ics', '')
vcf = lambda i: dav_files('card').get(f'kontakt-{i}@eventorg.vcf', '')

def spiegel():
    "Anlegen, aendern, loeschen kommen innerhalb weniger Sekunden an"
    H.put(DAV + 'cal/fremd.ics', auth=AUTH, headers={'Content-Type': 'text/calendar'}, data='BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\nBEGIN:VEVENT\r\nUID:fremd\r\nDTSTAMP:20270101T000000Z\r\nDTSTART:20270101T000000Z\r\nSUMMARY:f\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n')
    cfg(); g = globals(); g['card'] = c.place('Messe'); g['a'] = c.add('event', p=card, title='Begehung', date='2027-07-05', **{'from': '14:00'})
    g['k'] = c.add('person', p=card, name='Eva von der Heide', anrede='Frau', role='Leitung', job='Strom', tel='0611 1, 0171 2')
    check('Termin da, ohne Ende = 60 Minuten', until(lambda: 'DTEND:20270705T150000' in ics(a)), ics(a)); check('Kontakt mit beiden Nummern', until(lambda: 'TEL;TYPE=WORK:0611 1' in vcf(k) and 'TEL;TYPE=WORK:0171 2' in vcf(k)), vcf(k)); check('Name richtig geteilt, Zustaendigkeit dabei', 'N:von der Heide;Eva' in vcf(k) and 'Leitung\\, Strom' in vcf(k), vcf(k))
    check('Unbekanntes vom Server entfernt', until(lambda: 'fremd.ics' not in dav_files()))
    raw = subprocess.run(['php', '-r', f'require "{ROOT}/api/dav_client.php"; echo build_calendar([["uid"=>"u","start"=>"2027-01-01 10:00","summary"=>str_repeat("äö; ",60)]]);'], capture_output=True).stdout
    check('lange Zeilen sauber umgebrochen', all(len(l) <= 75 and l.decode() is not None for l in raw.split(b'\r\n')) and len(raw) > 300)
    for n in range(3): c.set('event', a, **{'from': [f'{14 + n}:00', f'{15 + n}:00']}); time.sleep(1)
    check('dreimal bearbeitet: aktuelle Zeit auf dem Server', until(lambda: 'DTSTART:20270705T170000' in ics(a)), ics(a))
    c.set('person', k, name=['Eva von der Heide', 'Neu']); check('Kontakt geaendert', until(lambda: 'FN:Frau Neu' in vcf(k)), vcf(k))

def arten():
    "Ganztaegig, mehrtaegig, Fristen, Vorstellungen und Plakate"
    e = c.add('event', p=card, title='Aufbau', date='2027-07-20', end='2027-07-22'); check('mehrere Tage, Ende einschliesslich', until(lambda: 'DTEND;VALUE=DATE:20270723' in ics(e)), ics(e))
    x = c.add('event', p=card, title='X', date='2027-07-05', **{'from': '14:00', 'to': '13:00'}); check('Ende vor Beginn wird gueltig', until(lambda: 'DTEND:20270705T150000' in ics(x)), ics(x))
    t = c.add('task', p=card, text='Antrag', date='2027-07-01', bis=True); fr = lambda: dav_files().get(f'frist-{t}@eventorg.ics', ''); check('Frist im Kalender', until(lambda: 'SUMMARY:Frist: Antrag' in fr()), fr()); c.set('task', t, done=[0, 1]); check('erledigt: Frist verschwindet', until(lambda: fr() == ''))
    plan = {'events': [{'date': '2027-07-10', 'title': 'Vorstellung', 'kind': 'show'}, {'date': '2027-07-17', 'title': 'Plakate einsammeln', 'kind': 'plak'}], 'spans': [{'from': '2027-07-01', 'to': '2027-07-17', 'title': 'Plakate hängen', 'kind': 'plak'}], 'last': '2027-07-17'}
    c.set('place', card, plan=[None, plan]); ps = lambda: [v for f, v in dav_files().items() if f.startswith('plan-')]; check('Vorstellung, Einsammeln und Zeitraum', until(lambda: len(ps()) == 3) and any('Plakate hängen' in v and 'DTEND;VALUE=DATE:20270718' in v for v in ps()), ps())
    c.set('place', card, plan=[None, {'events': [], 'spans': [], 'last': ''}]); check('Plan geleert: alles wieder weg', until(lambda: not ps()))
    v = c.add('show', p=card, date='2027-08-01', note='Abendshow', **{'from': '18:00'}); f = c.add('show', p=card, date='2024-05-01', end='2024-05-31'); f2 = c.add('show', p=card, date='2023-01-01', end='2023-12-31'); vs = lambda i: dav_files().get(f'vorstellung-{i}@eventorg.ics', ''); check('eingetragene Vorstellung', until(lambda: 'Vorstellung (Abendshow)' in vs(v) and 'DTSTART:20270801T180000' in vs(v)), vs(v)); time.sleep(3); check('ungefaehre Angaben nicht im Kalender', vs(f) == '' == vs(f2))
    o = c.add('person', p=card, org='Müller; GmbH', tel='5'); check('Firma auf dem Handy, Platz als Abteilung', until(lambda: 'ORG:Müller\\; GmbH;Mainz - Messe' in vcf(o) and 'FN:Müller' in vcf(o)), vcf(o))
    s = c.add('place', kind='city', city='Mainz', place=''); z = c.add('person', p=s, name='Amt', tel='1'); check('Kontakt der ganzen Stadt', until(lambda: 'ORG:Mainz' in vcf(z)), vcf(z))

def spalten():
    "Neue Spalten sind automatisch dabei, abgewaehlte nicht"
    n = c.add('col', title='Neu'); c.set('place', card, col=[1, n]); time.sleep(4); check('Platz in neuer Spalte bleibt', ics(a) != '')
    c.set('col', n, cal=[1, 0]); check('Spalte ohne Kalender', until(lambda: ics(a) == '') and vcf(k) != ''); c.set('col', n, con=[1, 0]); check('Spalte ohne Kontakte', until(lambda: vcf(k) == '')); c.set('col', n, cal=[0, 1], con=[0, 1]); check('wieder angewaehlt kommt zurueck', until(lambda: ics(a) != '' and vcf(k) != ''))

def selbstheilung():
    "Am Server geloescht oder am Handy veraendert"
    H.delete(DAV + f'cal/termin-{a}@eventorg.ics', auth=AUTH); u = DAV + f'card/kontakt-{k}@eventorg.vcf'; H.put(u, auth=AUTH, headers={'Content-Type': 'text/vcard'}, data=vcf(k).replace('Neu', 'Handy').encode())
    c.post('sync_request', {'type': 'caldav'}); c.post('sync_request', {'type': 'carddav'}); check('geloeschter Termin ist wieder da', until(lambda: ics(a) != '')); check('Stand der App gewinnt', until(lambda: 'Neu' in vcf(k) and 'Handy' not in vcf(k)), vcf(k))
    check('Auftrag erledigt', until(lambda: not c.get('sync_status')[1]['caldav']['pending'])); st = c.get('sync_status')[1]['caldav']; check('Status sauber', st['alive'] and not st['error'] and st['objects'] == len(dav_files()), st)

def umbenennen_loeschen():
    "Stadt umbenennen aktualisiert, Platz loeschen raeumt auf, Zurueckholen stellt wieder her"
    c.set('place', card, city=['Mainz', 'Trier']); check('neuer Stadtname, gleiche Datei', until(lambda: 'Trier - Messe' in ics(a)))
    c.set('person', k, tel=['0611 1, 0171 2', '']); check('Kontakt ohne Nummer/Mail verschwindet', until(lambda: vcf(k) == ''))
    c.rm('place', card); check('ganzer Platz geloescht: in Sekunden vom Server weg', until(lambda: ics(a) == '')); c.back('place', card); check('zurueckgeholt', until(lambda: ics(a) != ''))

class Broken(BaseHTTPRequestHandler):
    mode = '500'; n = {}
    def log_message(self, *a): pass
    def handle_any(self):
        self.rfile.read(int(self.headers.get('content-length', 0))); Broken.n[self.command] = Broken.n.get(self.command, 0) + 1
        if Broken.mode == 'hang': time.sleep(40)
        self.send_response(500 if self.command == 'PROPFIND' else 201); self.send_header('Content-Length', '0'); self.end_headers()
    do_PUT = do_DELETE = do_PROPFIND = handle_any
def kaputt():
    "Kaputter oder haengender DAV-Server stoert niemanden"
    sv = ThreadingHTTPServer(('127.0.0.1', 5998), Broken); sv.daemon_threads = True; threading.Thread(target=sv.serve_forever, daemon=True).start()
    cd = c.place('K'); [c.add('event', p=cd, title=f'H{i}', date='2027-07-05') for i in range(5)]
    cfg('http://127.0.0.1:5998/'); check('Fehler wird gemeldet', until(lambda: 'Dateiliste' in (c.get('sync_status')[1]['caldav']['error'] or ''))); time.sleep(5)
    check('ohne lesbare Liste wird nichts geloescht oder angefasst', Broken.n.get('DELETE', 0) == 0 and Broken.n.get('PUT', 0) <= 40, Broken.n)
    Broken.mode = 'hang'; c.post('sync_request', {'type': 'caldav'}); time.sleep(2); t = time.time(); r = c.set('place', cd, note=['', 'x']); d = time.time() - t
    check(f'Speichern waehrend der Server haengt: {d:.2f} s', r.get('ok') and d < 2); cfg(); c.post('sync_request', {'type': 'caldav'}); check('danach laeuft alles weiter', until(lambda: len([f for f in dav_files().values() if ': H' in f]) == 5, 60))
    cfg(interval='manual'); n = len(dav_files()); c.add('event', p=cd, title='aus', date='2027-07-05'); time.sleep(5); check('Aus = aus', len(dav_files()) == n)
    check('Dienst lebt noch', procs['sync'].poll() is None, log('sync')[-500:])

run([spiegel, arten, spalten, selbstheilung, umbenennen_loeschen, kaputt])
