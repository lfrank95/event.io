"""Alte Datenbank (Stand Paket 28) wird selbststaendig angehoben; Serienmail mit Bcc und Kalenderanhang."""
import email, ssl
from email import policy
from aiosmtpd.controller import Controller
from aiosmtpd.smtp import AuthResult
import stack
from stack import *
PAKET28 = '--paket28' in sys.argv; sys.argv = [a for a in sys.argv if a != '--paket28']
old = f'{ROOT}/tests/' + ('schema-paket28.sql' if PAKET28 else 'schema-0.1.0.sql')
subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', f'{DIR}/k.pem', '-out', f'{DIR}/c.pem'], check=True, stderr=subprocess.DEVNULL)
ENV['SSL_CERT_FILE'] = f'{DIR}/c.pem'
up(old)
def update():
    "Daten aus 0.1 ziehen selbststaendig um"
    sql("""insert into cities(name,column_id) values('Mainz',1),('Ulm',1); insert into cards(id,column_id,city_name,place_name,description,address_street,address_plz,address_city,place_type) values(7,1,'Mainz','Messe','Notiz','Weg 1','55116','Mainz','Festplatz');
        insert into sections(id,card_id,name) values(3,7,'Bauamt'),(4,7,'Neue Sektion'); insert into sections(id,city_name,name) values(5,'Ulm','Amt');
        insert into contacts(id,section_id,vorname,nachname,anrede,role,notes) values(11,3,'Eva','Klein','Frau','Leitung','ruft zurueck'),(12,5,'','Rot','Herr','',''); insert into contact_phones(contact_id,phone,position) values(11,'0611 1',0),(11,'0171 2',1); insert into contact_emails(contact_id,email) values(11,'e@example.org');
        update cards set main_contact_id=11; insert into appointments(id,section_id,title,start_at,end_at,notes) values(21,3,'Begehung','2027-01-05 14:00','2027-01-05 15:30','Helm'),(22,4,'Aufbau','2027-01-05 08:00','2027-01-07 18:00',''),(23,4,'Offen',null,null,'');
        insert into checklist_items(id,section_id,text,done) values(31,3,'Antrag',1); insert into custom_fields(section_id,name,value,type) values(3,'Miete','450.5','price'),(4,'Schranke','1','boolean'),(4,'Strom','63 A','text');
        insert into files(id,section_id,name,stored_filename) values(41,3,'Vertrag alt.pdf','2026/01/a.pdf'); insert into history(entity_type,entity_id,username,text) values('card','7','Anna','etwas getan')""")
    if PAKET28: sql("insert into show_dates(card_id,mode) values(7,'exact'); insert into show_date_entries(show_date_id,date) select id,'2027-02-07' from show_dates")
    else: sql("""insert into show_dates(card_id,mode,dates_json) values(7,'exact','[{"date":"2027-02-07","time":"15:00"}]')""")
    sql("""update settings set sync_config='{"caldav":{"url":"http://x/","interval":"hourly","%s":[%d]}}'""" % (('syncColumns', 1) if PAKET28 else ('excludedColumns', 2)))
    os.makedirs(f'{DIR}/web/uploads/2026/01'); open(f'{DIR}/web/uploads/2026/01/a.pdf', 'w').write('alt')
    from concurrent.futures import ThreadPoolExecutor
    cs = list(ThreadPoolExecutor(5).map(lambda _: Client(), range(5))); check('5 gleichzeitige erste Anfragen', len(cs) == 5 and sql('select version from schema_version') == '33' and sql('select count(*) from places') == '2')
    c = cs[0]; s = c.state(); p = next(x for x in s['place'] if x['id'] == 7); city = next(x for x in s['place'] if x['kind'] == 'city'); name = {f['id']: f['name'] for f in s['field']}; val = {name[v['f']]: v['v'] for v in s['val'] if v['p'] == 7}
    check('Platz mit Notizen', (p['city'], p['place'], p['col']) == ('Mainz', 'Messe', 1) and p['note'].split('\n') == ['Notiz', 'Eva Klein: ruft zurueck', 'Begehung: Helm', 'Termin ohne Datum: Offen'], p['note'])
    check('Felder', val == {'Platztyp': 'Festplatz', 'Adresse': 'Weg 1, 55116 Mainz', 'Platzmiete': '450,50 €', 'Schranke': 'true', 'Strom': '63 A'}, val)
    check('Kontakte', [(x['id'], x['p'] == city['id'], x['name'], x['job'], x['tel'], x['main']) for x in s['person']] == [(11, False, 'Eva Klein', 'Bauamt', '0611 1, 0171 2', 1), (12, True, 'Rot', 'Amt', '', 0)], s['person'])
    ev = {x['title']: (x['date'], x['end'], x['from'], x['to']) for x in s['event']}; check('Termine', ev == {'Begehung': ('2027-01-05', '', '14:00', '15:30'), 'Aufbau': ('2027-01-05', '2027-01-07', '08:00', '18:00')}, ev); check('Vorstellungen in eigener Liste', [(x['p'], x['date'], x['from'], x['note']) for x in s['show']] == [(7, '2027-02-07', '' if PAKET28 else '15:00', '')], s['show'])
    check('Aufgabe und Datei', s['task'][0]['text'] == 'Antrag' and s['task'][0]['done'] == 1 and (s['file'][0]['name'], s['file'][0]['ext'], s['file'][0]['size']) == ('Vertrag alt', 'pdf', 3) and c.s.get(BASE + 'api.php?action=download_file&id=41').content == b'alt', s['file'])
    check('Spaltenauswahl und Verlauf', [x['cal'] for x in s['col']] == [1, 0] and c.get('journal&place=7')[1]['entries'][0]['text'] == 'etwas getan', s['col']); check('Vorschlaege da, danach weiterarbeiten', len(s['term']) == 76 and len(s['cat']) == 4 and c.add('task', p=7, text='neu') > 31)
