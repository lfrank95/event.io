"""Alte Datenbank (Stand Paket 28) wird selbststaendig angehoben; Serienmail mit Bcc und Kalenderanhang."""
import email, ssl
from email import policy
from aiosmtpd.controller import Controller
from aiosmtpd.smtp import AuthResult
import stack
from stack import *
old = f'{ROOT}/tests/schema-paket28.sql'
subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', f'{DIR}/k.pem', '-out', f'{DIR}/c.pem'], check=True, stderr=subprocess.DEVNULL)
ENV['SSL_CERT_FILE'] = f'{DIR}/c.pem'
up(old)
def update():
    "Alte Datenbank"
    sql("""update settings set sync_config='{"caldav":{"url":"http://x/","interval":"hourly","syncColumns":[1]}}'""")
    from concurrent.futures import ThreadPoolExecutor
    cs = list(ThreadPoolExecutor(5).map(lambda _: Client(), range(5))); check('5 gleichzeitige erste Anfragen', len(cs) == 5 and sql('select version from schema_version') == '29')
    k = json.loads(cs[0].get('state')[1]['settings']['sync_config'])['caldav']; check('Sync-Einstellungen uebernommen', k['excludedColumns'] == [2] and k['interval'] == 'instant' and 'syncColumns' not in k, k)
    _, s = cs[0].card('Alt'); check('anlegen geht', cs[0].create('appointment', section_id=s, title='x', start_at='2027-01-01 10:00') > 0)
def mail():
    "Serienmail"
    got = []
    class Hd:
        async def handle_DATA(self, server, session, env): got.append(env); return '250 OK'
    cx = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH); cx.load_cert_chain(f'{DIR}/c.pem', f'{DIR}/k.pem')
    ct = Controller(Hd(), hostname='127.0.0.1', port=2525, tls_context=cx, auth_require_tls=True, authenticator=lambda *a: AuthResult(success=True)); ct.start()
    c = Client(); cd, _ = c.card('Festplatz'); c.create('show_date', card_id=cd, mode='exact', dates=[{'date': '2027-07-04', 'time': '15:00'}])
    c.post('patch_settings', {'field': 'syncConfig', 'value': {'smtp': dict(server='localhost', port='2525', username='u', password='p', senderEmail='info@example.org', senderName='Täst')}})
    r = c.post('send_mail', dict(to='kunde@example.org', toName='Frau Ä\r\nX-Boese: 1', subject='Anfrage für Köln', html='<p>Grüße</p>\n.Punkt', card_id=cd)); ct.stop(); check('gesendet', r[0] == 200, r)
    e = got[0]; m = email.message_from_bytes(e.content, policy=policy.default); a = list(m.iter_attachments())
    check('Kopie an Absender', e.rcpt_tos == ['kunde@example.org', 'info@example.org'], e.rcpt_tos); check('Inhalt und Umlaute heil', 'Grüße' in m.get_body(('html',)).get_content() and m['Subject'] == 'Anfrage für Köln' and '\n.Punkt' in m.get_body(('html',)).get_content(), m.as_string()[:500]); check('keine eingeschleuste Kopfzeile', m['X-Boese'] is None)
    check('Kalenderanhang', len(a) == 1 and 'DTSTART:20270704T150000' in a[0].get_content(), [x.get_content_type() for x in a])
run([update, mail])
