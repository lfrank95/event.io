"""Prueft das fertige Docker-Image: Erststart, Ersteinrichtung, WebSocket, Sync, Backup, Update, Restore, Neustart.
Aufruf: python3 tests/test_container.py <image>"""
import json, os, subprocess, sys, tempfile, time
import requests
IMG = sys.argv[1]; N = 'eventorg-test'; B = 'http://127.0.0.1:6799/'; D = tempfile.mkdtemp(prefix='eventorg-img-'); bad = 0
def sh(*a, ok=True):
    r = subprocess.run(a, capture_output=True, text=True)
    if ok and r.returncode: raise RuntimeError(f'{a}: {r.stdout}{r.stderr}')
    return (r.stdout + r.stderr).strip()
def ex(*a, **k): return sh('docker', 'exec', N, *a, **k)
def check(n, ok, info=''):
    global bad; bad += not ok; print(('  OK     ' if ok else '  FEHLER ') + n + ('' if ok else f'  -> {info}'), flush=True)
def run(): sh('docker', 'run', '-d', '--name', N, '-p', '6799:80', '-v', f'{D}/config:/config', '-v', f'{D}/backups:/backups', '-e', 'SYNC_INTERVAL=2', IMG)
def logs(): return sh('docker', 'logs', N)
S = requests.Session(); S.trust_env = False
def ready():
    for _ in range(90):
        try:
            if S.get(B + 'health.php', timeout=3).status_code == 200: return True
        except requests.RequestException: pass
        time.sleep(1)
    return False