def mail():
    "Serienmail"
    got = []
    class Hd:
        async def handle_DATA(self, server, session, env): got.append(env); return '250 OK'
    cx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH); cx.load_cert_chain(f'{DIR}/c.pem', f'{DIR}/k.pem')
    ct = Controller(Hd(), hostname='127.0.0.1', port=2525, tls_context=cx, auth_require_tls=True, authenticator=lambda *a: AuthResult(success=True)); ct.start()
    c = Client(); cd = c.place('Festplatz'); c.add('show', p=cd, date='2027-07-04', **{'from': '15:00'}); c.add('show', p=cd, date='2024-07-04'); c.set('place', cd, plan=[None, {'events': [{'date': '2027-07-11', 'title': 'Vorstellung', 'kind': 'show'}], 'spans': []}])
    c.post('patch_settings', {'field': 'syncConfig', 'value': {'smtp': dict(server='localhost', port='2525', username='u', password='p', senderEmail='info@example.org', senderName='Täst')}})
    r = c.post('send_mail', dict(to='kunde@example.org', toName='Frau Ä\r\nX-Boese: 1', subject='Anfrage für Köln', html='<p>Grüße</p>\n.Punkt', place=cd)); ct.stop(); check('gesendet', r[0] == 200, r)
    e = got[0]; m = email.message_from_bytes(e.content, policy=policy.default); a = list(m.iter_attachments())
    check('Kopie an Absender', e.rcpt_tos == ['kunde@example.org', 'info@example.org'], e.rcpt_tos); check('Inhalt und Umlaute heil', 'Grüße' in m.get_body(('html',)).get_content() and m['Subject'] == 'Anfrage für Köln' and '\n.Punkt' in m.get_body(('html',)).get_content(), m.as_string()[:500]); check('keine eingeschleuste Kopfzeile', m['X-Boese'] is None)
    check('Kalenderanhang', len(a) == 1 and 'DTSTART:20270704T150000' in a[0].get_content() and 'DATE:20270711' in a[0].get_content() and '20240704' not in a[0].get_content(), [x.get_content_type() for x in a])
run([update, mail])
