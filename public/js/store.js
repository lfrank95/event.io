'use strict';
/* ============================================================================
   Abgleich mit dem Server.

   Die Oberflaeche aendert einfach S und COLS. Dieses Modul vergleicht danach mit B (dem letzten bekannten Stand des
   Servers) und schickt nur die Unterschiede - Feld fuer Feld, jeweils mit dem alten Wert. Steht in der Datenbank
   inzwischen etwas anderes, meldet der Server einen Konflikt, statt still zu ueberschreiben. Weil immer der Unterschied
   zaehlt, funktionieren auch "Rueckgaengig", Umbenennen und Verschieben ohne eigenen Speicher-Code.

   Aenderungen anderer kommen ueber den WebSocket mit fortlaufender Nummer (rev). Fehlt eine, wird einmal neu geladen und
   dabei zusammengefuehrt: was hier noch ungespeichert ist, bleibt stehen.
   ============================================================================ */
const TAB = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
const B = new Map(),
  TRASH = new Map(); // 'art:id' -> Zeile, 'val:platz:feld' -> Text, 'pref:x' -> Wert
const LISTS = { task: 'tasks', event: 'dates', show: 'shows', person: 'people', file: 'files', mark: 'marks', clash: 'clashes' };
const ORDER = ['pref', 'col', 'field', 'term', 'cat', 'place', 'task', 'event', 'show', 'person', 'file', 'mark', 'clash', 'val'];
let SYNC = null,
  VERSION = '';
const MAIL = { template: '', link: '' };
let me = null,
  rev = 0,
  batch = 0,
  inflight = null,
  ready = false,
  loading = null,
  needLoad = false,
  saveT = 0,
  later = false,
  tmpId = -Math.floor(Math.random() * 1e12), // aus mehreren Fenstern und nach einem Neustart offline nie dieselbe
  seen = 0; // wann der Server zuletzt geantwortet hat
const newId = () => --tmpId,
  same = (a, b) => a === b || (typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));

