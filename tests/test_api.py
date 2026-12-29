"""Server: Speichern, Konflikte, Loeschen und Zurueckholen, Dateien, Anmeldung. Aufruf: python3 tests/test_api.py [testname ...]"""
from concurrent.futures import ThreadPoolExecutor
from stack import *
up(); c = Client()
one = lambda t, i: next((x for x in c.state()[t] if x['id'] == i), None)

import uuid
def werte():
    "Einheitliche Werte und Vergleich"
    p = c.place('W'); t = c.add('task', p=p, text='x', done=True)
    check('Haken entfernen', c.set('task', t, done=[1, False]).get('ok') and one('task', t)['done'] == 0)
    e = c.add('event', p=p, title='T', date='2027-01-05', **{'from': '14:00'})
    r = [c.set('event', e, **{'from': [a, b]}) for a, b in (('14:00', '15:00'), ('15:00', '16:00'))]; check('zweimal hintereinander verschieben', all('conflict' not in x for x in r), r)
    r = c.set('event', e, **{'from': ['14:00', '18:00'], 'title': ['T', 'Neu']}); check('veralteter Wert wird abgelehnt, der Rest gespeichert', r['conflict'] == {'from': '16:00'} and one('event', e)['title'] == 'Neu' and one('event', e)['from'] == '16:00', r)
    check('wiederholte Aenderung ist kein Konflikt', 'conflict' not in c.set('event', e, **{'from': ['15:00', '16:00']}))
    f = c.field('Strom'); check('Feldwert', c.val(p, f, '', '63 A').get('v') == '63 A' and c.val(p, f, '', '32 A')['conflict'] == {'v': '63 A'})
    n = c.add('person', p=p, name='L'); r = c.set('person', n, name=['L', 'x' * 300]); check('zu lange Eingabe: klare Meldung', 'zu lang' in r.get('error', ''), r)
    r = c.set('event', e, date=['2027-01-05', '2027-02-30']); check('unmoegliches Datum abgelehnt', 'Datum' in r.get('error', ''), r)
    a = one('place', p)['at']; r = c.set('place', p, at=[a, a + 10 ** 9]); check('Sortier-Uhr kommt vom Server', a < r['c']['at'] < a + 10 ** 6, (a, r)); b = r['c']['at']; check('Rueckgaengig darf sie zurueckdrehen', c.set('place', p, at=[b, a])['c']['at'] == a)

def paket():
    "Pakete: vorlaeufige IDs, wiederholbar, ganz oder gar nicht"
    ops = [dict(o='add', t='place', id=-1, d=dict(col=1, city='Ulm', place='P')), dict(o='add', t='person', id=-2, d=dict(p=-1, name='N', main=True)), dict(o='add', t='field', id=-3, d=dict(name='Extra', type='text')), dict(o='val', p=-1, f=-3, old='', new='ja')]
    r = list(ThreadPoolExecutor(6).map(lambda _: c.ops(*ops, bid='doppelt:1'), range(6)))
    check('6x dasselbe Paket = 1 Platz mit Kontakt', len({x['map']['-1'] for x in r}) == 1 and sql("select count(*) from places where city='Ulm'") == '1' and sql(f"select name,main from people where place_id={r[0]['map']['-1']}") == 'N\t1', r[0])
    check('neues Feld und Wert im selben Paket', sql(f"select value from place_values where place_id={r[0]['map']['-1']}") == 'ja')
    a = c.state()['rev']; c.ops(dict(o='add', t='task', id=-1, d=dict(p=999999, text='x'))); check('unbekannter Platz: nichts gespeichert, rev bleibt', c.state()['rev'] == a)
    q = c.place('Viele'); vorher = c.state()['rev']; list(ThreadPoolExecutor(8).map(lambda i: c.add('task', p=q, text=f'T{i}'), range(40))); s = c.state(); check('40 gleichzeitige Pakete', len([t for t in s['task'] if t['p'] == q]) == 40 and s['rev'] == vorher + 40, s['rev'] - vorher)

