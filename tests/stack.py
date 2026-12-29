"""Startet die komplette App lokal (MariaDB, PHP, WebSocket, Sync-Dienst, Radicale als DAV-Server) in einem Wegwerf-Ordner."""
import json, os, shutil, socket, subprocess, sys, tempfile, time, atexit, uuid
import requests

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIR = tempfile.mkdtemp(prefix='eventorg-test-')
os.chmod(DIR, 0o755)
BASE = 'http://127.0.0.1:8800/'
DAV = 'http://127.0.0.1:5232/u/'
ENV = dict(os.environ, DB_HOST='127.0.0.1;port=3399', DB_NAME='kanban', DB_USER='kanban', DB_PASS='pw', WS_INTERNAL_URL='http://127.0.0.1:3001',
           APP_SECRET='geheim', NOTIFY_TOKEN='geheim', SETTINGS_ENC_KEY='test', DAV_DEFAULT_DURATION='60', PHP_CLI_SERVER_WORKERS='10',
           APP_INTERNAL_URL='http://127.0.0.1:8801', SYNC_INTERVAL='2', SYNC_FULL_EVERY='60', no_proxy='127.0.0.1', NO_PROXY='127.0.0.1')
procs = {}

def start(name, cmd, cwd=None):
    procs[name] = subprocess.Popen(cmd, cwd=cwd, env=ENV, stdout=open(f'{DIR}/{name}.log', 'a'), stderr=subprocess.STDOUT)
def stop(name):
    p = procs.pop(name, None)
    if p: p.terminate(); p.wait(15)
def wait_port(port):
    for _ in range(100):
        try: socket.create_connection(('127.0.0.1', port), 0.3).close(); return
        except OSError: time.sleep(0.1)
    sys.exit(f'Port {port} kommt nicht hoch, siehe {DIR}')
def log(name): return open(f'{DIR}/{name}.log').read()
def sql(q, db='kanban'):
    r = subprocess.run(['mariadb', '-S', f'{DIR}/m.sock', '-uroot', *([db] if db else []), '-N', '-e', q], capture_output=True, text=True)
    if r.returncode: raise RuntimeError(r.stderr)
    return r.stdout.strip()

def ws_start(): start('ws', ['node', f'{ROOT}/ws/server.js']); wait_port(3001)
def php_start(): start('php', ['php', '-d', f'session.save_path={DIR}/sess', '-d', f'error_log={DIR}/php-error.log', '-S', '127.0.0.1:8801', '-t', f'{DIR}/web']); wait_port(8801)
def worker_start(): start('sync', ['php', f'{DIR}/web/sync_worker.php'])