/* ---------- Verbindung ---------- */
class ApiError extends Error {
  constructor(status, body) {
    super(body.error || 'Fehler ' + status);
    this.status = status;
    this.body = body;
  }
}
async function api(action, body, { timeout = 25000, form } = {}) {
  const ac = new AbortController(),
    t = setTimeout(() => ac.abort(), timeout);
  try {
    const r = await fetch('api.php?action=' + action, {
      method: body || form ? 'POST' : 'GET',
      signal: ac.signal,
      cache: 'no-store',
      headers: { ...(me ? { 'X-CSRF-Token': me.csrf } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: form || (body && JSON.stringify(body)),
    });
    let j;
    try {
      j = await r.json();
    } catch {
      throw new ApiError(502, { error: 'Der Server antwortet gerade nicht richtig.' });
    }
    if (!r.ok) throw new ApiError(r.status, j);
    return j;
  } finally {
    clearTimeout(t);
  }
}
// Wie api(), meldet bei abgelaufener Sitzung aber erst neu an und versucht es dann noch einmal
async function call(action, body, o) {
  for (let i = 0; ; i++) {
    try {
      return await api(action, body, o);
    } catch (e) {
      if (!(e instanceof ApiError) || i > 2) throw e;
      if (e.status === 401) {
        await checkGone();
        await askLogin();
      } else if (e.status === 403 && e.body.mustChange) await newPassword();
      else if (e.status === 403 && e.body.csrf) await freshMe();
      else throw e;
    }
  }
}

const freshMe = async () => {
  me = await (await fetch('me.php', { cache: 'no-store' })).json();
};

/* ---------- Oberflaeche -> Zeilen ---------- */
const enc = v => (v === undefined || v === null || v === '' ? '' : typeof v === 'string' ? v : JSON.stringify(v));
const dec = (type, v) =>
  type === 'bool'
    ? v === 'true'
    : type === 'price'
      ? (() => {
          try {
            return JSON.parse(v);
          } catch {
            return v;
          }
        })()
      : v;
const n01 = v => (v ? 1 : 0);
const ROW = {
  col: (c, i) => ({ title: c[0], color: c[1], cal: n01(!c[2]), con: n01(!c[4]), pos: i }),
  field: (f, i) => ({
    name: f.name,
    type: f.type,
    always: n01(f.always),
    board: n01(f.board),
    head: n01(f.head),
    sum: n01(f.sum),
    kind: f.kind || '',
    k: f.k || '',
    pos: i,
  }),
  term: t => ({ t: t.t, k: t.k || '', in: [...t.in], o: t.o || '', c: t.c || '' }),
  cat: k => ({ n: k.n, c: k.c, w: k.w }),
  place: c => ({
    kind: c.kind || 'place',
    col: c.kind === 'city' ? null : (COLS[c.col]?.[3] ?? null),
    city: c.city,
    place: c.place || '',
    note: c.note || '',
    at: Math.round(c.at),
  }),
  task: (t, c) => ({ p: c.id, text: t.text, done: n01(t.done), date: t.date || '', from: t.from || '', to: t.to || '', bis: n01(t.bis), cat: t.cat ?? null }),
  event: (d, c) => ({ p: c.id, title: d.title, date: d.date, end: d.end || '', from: d.from || '', to: d.to || '', done: n01(d.done), cat: d.cat ?? null }),
  show: (d, c) => ({ p: c.id, date: d.date, end: d.end || '', from: d.from || '', to: d.to || '', note: d.note || '' }),
  person: (p, c) => ({
    p: c.id,
    anrede: p.anrede || '',
    name: p.name || '',
    org: p.org || '',
    role: p.role || '',
    job: p.job || '',
    tel: p.tel || '',
    mail: p.mail || '',
    main: n01(p.main),
  }),
  file: (f, c) => ({ p: c.id, name: f.name, tags: [...f.tags], cat: f.cat ?? null }),
  mark: (m, c) => ({ p: c.id, f: m.f ?? null, k: m.k, date: m.date || '', back: m.back || '' }),
  clash: (x, c) => ({ p: c.id, t: x.t, i: x.i, f: x.f, a: x.a, b: x.b }),
};
function rows() {
  const m = new Map(),
    put = (t, id, r) => m.set(t + ':' + id, r);
  for (const k of ['org', 'words', 'hide']) put('pref', k, k === 'org' ? S.org : [...S[k]]);
  put('pref', 'learn', n01(S.learn));
  COLS.forEach((c, i) => put('col', (c[3] ??= newId()), ROW.col(c, i)));
  S.fields.forEach((f, i) => put('field', (f.id ??= newId()), ROW.field(f, i)));
  S.terms.forEach(t => put('term', t.id, ROW.term(t)));
  S.cats.forEach(k => put('cat', k.id, ROW.cat(k)));
  S.cards.forEach(c => {
    put('place', c.id, ROW.place(c));
    for (const t in LISTS)
      c[LISTS[t]].forEach(x => {
        if (!x.up) put(t, x.id, ROW[t](x, c));
      });
    S.fields.forEach(f => {
      const v = enc(c.f[f.name]);
      if (v || B.has(`val:${c.id}:${f.id}`)) m.set(`val:${c.id}:${f.id}`, v);
    });
  });
  return m;
}
// Was aus Platzmiete, Plakatierung und Terminen folgt, liegt fertig beim Platz - daraus speist der Server Handy-Kalender und Serienmail
function planRow(c) {
  const p = plan(c);
  if (!p.events.length && !p.spans.length) return [];
  return {
    events: p.events.map(e => ({ date: e.date, title: e.title, kind: e.kind })),
    spans: p.spans.map(e => ({ from: e.from, to: e.to, title: e.title, kind: e.kind })),
    last: p.last,
  };
}

/* ---------- Unterschiede -> Paket ---------- */
// OLD: Ausgangswert, wenn er nicht mehr der aus B ist (jemand anders war schneller): daran erkennt der Server, dass es zwei Fassungen gibt
// TYPED: wann eine noch nicht gespeicherte Aenderung eingegeben wurde
const OLD = new Map(),
  TYPED = new Map();
// Beide haben dasselbe Feld geaendert, der andere ist schon gespeichert: meine Fassung trotzdem schicken und als Konflikt melden lassen
const contest = (key, f, base) => OLD.set(key + '|' + f, base);
const opKeys = o =>
  o.o === 'set'
    ? Object.entries(o.c).map(([f, c]) => [`${o.t}:${o.id}|${f}`, f, c[1]])
    : [[o.o === 'val' ? `val:${o.p}:${o.f}|` : `${o.t || 'pref'}:${o.id ?? o.k}|${o.o}`, '', o.new ?? 0]];
function clockIn(ops) {
  const now = Date.now(),
    live = new Set();
  ops.forEach(o =>
    opKeys(o).forEach(([k, , v]) => {
      live.add(k);
      const j = JSON.stringify(v ?? null);
      if (TYPED.get(k)?.j !== j) TYPED.set(k, { j, at: now });
    }),
  );
  for (const k of TYPED.keys()) if (!live.has(k)) TYPED.delete(k);
  for (const k of OLD.keys()) if (!live.has(k)) OLD.delete(k);
  ops.forEach(o => {
    const l = opKeys(o).map(([k, f]) => [f, TYPED.get(k).at]);
    o.w = o.o === 'set' ? Object.fromEntries(l) : l[0][1];
    if (o.o === 'del') o.rev = rev;
  });
  return ops;
}
function diff() {
  const now = rows(),
    ops = [],
    backs = new Set(),
    replan = new Set();
  let all = false;
  const parentGone = r => r && r.p !== undefined && !now.has('place:' + r.p);
  for (const [key, r] of now) {
    const [t, id, f] = key.split(':'),
      b = B.get(key);
    if (t === 'pref') {
      if (!same(b, r)) ops.push({ o: 'pref', k: id, old: b, new: r });
      continue;
    }
    if (t === 'val') {
      if ((b || '') !== r && !backs.has('place:' + id) && !backs.has('field:' + f)) {
        ops.push({ o: 'val', p: +id, f: +f, old: OLD.get(key + '|') ?? (b || ''), new: r });
        replan.add(+id);
      }
      continue;
    }
    if (!b) {
      if (backs.has('place:' + r.p)) continue; // kommt mit seinem Platz zurueck
      if (+id > 0) {
        ops.push({ o: 'back', t, id: +id });
        backs.add(key);
      } else ops.push({ o: 'add', t, id: +id, d: r });
      if (t === 'place') replan.add(+id);
      if (/event|show/.test(t)) replan.add(r.p);
      if (t === 'field') all = true;
      continue;
    }
    const c = {};
    for (const k in r) if (!same(b[k], r[k])) c[k] = [OLD.has(key + '|' + k) ? OLD.get(key + '|' + k) : b[k], r[k]];
    if (!Object.keys(c).length) continue;
    ops.push({ o: 'set', t, id: +id, c });
    if (/event|show/.test(t)) {
      replan.add(r.p);
      replan.add(b.p);
    }
    if (t === 'field' || t === 'term') all = true;
  }
  for (const [key, b] of B) {
    const [t, id] = key.split(':');
    if (t === 'pref' || t === 'val' || now.has(key) || parentGone(b)) continue;
    ops.push({ o: 'del', t, id: +id });
    if (/event|show/.test(t)) replan.add(b.p);
    if (t === 'field') all = true;
  }
  S.cards.forEach(c => {
    if ((!all && !replan.has(c.id)) || backs.has('place:' + c.id)) return;
    const p = planRow(c),
      old = B.get('place:' + c.id)?.plan ?? [];
    if (same(old, p)) return;
    const own = ops.find(o => o.t === 'place' && o.id === c.id);
    if (own?.o === 'add') own.d = { ...own.d, plan: p };
    else if (own?.o === 'set') own.c.plan = [old, p];
    else ops.push({ o: 'set', t: 'place', id: c.id, c: { plan: [old, p] } });
  });
  // Reihenfolge: erst anlegen, worauf sich andere beziehen; geloescht wird zuletzt
  const rank = o => (o.o === 'del' ? 100 - ORDER.indexOf(o.t) : ORDER.indexOf(o.o === 'val' || o.o === 'pref' ? o.o : o.t));
  return ops.sort((a, b) => rank(a) - rank(b));
}

/* ---------- Senden ---------- */
function save(ms = 30) {
  if (!ready) return;
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    commit();
    keepSoon();
  }, ms);
}
function commit() {
  if (inflight || loading || !ready) return;
  if (QUEUE.length) {
    inflight = QUEUE.shift();
    return void send(0);
  }
  const ops = clockIn(diff());
  // erst Eigenes abgeben, dann den neuen Stand holen: sonst ginge verloren, was hier geaendert und anderswo geloescht wurde
  if (!ops.length) return needLoad ? void load() : undefined;
  inflight = { bid: `${TAB}:${++batch}`, ops };
  send(0);
}
async function send(n) {
  const f = inflight;
  try {
    const r = await call('ops', { ...f, now: Date.now() });
    heard();
    inflight = null;
    settle(f.ops, r);
    keepSoon();
    if (r.changed) {
      inbox.set(r.rev, null);
      drain();
    }
    commit();
  } catch (e) {
    if (e instanceof ApiError && e.status < 500 && e.status !== 408 && e.status !== 429) {
      // dieses Paket nimmt der Server nie an
      inflight = null;
      toast('Nicht gespeichert: ' + e.message);
      needLoad = true;
      discard();
      return;
    }
    netState(n + 1);
    setTimeout(() => send(n + 1), Math.min(15000, 600 * 2 ** n));
  }
}
function discard() {
  B.clear();
  TRASH.clear();
  S.cards = [];
  S.fields = [];
  S.terms = [];
  COLS.length = 0;
  S.cats = [];
  rev = 0;
  load(true);
}
const strip = r => {
  const { id, ...x } = r;
  return x;
};
const toTrash = (t, id) => {
  const k = t + ':' + id;
  if (!B.has(k)) return;
  TRASH.set(k, B.get(k));
  B.delete(k);
  if (t === 'place')
    for (const [x, r] of [...B])
      if (r.p === +id || x.startsWith(`val:${id}:`)) {
        TRASH.set(x, r);
        B.delete(x);
      }
};
const fromTrash = id => {
  for (const [x, r] of [...TRASH])
    if (r.p === id || x.startsWith(`val:${id}:`)) {
      B.set(x, r);
      TRASH.delete(x);
    }
};