def fassungen():
    "Zwei Fassungen und verspaetete Aenderungen"
    b = Client('ben'); p = c.place('F'); x = c.add('person', p=p, name='Weber', tel='1'); late = lambda who, *o: who.post('ops', {'bid': uuid.uuid4().hex, 'now': 10_000_000, 'ops': [dict(q, w=10_000_000 - 600_000) for q in o]})[1]; cl = lambda: [y for y in c.state()['clash'] if y['p'] == p]
    c.set('person', x, tel=['1', '2']); r = late(b, dict(o='set', t='person', id=x, c=dict(tel=['1', '3'], mail=['', 'w@x.de']))); check('Erste Fassung bleibt, unstrittiges Feld kommt an', one('person', x)['tel'] == '2' and one('person', x)['mail'] == 'w@x.de' and len(r['clash']) == 1, r)
    k = cl()[0]; check('Wer und wann', (k['a']['v'], k['a']['who'], k['b']['v'], k['b']['who']) == ('2', 'Anna', '3', 'Ben') and 590_000 < k['a']['at'] - k['b']['at'] < 620_000, k); late(b, dict(o='set', t='person', id=x, c=dict(tel=['1', '3']))); check('Dieselbe Fassung nicht doppelt', len(cl()) == 1); check('Nur der Server legt sie an', 'error' in c.ops(dict(o='add', t='clash', id=-1, d=dict(p=p)))['res'][0]); c.rm('clash', k['id']); check('Geklaert', cl() == [])
    c.rm('person', x); check('Sofort: geloescht bleibt geloescht', b.set('person', x, tel=['2', '9']).get('gone')); late(b, dict(o='set', t='person', id=x, c=dict(tel=['2', '9']))); check('Verspaetet: kommt zurueck und fragt', one('person', x)['tel'] == '9' and [(y['f'], y['a']['v'], y['a']['who']) for y in cl()] == [('del', 'del', 'Anna')], cl()); c.rm('clash', cl()[0]['id'])
    v = c.state()['rev']; c.set('person', x, role=['', 'Chef']); r = late(b, dict(o='del', t='person', id=x, rev=v)); check('Verspaetet loeschen, was inzwischen geaendert wurde: fragt', r['res'][0] == {'kept': 1} and one('person', x), r); r = late(b, dict(o='del', t='person', id=x, rev=c.state()['rev'])); check('Ohne Aenderung wird geloescht', r['res'][0].get('ok') and not one('person', x))
    c.rm('place', p); late(b, dict(o='set', t='place', id=p, c=dict(at=[1, 2]))); check('Nur angesehen holt nichts zurueck', not one('place', p)); late(b, dict(o='add', t='task', id=-1, d=dict(p=p, text='Spaet'))); check('Platz kommt mit der Aufgabe zurueck', one('place', p) and len(cl()) == 2 or [y['f'] for y in cl()], cl())
    f = c.s.post(BASE + 'api.php?action=upload_file', data=dict(p=p, key='k1'), files={'file': ('a.pdf', b'1')}, headers={'X-CSRF-Token': c.csrf}).json(); g = c.s.post(BASE + 'api.php?action=upload_file', data=dict(p=p, key='k1'), files={'file': ('a.pdf', b'1')}, headers={'X-CSRF-Token': c.csrf}).json(); check('Upload wiederholt: einmal', f == g and len([z for z in c.state()['file'] if z['p'] == p]) == 1, g)
    j = c.s.get(BASE + 'me.php').json(); a = requests.Session(); a.trust_env = False; me = lambda u: a.get(BASE + 'me.php?u=' + u).json()['gone']; check('Ausweis fuer die Offline-Kopie nicht erratbar', me(j['tag']) is False and me('99.' + 'a' * 24) is False)

