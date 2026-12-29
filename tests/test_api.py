"""Server: Speichern, Konflikte, Anmeldung, Staedte. Aufruf: python3 tests/test_api.py [testname ...]"""
from concurrent.futures import ThreadPoolExecutor
from stack import *
up(); c = Client()

def werte():
    "Einheitliche Werte: Haken, Uhrzeiten, Vergleich"
    cid, sid = c.card('W'); t = c.create('checklist_item', section_id=sid, text='x', done=True)
    check('Haken entfernen', c.patch('checklist_items', t, 'done', 1, False)[0] == 200 and sql(f'select done from checklist_items where id={t}') == '0')
    a = c.create('appointment', section_id=sid, title='T', start_at='2027-01-05 14:00')
    st = [x for x in c.get('state')[1]['cards'] if x['id'] == cid][0]['sections'][0]['appointments'][0]['start_at']
    check('Uhrzeit kommt ohne Sekunden an', st == '2027-01-05 14:00', st)
    r = [c.patch('appointments', a, 'start_at', o, n)[0] for o, n in (('2027-01-05 14:00', '2027-01-05 15:00'), ('2027-01-05 15:00', '2027-01-05 16:00'))]
    check('zweimal hintereinander verschieben', r == [200, 200], r)
    check('veralteter Wert wird abgelehnt', c.patch('appointments', a, 'start_at', '2027-01-05 14:00', '2027-01-05 18:00')[0] == 409)
    check('wiederholte Anfrage ist kein Konflikt', c.patch('appointments', a, 'start_at', '2027-01-05 15:00', '2027-01-05 16:00')[0] == 200)
    f = c.create('custom_field', section_id=sid, name='N', value='01.0')
    check('"01.0" ist nicht "1"', c.patch('custom_fields', f, 'value', '1', '9')[0] == 409)
    b = c.create('custom_field', section_id=sid, name='B', type='boolean', value=False); check('Ja/Nein-Feld "Nein" bleibt Nein', sql(f'select value from custom_fields where id={b}') == '')
    code, j = c.patch('contacts', c.create('contact', section_id=sid, nachname='L'), 'nachname', 'L', 'x' * 200); check('zu lange Eingabe: klare Meldung', code == 400 and 'zu lang' in j['error'], j)

def anlegen():
    "Anlegen: vollstaendig und wiederholbar"
    cid, sid = c.card('A'); body = dict(entity='contact', op_key='k1', section_id=sid, nachname='N', anrede='Frau', role='Chefin', pinned=True)
    ids = list(ThreadPoolExecutor(6).map(lambda _: c.post('create', body)[1]['id'], range(6)))
    check('6x dieselbe Anfrage = 1 Kontakt', len(set(ids)) == 1 and sql(f'select count(*) from contacts where section_id={sid}') == '1', ids)
    check('alle Felder gespeichert', sql(f'select anrede,role,pinned from contacts where id={ids[0]}') == 'Frau\tChefin\t1')
    check('unbekannte Sektion: 404', c.post('create', dict(entity='contact', section_id=999999, nachname='x'))[0] == 404)

def loeschen():
    "Spalten, Dateien und Karten loeschen"
    n = c.create('column', title='Weg'); check('leere Spalte loeschen', c.post('delete', dict(table='columns_tbl', id=n))[0] == 200)
    cid, sid = c.card('L'); check('Spalte mit Plaetzen bleibt', c.post('delete', dict(table='columns_tbl', id=1))[0] == 400)
    f = c.upload(sid)[1]['id']; check('Datei umbenennen', c.patch('files', f, 'name', 'x.pdf', 'Vertrag Ü.pdf')[0] == 200)
    p = f"{DIR}/web/uploads/" + sql(f'select stored_filename from files where id={f}'); r = c.s.get(BASE + f'api.php?action=download_file&id={f}')
    check('Download mit Umlaut-Namen', r.content == b'x' and 'Vertrag%20%C3%9C.pdf' in r.headers['Content-Disposition'], r.headers)
    vorher = os.path.exists(p); c.post('delete', dict(table='cards', id=cid)); check('Karte loeschen entfernt auch die Datei von der Platte', vorher and not os.path.exists(p))