def up(schema=None):
    os.makedirs(f'{DIR}/db'); os.makedirs(f'{DIR}/sess'); shutil.copytree(f'{ROOT}/public', f'{DIR}/web')
    for f in os.listdir(f'{ROOT}/api'):
        if f.endswith('.php'): shutil.copy(f'{ROOT}/api/{f}', f'{DIR}/web/{f}')
    os.makedirs(f'{DIR}/web/uploads')
    root = os.geteuid() == 0
    if root: subprocess.run(['chown', 'mysql', f'{DIR}/db', DIR])
    u = ['--user=mysql'] if root else []
    subprocess.run(['mariadb-install-db', '--no-defaults', f'--datadir={DIR}/db', '--auth-root-authentication-method=normal', *u], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    start('db', ['mariadbd', '--no-defaults', *u, f'--datadir={DIR}/db', f'--socket={DIR}/m.sock', '--port=3399', '--bind-address=127.0.0.1'])
    wait_port(3399)
    sql("CREATE DATABASE kanban CHARACTER SET utf8mb4; CREATE USER 'kanban'@'%' IDENTIFIED BY 'pw'; CREATE USER 'kanban'@'localhost' IDENTIFIED BY 'pw'; GRANT ALL ON kanban.* TO 'kanban'@'%'; GRANT ALL ON kanban.* TO 'kanban'@'localhost'", None)
    subprocess.run(['mariadb', '-S', f'{DIR}/m.sock', '-uroot', 'kanban'], stdin=open(schema or f'{ROOT}/db/schema.sql'), check=True)
    h = subprocess.run(['php', '-r', 'echo password_hash("passwort1",PASSWORD_DEFAULT);'], capture_output=True, text=True).stdout
    sql(f"INSERT INTO users(username,full_name,password_hash,role) VALUES('anna','Anna','{h}','admin'),('ben','Ben','{h}','user'); INSERT INTO columns_tbl(title,position,color) VALUES('Angefragt',0,'#4a5568'),('Zugesagt',1,'#1f7a5c')")
    php_start()
    start('proxy', ['node', f'{ROOT}/tests/proxy.js'])
    start('dav', ['radicale', '--server-hosts', '127.0.0.1:5232', '--auth-type', 'none', '--storage-filesystem-folder', f'{DIR}/rad'])
    ws_start()
    for p in (8801, 8800, 5232): wait_port(p)
    s = requests.Session(); s.trust_env = False
    assert s.request('MKCALENDAR', DAV + 'cal/', auth=('u', 'x')).status_code == 201
    assert s.request('MKCOL', DAV + 'card/', auth=('u', 'x'), headers={'Content-Type': 'application/xml'}, data='<?xml version="1.0"?><create xmlns="DAV:" xmlns:CR="urn:ietf:params:xml:ns:carddav"><set><prop><resourcetype><collection/><CR:addressbook/></resourcetype></prop></set></create>').status_code == 201

@atexit.register
def down():
    for n in list(procs):
        try: stop(n)
        except Exception: pass
    if not os.environ.get('KEEP'): shutil.rmtree(DIR, ignore_errors=True)

class Client:
    def __init__(self, user='anna', remember=False):
        self.s = requests.Session(); self.s.trust_env = False
        self.csrf = self.s.post(BASE + 'login.php', json=dict(username=user, password='passwort1', rememberMe=remember)).json()['csrf']
    def post(self, action, body=None, timeout=60):
        r = self.s.post(BASE + 'api.php?action=' + action, json=body or {}, headers={'X-CSRF-Token': self.csrf}, timeout=timeout)
        return r.status_code, r.json()
    def get(self, action): r = self.s.get(BASE + 'api.php?action=' + action); return r.status_code, r.json()
    def ops(self, *ops, bid=None):
        code, j = self.post('ops', {'bid': bid or f'test:{uuid.uuid4().hex}', 'ops': list(ops)}); assert code == 200, j; return j
    def add(self, t, **d):
        r = self.ops({'o': 'add', 't': t, 'id': -1, 'd': d}); assert 'ok' in r['res'][0], r; return r['map']['-1']
    def set(self, t, id, **c): return self.ops({'o': 'set', 't': t, 'id': id, 'c': c})['res'][0]
    def val(self, p, f, old, new): return self.ops({'o': 'val', 'p': p, 'f': f, 'old': old, 'new': new})['res'][0]
    def rm(self, t, id): return self.ops({'o': 'del', 't': t, 'id': id})['res'][0]
    def back(self, t, id): return self.ops({'o': 'back', 't': t, 'id': id})['res'][0]
    def state(self): return self.get('state')[1]
    def upload(self, place, name='x.pdf', data=b'x', **d):
        r = self.s.post(BASE + 'api.php?action=upload_file', data=dict(p=place, **d), files={'file': (name, data)}, headers={'X-CSRF-Token': self.csrf}); return r.status_code, r.json()
    def place(self, place, city='Mainz', col=1): return self.add('place', col=col, city=city, place=place)
    def field(self, name): return next(f['id'] for f in self.state()['field'] if f['name'] == name)

def dav_files(kind='cal'):
    d = f'{DIR}/rad/collection-root/u/{kind}'
    return {f: open(f'{d}/{f}').read() for f in os.listdir(d) if not f.startswith('.')}
def until(fn, sec=12):
    t = time.time()
    while time.time() - t < sec:
        if fn(): return True
        time.sleep(0.2)
    return False

results = []
def check(name, ok, info=''):
    results.append(bool(ok)); print(('  OK    ' if ok else '  FEHLER') + ' ' + name + ('' if ok else f'   -> {info}'), flush=True)
def run(tests):
    only = sys.argv[1:]
    for t in tests:
        if only and t.__name__ not in only: continue
        print('#', t.__doc__, flush=True)
        try: t()
        except Exception as e: check(t.__name__ + ' (Abbruch)', False, repr(e)[:500])
    print(f'\n{sum(results)} von {len(results)} Prüfungen bestanden')
    sys.exit(0 if results and all(results) else 1)