// Antwort des Servers auf das eigene Paket einarbeiten
function settle(ops, res) {
  for (const [a, b] of Object.entries(res.map)) remap(+a, b);
  let redraw = sortNew(ops);
  ops.forEach((o, i) => {
    const r = res.res[i],
      id = v => (v < 0 ? (res.map[v] ?? v) : v),
      key = o.t + ':' + id(o.id);
    if (o.o === 'pref') {
      B.set('pref:' + o.k, r.conflict ? r.conflict.v : (r.v ?? o.old));
      if (r.conflict || r.error) {
        setPref(o.k, B.get('pref:' + o.k));
        redraw = true;
        if (r.error) toast(r.error);
        else clash('Die Einstellung', () => setPref(o.k, o.new));
      }
      return;
    }
    if (o.o === 'val') {
      const k = `val:${id(o.p)}:${id(o.f)}`;
      if (r.gone) return (redraw = true);
      B.set(k, r.conflict ? r.conflict.v : r.error ? o.old : r.v);
      if (r.conflict || r.error) {
        const c = S.cards.find(x => x.id === id(o.p)),
          f = S.fields.find(x => x.id === id(o.f));
        redraw = true;
        if (c && f && enc(c.f[f.name]) === o.new) {
          setVal(c, f, B.get(k));
          r.error ? toast(`${f.name} nicht gespeichert: ${r.error}`) : clash(f.name, () => decide(c, 'place', c.id, 'v' + f.id, o.new));
        }
      }
      return;
    }
    if (o.o === 'add') {
      if (r.ok) {
        B.set(key, strip(r.row));
        if (o.t === 'place') syncAt(id(o.id), o.d.at, r.row.at);
      } else {
        drop(o.t, id(o.id));
        redraw = true;
        toast('Nicht gespeichert: ' + (r.error || 'Der Platz wurde inzwischen gelöscht.'));
      }
      return;
    }
    if (o.o === 'del') {
      if (r.ok) return toTrash(o.t, o.id);
      if (r.kept) {
        restore(o.t, o.id);
        redraw = true;
        needLoad = true;
        return toast('Nicht gelöscht: Jemand hat daran inzwischen etwas geändert.');
      }
      toast(r.error);
      needLoad = true;
      B.delete(key);
      return;
    }
    if (o.o === 'back') {
      if (r.gone) {
        drop(o.t, o.id);
        redraw = true;
        return toast('Das lässt sich nicht mehr zurückholen.');
      }
      TRASH.delete(key);
      B.set(key, strip(r.row));
      if (o.t === 'place') fromTrash(o.id);
      return;
    }
    if (r.gone) {
      toTrash(o.t, o.id);
      drop(o.t, o.id);
      redraw = true;
      return toast('Das hat inzwischen jemand gelöscht.');
    }
    const b = B.get(key);
    if (!b) return;
    for (const f in o.c) {
      const sent = o.c[f][1],
        cur = r.conflict?.[f];
      if (r.error) {
        put(o.t, o.id, f, b[f], sent);
        redraw = true;
        continue;
      }
      if (cur !== undefined) {
        b[f] = cur;
        if (put(o.t, o.id, f, cur, sent)) {
          redraw = true;
          clash(LABEL[f] || 'Der Eintrag', () => {
            const c = o.t === 'place' ? where('place', o.id).o : where(o.t, o.id).c;
            c ? decide(c, o.t, o.id, f, sent) : put(o.t, o.id, f, sent);
          });
        }
        continue;
      }
      b[f] = r.c[f] ?? (r.c[f] === null ? null : sent);
      if (f === 'at') syncAt(o.id, sent, b.at);
    }
    if (r.error) toast('Nicht gespeichert: ' + r.error);
  });
  (res.clash || []).forEach(row => applyEvent({ o: 'add', t: 'clash', row }));
  if (redraw || res.clash) redrawSoon();
}
// Haben zwei gleichzeitig etwas angelegt, steht es danach bei beiden in derselben Reihenfolge
function sortNew(ops) {
  if (!ops.some(o => o.o === 'add' && LISTS[o.t])) return false;
  const rank = x => (x.id > 0 ? x.id : 1e15 - x.id);
  let hit = false;
  S.cards.forEach(c => {
    for (const t in LISTS) {
      const l = c[LISTS[t]];
      if (l.some((x, i) => i && rank(l[i - 1]) > rank(x))) hit = !!l.sort((a, b) => rank(a) - rank(b));
    }
  });
  return hit;
}
const LABEL = {
  name: 'Der Name',
  text: 'Die Aufgabe',
  title: 'Der Titel',
  done: 'Der Haken',
  cat: 'Die Kategorie',
  date: 'Das Datum',
  from: 'Die Uhrzeit',
  to: 'Die Uhrzeit',
  tel: 'Die Nummer',
  mail: 'Die E-Mail',
  org: 'Die Firma',
  role: 'Die Position',
  job: 'Die Zuständigkeit',
  note: 'Die Notiz',
  col: 'Die Spalte',
  city: 'Die Stadt',
  place: 'Der Platz',
  tags: 'Der Stand der Datei',
};
function clash(what, mine) {
  toast(
    `${what} wurde gerade auch von jemand anderem geändert.`,
    () => {
      mine();
      draw();
    },
    'Meins nehmen',
  );
}
function syncAt(id, sent, at) {
  const c = S.cards.find(x => x.id === id);
  if (c && Math.round(c.at) === sent) c.at = at;
  lastAt = Math.max(lastAt, at);
}