def staedte():
    "Stadt umbenennen und zusammenfuehren"
    c.post('create_city', {'name': 'Ulm', 'column_id': 1}); card, _ = c.card('P', 'Ulm'); s = c.create('section', city_name='Ulm', name='Amt')
    k = c.create('contact', section_id=s, nachname='R'); a = c.create('appointment', section_id=s, title='T'); f = c.upload(s)[1]['id']; c.post('add_history', dict(entity_type='city', entity_id='Ulm', text='h'))
    snap = lambda: sql(f"select (select count(*) from cards),(select count(*) from contacts),(select count(*) from appointments),(select count(*) from files),(select group_concat(id) from cards)")
    v = snap(); r = c.post('rename_city', dict(old='Ulm', new='Neu-Ulm')); check('nichts verloren, gleiche IDs', r[0] == 200 and snap() == v, (r, v, snap()))
    check('alles haengt an der neuen Stadt', sql(f"select (select city_name from cards where id={card}),(select city_name from sections where id={s}),(select count(*) from history where entity_id='Neu-Ulm'),(select count(*) from cities where name='Ulm')") == 'Neu-Ulm\tNeu-Ulm\t1\t0')
    r = c.post('rename_city', dict(old='Neu-Ulm', new='neu-ulm')); check('nur Schreibweise aendern', r[0] == 200 and sql(f'select city_name from cards where id={card}') == 'neu-ulm' and snap() == v, r)
    c.post('create_city', {'name': 'Bonn', 'column_id': 2}); r = c.post('rename_city', dict(old='neu-ulm', new='Bonn')); check('zusammenfuehren', r[1].get('merged') is True and snap() == v, r)
    check('Stadt mit Plaetzen nicht loeschbar', c.post('delete_city', {'name': 'Bonn'})[0] == 400)

def anmeldung():
    "Sitzung, Angemeldet bleiben, geloeschte Benutzer"
    r = Client('ben', True); tok = r.s.cookies['remember_token']
    codes = list(ThreadPoolExecutor(6).map(lambda _: requests.get(BASE + 'api.php?action=state', cookies={'remember_token': tok}, proxies={'http': None}).status_code, range(6)))
    check('6 gleichzeitige Anfragen mit demselben Cookie', codes == [200] * 6, codes); check('Geraet bleibt angemeldet', sql('select count(*) from remember_tokens') == '1')
    sql("update remember_tokens set rotated_at = '2020-01-01'"); code = requests.get(BASE + 'api.php?action=state', cookies={'remember_token': tok}, proxies={'http': None}).status_code
    check('alter Code spaeter = Diebstahl-Schutz greift weiter', code == 401 and sql('select count(*) from remember_tokens') == '0', code)
    sql("insert into users(username,full_name,password_hash,role) select 'temp','T',password_hash,'admin' from users where username='ben'"); x = Client('temp')
    sql("update users set role='user' where username='temp'"); check('Rolle entzogen gilt sofort', x.get('users_list')[0] == 403)
    sql("delete from users where username='temp'"); check('geloeschter Benutzer ist sofort draussen', x.get('state')[0] == 401)
    check('Aenderungsprotokoll', c.get('audit_log&limit=5')[0] == 200 and Client('ben').get('audit_log')[0] == 403)

def liste():
    "Telefonnummern gleichzeitig aendern"
    _, s = c.card('T'); k = c.create('contact', section_id=s, nachname='x'); go = lambda v: c.post('replace_list', dict(entity='contact_phone', parent_id=k, values=[v], expected_old=[]))[0]
    codes = sorted(ThreadPoolExecutor(4).map(go, '1234')); check('einer gewinnt, die anderen bekommen einen Konflikt', codes == [200, 409, 409, 409] and sql(f'select count(*) from contact_phones where contact_id={k}') == '1', codes)

run([werte, anlegen, loeschen, staedte, anmeldung, liste])
