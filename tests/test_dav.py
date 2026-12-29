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
    cfg(); g = globals(); g['card'], g['sec'] = c.card('Messe'); g['a'] = c.create('appointment', section_id=sec, title='Begehung', start_at='2027-07-05 14:00', notes='Zeile1\nZeile2; ä' * 9)
    g['k'] = c.create('contact', section_id=sec, nachname='Muster', anrede='Frau'); c.post('replace_list', dict(entity='contact_phone', parent_id=k, values=['0611 1']))
    check('Termin da, ohne Ende = 60 Minuten', until(lambda: 'DTEND:20270705T150000' in ics(a)), ics(a)); check('Kontakt da', until(lambda: 'TEL;TYPE=WORK:0611 1' in vcf(k)), vcf(k))
    check('Unbekanntes vom Server entfernt', until(lambda: 'fremd.ics' not in dav_files()))
    raw = subprocess.run(['php', '-r', f'require "{ROOT}/api/dav_client.php"; echo build_calendar([["uid"=>"u","start"=>"2027-01-01 10:00","summary"=>str_repeat("äö; ",60)]]);'], capture_output=True).stdout
    check('lange Zeilen sauber umgebrochen', all(len(l) <= 75 and l.decode() is not None for l in raw.split(b'\r\n')) and len(raw) > 300)
    for n, z in enumerate(('15:00', '16:00', '17:00')): c.patch('appointments', a, 'start_at', f'2027-07-05 {14 + n}:00', f'2027-07-05 {z}'); time.sleep(1)
    check('dreimal bearbeitet: aktuelle Zeit auf dem Server', until(lambda: 'DTSTART:20270705T170000' in ics(a)), ics(a)); check('Zeitstempel in der App', sql(f'select caldav_synced_at is not null from appointments where id={a}') == '1')
    c.patch('contacts', k, 'nachname', 'Muster', 'Neu'); check('Kontakt geaendert', until(lambda: 'Neu' in vcf(k)))

def ende_vor_beginn():
    "Kaputtes Ende erzeugt trotzdem einen gueltigen Termin"
    b = c.create('appointment', section_id=sec, title='X', start_at='2027-07-05 14:00', end_at='2027-07-05 13:00'); check('Ende nach Beginn', until(lambda: 'DTEND:20270705T150000' in ics(b)), ics(b))

def spalten():
    "Neue Spalten sind automatisch dabei, abgewaehlte nicht"
    n = c.create('column', title='Neu'); c.patch('cards', card, 'column_id', 1, n); time.sleep(4); check('Karte in neuer Spalte bleibt', ics(a) != '')
    cfg(excludedColumns=[n]); check('abgewaehlte Spalte wird entfernt', until(lambda: ics(a) == '')); cfg(); check('wieder angewaehlt kommt zurueck', until(lambda: ics(a) != ''))

def selbstheilung():
    "Am Server geloescht oder am Handy veraendert"
    H.delete(DAV + f'cal/termin-{a}@eventorg.ics', auth=AUTH); u = DAV + f'card/kontakt-{k}@eventorg.vcf'; H.put(u, auth=AUTH, headers={'Content-Type': 'text/vcard'}, data=vcf(k).replace('Neu', 'Handy').encode())
    c.post('sync_request', {'type': 'caldav'}); c.post('sync_request', {'type': 'carddav'}); check('geloeschter Termin ist wieder da', until(lambda: ics(a) != '')); check('Stand der App gewinnt', until(lambda: 'Neu' in vcf(k) and 'Handy' not in vcf(k)), vcf(k))
    check('Auftrag erledigt', until(lambda: not c.get('sync_status')[1]['caldav']['pending'])); st = c.get('sync_status')[1]['caldav']; check('Status sauber', st['alive'] and not st['error'] and st['objects'] == len(dav_files()), st)

def umbenennen_loeschen():
    "Stadt umbenennen aktualisiert, Karte loeschen raeumt auf"
    c.post('rename_city', dict(old='Mainz', new='Trier')); check('neuer Stadtname, gleiche Datei', until(lambda: 'Trier - Messe' in ics(a)))
    c.post('replace_list', dict(entity='contact_phone', parent_id=k, values=[])); check('Kontakt ohne Nummer/Mail verschwindet', until(lambda: vcf(k) == ''))
    c.post('delete', dict(table='cards', id=card)); check('ganze Karte geloescht: in Sekunden vom Server weg', until(lambda: ics(a) == ''))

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
    cd, s = c.card('K'); [c.create('appointment', section_id=s, title=f'H{i}', start_at='2027-07-05 14:00') for i in range(5)]
    cfg('http://127.0.0.1:5998/'); check('Fehler wird gemeldet', until(lambda: 'Dateiliste' in (c.get('sync_status')[1]['caldav']['error'] or ''))); time.sleep(5)
    check('ohne lesbare Liste wird nichts geloescht oder angefasst', Broken.n.get('DELETE', 0) == 0 and Broken.n.get('PUT', 0) <= 5, Broken.n)
    Broken.mode = 'hang'; c.post('sync_request', {'type': 'caldav'}); time.sleep(2); t = time.time(); r = c.patch('cards', cd, 'description', None, 'x'); d = time.time() - t
    check(f'Speichern waehrend der Server haengt: {d:.2f} s', r[0] == 200 and d < 2); cfg(); c.post('sync_request', {'type': 'caldav'}); check('danach laeuft alles weiter', until(lambda: len([f for f in dav_files().values() if ': H' in f]) == 5, 60))
    cfg(interval='manual'); n = len(dav_files()); c.create('appointment', section_id=s, title='aus', start_at='2027-07-05 14:00'); time.sleep(5); check('Aus = aus', len(dav_files()) == n)
    check('Dienst lebt noch', procs['sync'].poll() is None, log('sync')[-500:])

run([spiegel, ende_vor_beginn, spalten, selbstheilung, umbenennen_loeschen, kaputt])