// vorlaeufige ID -> echte ID, auch in allem, was gerade auf dem Bildschirm steht
function remap(a, b) {
  const s = x => {
    if (x && x.id === a) x.id = b;
  };
  COLS.forEach(c => {
    if (c[3] === a) c[3] = b;
  });
  S.fields.forEach(s);
  S.terms.forEach(s);
  S.cats.forEach(s);
  S.cards.forEach(c => {
    s(c);
    for (const t in LISTS)
      c[LISTS[t]].forEach(x => {
        s(x);
        if (x.cat === a) x.cat = b;
        if (t === 'mark' && x.f === a) x.f = b;
      });
  });
  UPS.forEach((u, key) => {
    if (u.c.id === b) keepUploadPlace(key, b);
  });
  if (open === a) {
    open = b;
    sendView();
  }
  if (edit) {
    if (edit.id === a) edit.id = b;
    if (edit.q) edit.q = edit.q.map(x => (x === a ? b : x));
  }
  if (te === a) te = b;
  if (drawCard.id === a) drawCard.id = b;
  document.querySelectorAll(['id', 'card', 'pid', 'te', 'kid', 'ktc', 'ktd', 'gid', 'ftag'].map(k => `[data-${k}="${a}"]`).join()).forEach(e => {
    for (const k of ['id', 'card', 'pid', 'te', 'kid', 'ktc', 'ktd', 'gid', 'ftag']) if (e.dataset[k] === String(a)) e.dataset[k] = b;
  });
  document.querySelectorAll('[data-ids]').forEach(
    e =>
      (e.dataset.ids = e.dataset.ids
        .split(',')
        .map(x => (+x === a ? b : x))
        .join()),
  );
  if (drawCard.keys) drawCard.keys = new Set([...drawCard.keys].map(k => (k.endsWith(String(a)) ? k.slice(0, -String(a).length) + b : k)));
}