def loeschen():
    "Loeschen und Zurueckholen"
    n = c.add('col', title='Weg'); check('leere Spalte loeschen', c.rm('col', n).get('ok')); p = c.place('L'); check('Spalte mit Plaetzen bleibt', 'liegen noch' in c.rm('col', 1).get('error', ''))
    t = c.add('task', p=p, text='mit'); f = c.upload(p, name='scan.pdf', tags='["unterzeichnet"]')[1]['row']; path = f"{DIR}/web/uploads/" + sql(f"select stored_filename from docs where id={f['id']}")
    c.rm('place', p); check('Platz weg, mit allem darin', not one('place', p) and not one('task', t) and not one('file', f['id'])); check('auf Geloeschtes speichern: Bescheid', c.set('task', t, text=['mit', 'x']).get('ok') and c.set('place', p, note=['', 'x']).get('gone'))
    c.back('place', p); check('alles wieder da', one('place', p) and one('task', t) and one('file', f['id']) and os.path.exists(path)); check('doppelt loeschen ist kein Fehler', c.rm('task', t).get('ok') and c.rm('task', t).get('ok'))
    c.rm('place', p); sql(f"update places set deleted_at = now() - interval 31 day where id={p}"); subprocess.run(['php', '-r', f'require "{DIR}/web/sync_engine.php"; require "{DIR}/web/store.php"; echo purge_deleted(db());'], env=ENV, check=True, stdout=subprocess.DEVNULL)
    check('nach 30 Tagen endgueltig weg, auch die Datei', sql(f'select count(*) from places where id={p}') == '0' and sql(f"select count(*) from docs where id={f['id']}") == '0' and not os.path.exists(path))

def dateien():
    "Dateien"
    p = c.place('D'); r = c.upload(p, 'x.pdf', name='x.pdf') if False else c.s.post(BASE + 'api.php?action=upload_file', data=dict(p=p, name='Prüfung/Ü', tags='["unterzeichnet"]'), files={'file': ('scan.PDF', b'inhalt')}, headers={'X-CSRF-Token': c.csrf}).json(); f = r['row']['id']
    g = c.s.get(BASE + f'api.php?action=download_file&id={f}'); check('Download mit schoenem Namen', g.content == b'inhalt' and 'Pr%C3%BCfung-%C3%9C%20%28unterzeichnet%29.pdf' in g.headers['Content-Disposition'], g.headers)
    check('Tag aendern', c.set('file', f, tags=[['unterzeichnet'], ['bezahlt']])['c']['tags'] == ['bezahlt']); check('verbotener Typ', c.upload(p, 'x.php')[0] == 400); check('Upload an fremden Platz', c.upload(999999)[0] == 404)
    check('Dateipfad ist nicht aenderbar', 'error' in c.set('file', f, stored_filename=['', '../../etc/passwd']))

def verlauf():
    "Verlauf in Saetzen"
    p = c.place('V'); t = c.add('task', p=p, text='Strom klären'); c.set('task', t, done=[0, 1]); c.val(p, c.field('Strom'), '', '63 A'); c.set('place', p, col=[1, 2]); e = [x['text'] for x in c.get(f'journal&place={p}')[1]['entries']]
    check('lesbare Eintraege', e == ['von „Angefragt“ nach „Zugesagt“ verschoben', 'Strom: „63 A“', 'Aufgabe „Strom klären“ erledigt', 'Aufgabe „Strom klären“ angelegt', 'Platz angelegt'], e)
    check('ganzes Protokoll nur fuer Admins', c.get('journal')[0] == 200 and Client('ben').get('journal')[0] == 403); check('Suche', len(c.get('journal&find=Strom%20kl')[1]['entries']) == 2)

def einstellungen():
    "Einstellungen"
    r = c.ops(dict(o='pref', k='org', old='Adrenalin Arena', new='Test'))['res'][0]; check('Name', r['v'] == 'Test'); check('Konflikt', c.ops(dict(o='pref', k='org', old='Falsch', new='X'))['res'][0]['conflict'] == {'v': 'Test'}); check('Liste', c.ops(dict(o='pref', k='words', old=[], new=['Ü']))['res'][0]['v'] == ['Ü'])
    b = Client('ben'); check('Zugangsdaten nur fuer Admins', 'sync' not in b.state() and 'sync' in c.state() and b.post('patch_settings', dict(field='syncConfig', value={}))[0] == 403)
    r = c.post('patch_settings', dict(field='mailTemplate', value='A', expected_old='')); check('Vorlage', r[0] == 200 and c.post('patch_settings', dict(field='mailTemplate', value='B', expected_old=''))[0] == 409)