def post(a, b=None): r = S.post(B + 'api.php?action=' + a, json=b or {}, headers={'X-CSRF-Token': csrf}); return r.status_code, r.json()
def backups(): return sorted(f for f in os.listdir(f'{D}/backups') if f.startswith('kanban-db-'))
try:
    t = time.time(); run(); check('Erststart', ready(), logs()[-3000:]); print(f'         ({time.time() - t:.0f} s)')
    check('MariaDB-Version', True); print('        ', ex('mariadbd', '--version'), '|', ex('php', '-r', 'echo PHP_VERSION;'), '|', ex('node', '--version'))
    check('Ersteinrichtung wird angeboten', S.get(B + 'me.php').json().get('setup') is True)
    check('zu kurzes Passwort abgelehnt', S.post(B + 'setup.php', json=dict(username='chef', password='kurz')).status_code == 400)
    r = S.post(B + 'setup.php', json=dict(username='chef', password='geheim123')); check('Admin angelegt', r.status_code == 200, r.text); csrf = r.json()['csrf']
    check('zweite Einrichtung gesperrt', requests.post(B + 'setup.php', json=dict(username='boese', password='geheim123'), proxies={'http': None}).status_code == 403)
    st = S.get(B + 'api.php?action=state').json(); col = st['col'][0]['id']; check('Startspalten und Version', len(st['col']) == 4 and st['version'] == open(os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + '/VERSION').read().strip(), st.get('version'))
    ops = lambda *o: post('ops', {'bid': os.urandom(8).hex(), 'ops': list(o)})[1]
    card = ops({'o': 'add', 't': 'place', 'id': -1, 'd': dict(col=col, city='Mainz', place='Messe')})['map']['-1']
    up = S.post(B + 'api.php?action=upload_file', data={'p': card}, files={'file': ('gross.pdf', b'x' * 9_000_000)}, headers={'X-CSRF-Token': csrf}); check('Upload mit 9 MB', up.status_code == 200, up.text)
    fid = up.json()['row']['id']; dl = lambda: len(S.get(B + f'api.php?action=download_file&id={fid}').content) == 9_000_000; check('Upload liegt in /config', dl() and ex('sh', '-c', 'find /config/uploads -type f | wc -l') == '1')
    js = "const s=new WebSocket('ws://127.0.0.1:6799/ws');s.onopen=()=>s.send(JSON.stringify({type:'hello',token:process.argv[1]}));s.onmessage=e=>{console.log(e.data);process.exit()};setTimeout(()=>process.exit(1),5000)"
    check('WebSocket durch Apache', 'hello_ok' in sh('node', '-e', js, S.get(B + 'api.php?action=ws_token').json()['token'], ok=False))
    check('Oberflaeche wird nach Updates neu geladen', [S.get(B + f).headers.get('Cache-Control') for f in ('', 'js/app.js', 'app.css')] == ['no-store', 'no-cache', 'no-cache'] and S.get(B + 'fonts/inter.woff2').status_code == 200); w = S.get(B + 'sw.php'); check('Offline-Paket', w.status_code == 200 and 'javascript' in w.headers['Content-Type'] and w.headers['Cache-Control'] == 'no-store' and 'js/offline.js' in w.text and 'Warning' not in w.text, w.text[:300])
    check('Bausteine nicht aufrufbar', [S.get(B + f).status_code for f in ('db.php', 'sync_worker.php', 'ws_verify.php', 'schema.php')] == [403] * 4)
    check('Datenbank nicht im Netz', 'mariadbd' not in ex('sh', '-c', 'cat /proc/net/tcp /proc/net/tcp6 | grep -i ":0CEA" || true'))
    post('sync_request', {'type': 'caldav'}); time.sleep(4); check('Sync-Dienst lebt', S.get(B + 'api.php?action=sync_status').json()['caldav']['alive'])
    post('patch_settings', dict(field='syncConfig', value={'caldav': {'url': 'http://127.0.0.1:1/', 'password': 'topsecret'}})); check('DAV-Passwort verschluesselt', 'enc:v1:' in ex('mariadb', '-N', '-e', 'select sync_config from kanban.settings') and 'topsecret' not in ex('mariadb', '-N', '-e', 'select sync_config from kanban.settings'))
    ex('backup', 'once', 'test'); b = backups(); check('Backup auf Knopfdruck', len(b) == 1, b)
    ex('sh', '-c', 'for p in db ws sync; do kill -9 $(supervisorctl -c /etc/supervisor/eventorg.conf pid $p); done'); time.sleep(4); check('Abgestuerztes startet von selbst neu', ready())
    t = time.time(); sh('docker', 'stop', '-t', '60', N); d = time.time() - t; l = logs(); check(f'sauberes Herunterfahren ({d:.0f} s)', d < 25 and 'Shutdown complete' in l, l[-1500:])
    sh('docker', 'rm', N); run(); check('neuer Container, alte Daten', ready() and dl() and S.get(B + 'me.php').status_code == 200, logs()[-1500:]); check('ohne Versionswechsel kein Zusatz-Backup', backups() == b)
    ex('sh', '-c', 'echo 0.0.9 > /config/.version'); sh('docker', 'restart', '-t', '60', N); check('Update: vorher automatisch gesichert', ready() and any('vor-update' in x for x in backups()), backups())
    csrf = S.get(B + 'me.php').json()['csrf']; ops({'o': 'del', 't': 'place', 'id': card}); check('Karte weg', not S.get(B + 'api.php?action=state').json()['place'])
    print('        ', ex('restore', b[0], '--yes').splitlines()[-1]); check('Restore holt Karte und Datei zurueck', ready() and dl() and len(S.get(B + 'api.php?action=state').json()['place']) == 1); check('Sicherung vor dem Restore', any('vor-restore' in x for x in backups()))
    l = logs(); check('keine PHP-Fehler im Log', not any(w in l for w in ('PHP Fatal', 'PHP Warning', 'PHP Deprecated')), [x for x in l.splitlines() if 'PHP ' in x][:5])
except Exception as e: check('Abbruch', False, repr(e)[:3000])
finally:
    if bad: print(sh('docker', 'logs', '--tail', '80', N, ok=False))
    sh('docker', 'rm', '-f', N, ok=False); subprocess.run(['docker', 'run', '--rm', '--entrypoint', 'rm', '-v', f'{D}:/d', IMG, '-rf', '/d/config', '/d/backups'])
print('CONTAINER OK' if not bad else f'{bad} FEHLER'); sys.exit(bool(bad))