/* ---------- Zeilen -> Oberflaeche ---------- */
function where(t, id) {
  if (t === 'place') return { o: S.cards.find(x => x.id === id), l: S.cards };
  if (t === 'field') return { o: S.fields.find(x => x.id === id), l: S.fields };
  if (t === 'term') return { o: S.terms.find(x => x.id === id), l: S.terms };
  if (t === 'cat') return { o: S.cats.find(x => x.id === id), l: S.cats };
  if (t === 'col') return { o: COLS.find(x => x[3] === id), l: COLS };
  for (const c of S.cards) {
    const l = c[LISTS[t]],
      o = l.find(x => x.id === id);
    if (o) return { o, l, c };
  }
  return {};
}
const nowRow = (t, w) => ROW[t](w.o, t === 'col' || t === 'field' ? w.l.indexOf(w.o) : w.c);
// Wert setzen; mit "only" nur, wenn dort noch genau dieser Wert steht
function put(t, id, f, v, only) {
  const w = where(t, id);
  if (!w.o) return false;
  if (f === 'plan') return true;
  if (only !== undefined && !same(nowRow(t, w)[f], only)) return false;
  const o = w.o;
  if (t === 'col') {
    if (f === 'title') o[0] = v;
    else if (f === 'color') o[1] = v;
    else if (f === 'cal') o[2] = v ? 0 : 1;
    else if (f === 'con') o[4] = v ? 0 : 1;
    else arrange.col = true;
  } else if (t === 'field') {
    if (f === 'pos') arrange.field = true;
    else if (f === 'name') {
      S.cards.forEach(c => {
        if (o.name in c.f) {
          c.f[v] = c.f[o.name];
          delete c.f[o.name];
        }
      });
      o.name = v;
    } else o[f] = ['always', 'board', 'head', 'sum'].includes(f) ? !!v : v;
  } else if (t === 'place' && f === 'col') o.col = v === null ? -1 : COLS.findIndex(c => c[3] === v);
  else if (f === 'p') {
    const to = S.cards.find(c => c.id === v);
    if (to && to !== w.c) {
      w.l.splice(w.l.indexOf(o), 1);
      to[LISTS[t]].push(o);
    }
  } else o[f] = ['done', 'bis', 'main'].includes(f) ? !!v : Array.isArray(v) ? [...v] : v;
  return true;
}
const arrange = {};
function settleOrder() {
  // Reihenfolge von Spalten und Feldern nach der Position aus der Datenbank
  if (arrange.col) {
    const ids = S.cards.map(c => COLS[c.col]?.[3]);
    COLS.sort((a, b) => (B.get('col:' + a[3])?.pos ?? 999) - (B.get('col:' + b[3])?.pos ?? 999));
    S.cards.forEach((c, i) => (c.col = COLS.findIndex(x => x[3] === ids[i])));
  }
  if (arrange.field) S.fields.sort((a, b) => (B.get('field:' + a.id)?.pos ?? 999) - (B.get('field:' + b.id)?.pos ?? 999));
  arrange.col = arrange.field = false;
}
function setVal(c, f, v) {
  if (v === '') delete c.f[f.name];
  else c.f[f.name] = dec(f.type, v);
}
function setPref(k, v) {
  S[k] = k === 'learn' ? !!v : Array.isArray(v) ? [...v] : v;
  if (k === 'org') $('org').textContent = S.org;
}
function drop(t, id) {
  const w = where(t, id);
  if (!w.o) return;
  w.l.splice(w.l.indexOf(w.o), 1);
  if (t === 'col') {
    const at = COLS.length;
    S.cards.forEach(c => {
      if (c.kind !== 'city' && c.col >= at) c.col = at - 1;
    });
  }
  if (t === 'place' && open === id) {
    edit = null;
    fe = null;
    $('card').close();
  }
  if (edit?.id === id) edit = null;
}
function build(t, r) {
  const id = r.id;
  if (t === 'col') {
    const ids = S.cards.map(c => COLS[c.col]?.[3]);
    COLS.splice(Math.min(r.pos, COLS.length), 0, [r.title, r.color, r.cal ? 0 : 1, id, r.con ? 0 : 1]);
    S.cards.forEach((c, i) => (c.col = COLS.findIndex(x => x[3] === ids[i])));
    return;
  }
  if (t === 'field') return S.fields.splice(Math.min(r.pos, S.fields.length), 0, { ...r, always: !!r.always, board: !!r.board, head: !!r.head, sum: !!r.sum });
  if (t === 'term') return S.terms.push({ ...r, in: [...r.in] });
  if (t === 'cat') return S.cats.push({ ...r });
  if (t === 'place')
    return S.cards.push({
      id,
      kind: r.kind,
      at: r.at,
      city: r.city,
      place: r.place,
      note: r.note,
      col:
        r.kind === 'city'
          ? -1
          : Math.max(
              0,
              COLS.findIndex(c => c[3] === r.col),
            ),
      tasks: [],
      dates: [],
      shows: [],
      people: [],
      files: [],
      marks: [],
      clashes: [],
      f: {},
    });
  const c = S.cards.find(c => c.id === r.p);
  if (!c) return;
  const { p, ...o } = r;
  for (const k of ['done', 'bis', 'main']) if (k in o) o[k] = !!o[k];
  if (o.tags) o.tags = [...o.tags];
  const l = c[LISTS[t]];
  let i = l.length;
  while (i && id > 0 && l[i - 1].id > id) i--; // aelteste zuerst; noch nicht gespeicherte bleiben hinten
  l.splice(i, 0, o);
}
// Was in B steht, (wieder) auf den Bildschirm holen: ein Eintrag oder ein Platz mit allem darin
function restore(t, id) {
  const b = B.get(t + ':' + id);
  if (!b || where(t, id).o) return;
  build(t, { id, ...b });
  if (t !== 'place') return;
  for (const [k, r] of B) {
    const [x, i, f] = k.split(':');
    if (LISTS[x] && r.p === id && !where(x, +i).o) build(x, { id: +i, ...r });
    else if (x === 'val' && +i === id) {
      const q = S.fields.find(q => q.id === +f);
      if (q) setVal(where('place', id).o, q, r);
    }
  }
  number(where('place', id).o);
}
// Eine Aenderung von anderswo. Was hier inzwischen selbst geaendert wurde, bleibt stehen (und klaert sich beim Speichern).
function applyEvent(e, who) {
  if (e.o === 'pref') {
    const k = 'pref:' + e.k,
      mine = e.k === 'learn' ? n01(S.learn) : S[e.k];
    if (same(mine, B.get(k)) || !B.has(k)) setPref(e.k, e.v);
    B.set(k, e.v);
    return;
  }
  if (e.o === 'val') {
    const k = `val:${e.p}:${e.f}`,
      c = S.cards.find(x => x.id === e.p),
      f = S.fields.find(x => x.id === e.f);
    if (c && f && enc(c.f[f.name]) === (B.get(k) || '')) setVal(c, f, e.v);
    else if (c && f && enc(c.f[f.name]) !== e.v && !OLD.has(k + '|')) contest(k, '', B.get(k) || '');
    B.set(k, e.v);
    return;
  }
  if (e.o === 'reload') return void (needLoad = true);
  const id = e.id ?? e.row.id,
    key = e.t + ':' + id;
  if (e.o === 'add') {
    if (B.has(key)) return;
    TRASH.delete(key);
    B.set(key, strip(e.row));
    if (!where(e.t, id).o) build(e.t, e.row);
    if (e.t === 'file') {
      const c = S.cards.find(x => x.id === e.row.p);
      if (c) number(c);
    }
    return;
  }
  if (e.o === 'del') {
    const w = where(e.t, id);
    if (w.o && who) {
      if (e.t === 'place' && open === id) toast(`${who} hat diesen Platz gelöscht.`);
      else if (edit?.id === id) toast(`${who} hat diesen Eintrag gelöscht.`);
    }
    toTrash(e.t, id);
    drop(e.t, id);
    return;
  }
  const b = B.get(key);
  if (!b) return void (needLoad = true);
  const mine = where(e.t, id).o && nowRow(e.t, where(e.t, id));
  for (const f in e.c) {
    // hier gerade auch geaendert und noch nicht abgeschickt: beide Fassungen sollen bleiben
    if (mine && f in mine && !['at', 'pos', 'plan'].includes(f) && !same(mine[f], b[f]) && !same(mine[f], e.c[f]) && !OLD.has(key + '|' + f))
      contest(key, f, b[f]);
    put(e.t, id, f, e.c[f], f === 'pos' || f === 'plan' ? undefined : b[f]);
    b[f] = e.c[f];
  }
  if (e.t === 'file') {
    const w = where('file', id);
    if (w.c) number(w.c);
  }
  if (e.c.at) lastAt = Math.max(lastAt, e.c.at);
}