def anmeldung():
    "Sitzung, Angemeldet bleiben, geloeschte Benutzer"
    r = Client('ben', True); tok = r.s.cookies['remember_token']
    codes = list(ThreadPoolExecutor(6).map(lambda _: requests.get(BASE + 'api.php?action=state', cookies={'remember_token': tok}, proxies={'http': None}).status_code, range(6)))
    check('6 gleichzeitige Anfragen mit demselben Cookie', codes == [200] * 6, codes); check('Geraet bleibt angemeldet', sql('select count(*) from remember_tokens') == '1')
    sql("update remember_tokens set rotated_at = '2020-01-01'"); code = requests.get(BASE + 'api.php?action=state', cookies={'remember_token': tok}, proxies={'http': None}).status_code
    check('alter Code spaeter = Diebstahl-Schutz greift weiter', code == 401 and sql('select count(*) from remember_tokens') == '0', code)
    sql("insert into users(username,full_name,password_hash,role) select 'temp','T',password_hash,'admin' from users where username='ben'"); x = Client('temp')
    check('falsches altes Passwort', x.post('password', dict(old='nein', new='neuneuneu'))[0] == 400); check('eigenes Passwort aendern', x.post('password', dict(old='passwort1', new='neuneuneu'))[0] == 200)
    sql("update users set role='user' where username='temp'"); check('Rolle entzogen gilt sofort', x.get('users_list')[0] == 403)
    sql("delete from users where username='temp'"); check('geloeschter Benutzer ist sofort draussen', x.get('state')[0] == 401); check('ohne CSRF-Token kein Speichern', c.s.post(BASE + 'api.php?action=ops', json={'bid': 'x', 'ops': []}).status_code == 403)

def kategorien():
    "Kategorien und Haken"
    p = c.place('K'); s = c.state(); check('Vorgaben', [x['n'] for x in s['cat']] == ['Platz', 'Strom', 'Wasser', 'Plakatierung'], s['cat'])
    r = c.ops(dict(o='add', t='cat', id=-1, d=dict(n='Musik', c='#111', w='gema')), dict(o='add', t='task', id=-2, d=dict(p=p, text='GEMA', cat=-1)), dict(o='add', t='event', id=-3, d=dict(p=p, title='Z', date='2027-01-01', cat=0)))['map']; k, t, e = (r[x] for x in ('-1', '-2', '-3'))
    check('Neue Kategorie im selben Paket verwendbar, 0 = keine, leer = automatisch', one('task', t)['cat'] == k and one('event', e)['cat'] == 0 and one('task', c.add('task', p=p, text='x'))['cat'] is None); check('Konflikt', c.set('task', t, cat=[None, 0])['conflict'] == {'cat': k}); c.rm('cat', k); check('Geloeschte Kategorie nicht mehr waehlbar', c.set('event', e, cat=[0, k])['c']['cat'] is None)
    f = c.field('Strom'); m = c.add('mark', p=p, f=f, k='pay', date='2027-01-02'); check('Bezahlt', one('mark', m) == dict(id=m, p=p, f=f, k='pay', date='2027-01-02', back='')); check('Kaution zurueck', c.set('mark', m, back=['', '2027-02-01']).get('ok')); check('fremdes Feld', c.ops(dict(o='add', t='mark', id=-1, d=dict(p=p, f=99999, k='pay')))['res'][0].get('gone') == 1)
    c.rm('mark', m); c.set('event', e, done=[0, 1]); j = [x['text'] for x in c.get(f'journal&place={p}')[1]['entries']]; check('Verlauf', j[:2] == ['Termin „Z“ am 01.01.2027 erledigt', 'Strom wieder offen'] and 'Strom: Kaution zurück' in j and 'Strom bezahlt' in j, j)

run([werte, paket, kategorien, fassungen, loeschen, dateien, verlauf, einstellungen, anmeldung])