/* ---------- Eingang vom WebSocket, streng der Reihe nach ---------- */
const inbox = new Map();
let gapT = 0;
function receive(p) {
  if (p.rev <= rev || p.by === TAB) return;
  inbox.set(p.rev, p);
  drain();
}
function drain() {
  if (loading || inflight) return; // erst die eigene Antwort einarbeiten
  let hit = false;
  while (inbox.has(rev + 1)) {
    const p = inbox.get(++rev);
    inbox.delete(rev);
    if (p) {
      p.ev.forEach(e => applyEvent(e, p.user));
      hit = true;
    }
  }
  for (const r of inbox.keys()) if (r <= rev) inbox.delete(r);
  if (hit) {
    settleOrder();
    redrawSoon();
    keepSoon();
  }
  if (needLoad) return void load();
  clearTimeout(gapT);
  if (inbox.size) gapT = setTimeout(load, 1200); // eine Nummer fehlt und kommt nicht mehr
}
// Kompletter Stand: beim Start, nach Funkloechern und wenn eine Nummer fehlt. Gleicher Weg wie einzelne Aenderungen.
function load(force) {
  if (loading) return loading;
  if (inflight || (ready && !force && (QUEUE.length || diff().length))) {
    needLoad = true;
    commit();
    return Promise.resolve();
  }
  needLoad = false;
  return (loading = (async () => {
    try {
      const s = await call('state'),
        seen = new Set(),
        first = !ready,
        ev = [];
      for (const k in s.pref) if (!same(B.get('pref:' + k), s.pref[k])) ev.push({ o: 'pref', k, v: s.pref[k] });
      for (const t of ORDER.slice(1, -1))
        for (const r of s[t]) {
          const key = t + ':' + r.id,
            b = B.get(key);
          seen.add(key);
          if (!b) {
            ev.push({ o: 'add', t, row: r });
            continue;
          }
          const c = {};
          for (const k in strip(r)) if (!same(b[k], r[k])) c[k] = r[k];
          if (Object.keys(c).length) ev.push({ o: 'set', t, id: r.id, c });
        }
      const v = new Map(s.val.map(x => [`val:${x.p}:${x.f}`, x]));
      for (const [k, x] of v) if (B.get(k) !== x.v) ev.push({ o: 'val', ...x });
      for (const [k, b] of B) {
        const [t, a, f] = k.split(':');
        if (t === 'val') {
          if (b && !v.has(k)) ev.push({ o: 'val', p: +a, f: +f, v: '' });
        } else if (t !== 'pref' && !seen.has(k)) ev.push({ o: 'del', t, id: +a });
      }
      ev.forEach(e => applyEvent(e));
      needLoad = false;
      settleOrder();
      rev = s.rev;
      MAIL.template = s.mail.template;
      MAIL.link = s.mail.link;
      SYNC = s.sync || null;
      newVersion(s.version);
      S.cards.forEach(number);
      ready = true;
      heard();
      keepSoon();
      if (first)
        for (const c of S.cards) {
          const b = B.get('place:' + c.id);
          if (!b.plan?.events && planRow(c).events)
            queueMicrotask(() => {
              inflight || commit();
            });
        }
      if (first || ev.length) redrawSoon();
    } catch (e) {
      if (!ready) throw e;
      needLoad = true;
      netState(1);
      setTimeout(() => {
        if (needLoad) load();
      }, 4000);
    } finally {
      loading = null;
    }
    if (ready) {
      drain();
      save(0);
    }
  })());
}
async function check() {
  try {
    const r = await call('rev');
    heard();
    if (r.version !== VERSION) newVersion(r.version);
    if (r.rev !== rev && !inflight && !loading && !inbox.size) load();
  } catch (e) {
    if (!(e instanceof ApiError) || e.status >= 500) netState(1);
  }
}

let ws = null,
  wsTry = 0;
const VIEWERS = new Map();
async function connect() {
  try {
    const { token } = await call('ws_token'),
      s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    s.onopen = () => s.send(JSON.stringify({ type: 'hello', token }));
    s.onmessage = m => {
      let d;
      try {
        d = JSON.parse(m.data);
      } catch {
        return;
      }
      if (d.type === 'hello_ok') {
        ws = s;
        wsTry = 0;
        VIEWERS.clear();
        d.views.forEach(v => VIEWERS.set(v.conn, v));
        drawViewers();
        sendView();
        check();
      } // waehrend der Trennung kann etwas passiert sein
      else if (d.type === 'ops') receive(d.payload);
      else if (d.type === 'view') {
        d.place ? VIEWERS.set(d.conn, d) : VIEWERS.delete(d.conn);
        drawViewers();
      } else if (d.type === 'settings') {
        if ('value' in d.payload) MAIL[d.payload.field === 'mailLink' ? 'link' : 'template'] = d.payload.value;
        else if (SYNC) needLoad = true;
        if (needLoad) load();
      }
    };
    s.onclose = () => {
      if (ws === s) ws = null;
      VIEWERS.clear();
      drawViewers();
      setTimeout(connect, Math.min(20000, 800 * 2 ** wsTry++));
    };
  } catch {
    setTimeout(connect, Math.min(20000, 800 * 2 ** wsTry++));
  }
}
const sendView = () => {
  try {
    ws?.send(JSON.stringify({ type: 'view', place: open > 0 ? open : 0 }));
  } catch {}
};
setInterval(() => {
  if (ready && !ws && !document.hidden) check();
}, 20000); // ohne WebSocket wenigstens regelmaessig nachsehen
document.addEventListener('visibilitychange', () => {
  if (ready && !document.hidden) check();
});
addEventListener('online', () => {
  if (ready) check();
});

/* ---------- Neu zeichnen, ohne jemandem ins Tippen zu fahren ---------- */
const uiBusy = () => !!(edit || fe || dr?.on || document.activeElement?.closest?.('#fields,#sp,#f-loc'));
function redrawSoon() {
  if (uiBusy()) return void (later = true);
  later = false;
  const el = document.activeElement,
    row = el?.closest('.row,[data-card],[data-city]'),
    d = row?.dataset,
    at =
      d &&
      (d.id
        ? `.row[data-k="${d.k}"][data-id="${CSS.escape(d.id)}"]`
        : d.card
          ? `#${view} [data-card="${d.card}"]`
          : `[data-city="${CSS.escape(d.city)}"][data-col="${d.col}"]`);
  draw();
  if (open && card()) drawStat();
  if ($('fields').open) drawDefs();
  if (at && !el.isConnected)
    (document.querySelector(at + (row === el ? '' : ' .' + el.classList[0])) || document.querySelector(at))?.focus({ preventScroll: true }); // Tastatur bleibt, wo sie war
}
setInterval(() => {
  if (later && !uiBusy()) redrawSoon();
}, 700);
for (const e of ['click', 'change', 'focusout', 'keyup', 'pointerup']) document.addEventListener(e, () => save(120)); // faengt alles auf, was nicht neu zeichnet
document.addEventListener('input', () => save(700));
addEventListener('beforeunload', e => {
  if (ready && !kept && (inflight || diff().length)) e.preventDefault();
});
const heard = () => {
  seen = Date.now();
  netState(0);
};
// Was noch auf den Server wartet; das reine "zuletzt bearbeitet" eines Platzes zaehlt nicht als Aenderung
const waiting = () => (ready ? diff().filter(o => !(o.o === 'set' && Object.keys(o.c).every(k => k === 'at' || k === 'plan'))).length + UPS.size : 0);
let offline = false;
function netState(bad) {
  const n = $('net');
  offline = !!bad;
  if (!bad) return void (n.hidden = true);
  const w = waiting();
  n.hidden = false;
  n.innerHTML = `<b>Offline</b> ${seen ? 'Stand ' + shortTime(seen) : ''}${w ? ` · ${w} ${w === 1 ? 'Änderung wartet' : 'Änderungen warten'}` : ''}`;
}
// "heute 7:24", "gestern 18:05", "28.12. 9:10"
const shortTime = ts => {
  const d = new Date(ts),
    n = Math.round((day(ymd(new Date())) - day(ymd(d))) / 864e5);
  return `${n === 0 ? 'heute' : n === 1 ? 'gestern' : dmy(ymd(d)).slice(0, n < 300 ? 6 : 10)} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/* ---------- Dateien ---------- */
// Noch nicht angekommene Dateien liegen samt Inhalt auf dem Geraet und werden nachgereicht
const UPS = new Map();
function upload(c, f, blob, key = `${TAB}:${f.id}`) {
  UPS.set(key, { c, f });
  keepUpload(key, { p: c.id, f: { ...f }, blob, user: me.username });
  const done = () => {
    UPS.delete(key);
    dropUpload(key);
  };
  const go = () => {
    if (c.id < 0) return void setTimeout(go, 200); // der Platz selbst ist noch unterwegs
    const x = new XMLHttpRequest(),
      d = new FormData();
    d.append('p', c.id);
    d.append('key', key);
    d.append('name', f.name);
    d.append('tags', JSON.stringify(f.tags));
    d.append('by', TAB);
    d.append('file', blob, blob.name);
    const again = () => {
      netState(1);
      setTimeout(go, 6000);
    };
    const fail = t => {
      done();
      const l = c.files,
        i = l.indexOf(f);
      if (i >= 0) l.splice(i, 1);
      if (edit?.id === f.id) edit = null;
      draw();
      toast(`„${blob.name}“ wurde nicht hochgeladen: ${t}`);
    };
    x.open('POST', 'api.php?action=upload_file');
    x.setRequestHeader('X-CSRF-Token', me.csrf);
    x.upload.onprogress = e => {
      f.up = Math.max(1, Math.round((e.loaded / e.total) * 100));
      const b = document.querySelector(`[data-up="${f.id}"]`);
      if (b) b.style.width = f.up + '%';
    };
    x.onload = () => {
      let j = null;
      try {
        j = JSON.parse(x.responseText);
      } catch {}
      if (!j || x.status >= 500) return again();
      if (x.status === 401) return void askLogin().then(go);
      if (x.status === 403 && j.csrf) return void call('rev').then(freshMe).then(go, again);
      if (x.status !== 200) return fail(j.error || 'Fehler ' + x.status);
      done();
      const old = f.id;
      B.set('file:' + j.row.id, strip(j.row));
      delete f.up;
      f.ext = j.row.ext;
      remap(old, j.row.id);
      inbox.set(j.rev, null);
      drain();
      redrawSoon();
      save(0);
    };
    x.onerror = again;
    x.send(d);
  };
  go();
}
