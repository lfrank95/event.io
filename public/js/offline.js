'use strict';
/* Ohne Server weiterarbeiten: Der letzte Stand, alles noch nicht Abgeschickte und ausgewaehlte Dateien liegen auf dem Geraet.
   Geht nur ueber https (Vorgabe der Browser). Zugangsdaten fuer Mail und DAV werden nie mitgenommen. */
const CAN = isSecureContext && 'serviceWorker' in navigator && 'locks' in navigator && 'indexedDB' in window;
const offOn = () => CAN && LS.get('offline', true) !== false;
let kept = false, // liegt alles Ungespeicherte sicher auf dem Geraet?
  dbP = null,
  keepT = 0;
const QUEUE = []; // Pakete vom letzten Mal, die noch raus muessen

/* ---------- Ablage ---------- */
const idb = () =>
  (dbP ??= new Promise((ok, no) => {
    const r = indexedDB.open('eventorg', 1);
    r.onupgradeneeded = () => ['kv', 'ups'].forEach(s => r.result.createObjectStore(s));
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
// f bekommt die Tabelle und gibt eine Anfrage zurueck; fertig ist es erst, wenn wirklich geschrieben ist
const store = async (s, mode, f) => {
  const t = (await idb()).transaction(s, mode, { durability: 'strict' }),
    r = f(t.objectStore(s));
  return new Promise((ok, no) => {
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
};
if (CAN) navigator.locks.request('tab:' + TAB, () => new Promise(() => {})); // solange dieses Fenster lebt, fasst kein anderes seine Pakete an

function keepSoon() {
  if (!ready || !offOn()) return;
  if (offline) netState(1);
  kept = false;
  clearTimeout(keepT);
  keepT = setTimeout(keepNow, 250);
}
async function keepNow() {
  if (!ready || !me || !offOn()) return;
  clearTimeout(keepT);
  const ops = clockIn(diff()).map(o => (o.o === 'back' ? { ...o, d: rows().get(o.t + ':' + o.id) } : o)),
    q = [...(inflight ? [inflight] : []), ...QUEUE],
    snap = { me: { ...me, csrf: '' }, rows: [...B], rev, mail: { ...MAIL }, version: VERSION, seen };
  try {
    await store('kv', 'readwrite', s => {
      s.put(snap, 'snap');
      return ops.length || q.length ? s.put({ user: me.username, ops, q }, 'pend:' + TAB) : s.delete('pend:' + TAB);
    });
    kept = true;
  } catch (e) {
    console.warn('Offline-Kopie nicht geschrieben', e);
  }
  syncFilesSoon();
}
addEventListener('pagehide', () => void keepNow());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) keepNow();
});
const keepUpload = (key, rec) => {
    if (offOn()) store('ups', 'readwrite', s => s.put(rec, key)).catch(() => {});
  },
  // der Platz hat jetzt seine echte Nummer
  keepUploadPlace = async (key, p) => {
    if (!offOn()) return;
    const u = await store('ups', 'readonly', s => s.get(key));
    if (u) keepUpload(key, { ...u, p });
  },
  dropUpload = key => {
    if (CAN) store('ups', 'readwrite', s => s.delete(key)).catch(() => {});
  };
// Abmelden, gesperrt, anderer Benutzer: nichts zuruecklassen
async function wipe() {
  if (!CAN) return;
  ready = false;
  clearTimeout(keepT);
  try {
    await store('kv', 'readwrite', s => s.clear());
    await store('ups', 'readwrite', s => s.clear());
    await caches.delete('files');
  } catch {}
}

// Abgemeldet vom Server: weil es den Zugang nicht mehr gibt? Dann alles vom Geraet nehmen
async function checkGone() {
  if (!me?.tag) return;
  const j = await (await fetch('me.php?u=' + me.tag, { cache: 'no-store' })).json().catch(() => ({}));
  if (!j.gone) return;
  await wipe();
  location.reload();
  await new Promise(() => {});
}

/* ---------- Start vom Geraet ---------- */
async function fromDevice() {
  if (!offOn()) return false;
  try {
    const snap = await store('kv', 'readonly', s => s.get('snap'));
    if (!snap?.rows) return false;
    me = snap.me;
    rev = snap.rev;
    seen = snap.seen;
    VERSION = snap.version;
    Object.assign(MAIL, snap.mail);
    const rank = k => ORDER.indexOf(k.split(':')[0]);
    for (const [k, r] of snap.rows.sort((a, b) => rank(a[0]) - rank(b[0]) || (a[1]?.pos ?? 0) - (b[1]?.pos ?? 0))) {
      const [t, id, f] = k.split(':');
      B.set(k, r);
      if (t === 'pref') setPref(id, r);
      else if (t === 'val') {
        const c = S.cards.find(c => c.id === +id),
          q = S.fields.find(q => q.id === +f);
        if (c && q) setVal(c, q, r);
      } else build(t, { id: +id, ...r });
    }
    arrange.col = arrange.field = false;
    S.cards.forEach(c => {
      number(c);
      lastAt = Math.max(lastAt, c.at);
    });
    await adopt();
    ready = true;
    return true;
  } catch (e) {
    console.warn('Offline-Kopie nicht lesbar', e);
    return false;
  }
}
// Was beim letzten Mal nicht mehr rausging, wieder uebernehmen
async function adopt() {
  const live = new Set((await navigator.locks.query()).held.map(l => l.name.slice(4))),
    all = await (async () => {
      const keys = await store('kv', 'readonly', s => s.getAllKeys());
      return Promise.all(keys.filter(k => String(k).startsWith('pend:')).map(async k => [k, await store('kv', 'readonly', s => s.get(k))]));
    })(),
    mine = all.filter(([k, p]) => p.user === me.username && (!live.has(k.slice(5)) || k === 'pend:' + TAB));
  for (const [, p] of mine) {
    const lost = [];
    [...p.q.flatMap(b => b.ops), ...p.ops].forEach(o => apply(o) || lost.push(o));
    QUEUE.push(...p.q);
    // der Eintrag ist inzwischen geloescht: trotzdem schicken, der Server holt ihn zurueck und fragt nach
    const own = lost.filter(o => p.ops.includes(o));
    if (own.length) {
      QUEUE.push({ bid: `${TAB}:x${QUEUE.length}`, ops: own });
      needLoad = true;
    }
  }
  if (mine.length) {
    ready = true;
    await keepNow();
    await store('kv', 'readwrite', s => mine.forEach(([k]) => k !== 'pend:' + TAB && s.delete(k)));
  }
  const ups = await store('ups', 'readonly', s => s.getAllKeys());
  for (const key of ups) {
    const u = await store('ups', 'readonly', s => s.get(key)),
      c = u && S.cards.find(c => c.id === u.p);
    if (!c || u.user !== me.username || live.has(String(key).split(':')[0])) continue;
    const f = { ...u.f, id: newId(), up: 1 };
    c.files.push(f);
    number(c);
    upload(c, f, u.blob, key);
  }
}
// Einen gespeicherten Schritt auf dem Bildschirm nachholen; false = dazu gibt es nichts mehr
function apply(o) {
  opKeys(o).forEach(([k, f, v]) => TYPED.set(k, { j: JSON.stringify(v ?? null), at: typeof o.w === 'object' ? (o.w[f] ?? Date.now()) : (o.w ?? Date.now()) }));
  if (o.o === 'pref') setPref(o.k, o.new);
  else if (o.o === 'val') {
    const c = S.cards.find(c => c.id === o.p),
      f = S.fields.find(f => f.id === o.f),
      k = `val:${o.p}:${o.f}`;
    if (!c || !f) return false;
    setVal(c, f, o.new);
    if ((B.get(k) || '') !== o.old) OLD.set(k + '|', o.old);
  } else if (o.o === 'add' || o.o === 'back') {
    if (where(o.t, o.id).o) return true;
    if (o.d?.p !== undefined && !S.cards.some(c => c.id === o.d.p)) return false;
    if (o.d) build(o.t, { id: o.id, ...o.d });
  } else if (o.o === 'del') drop(o.t, o.id);
  else if (o.o === 'set') {
    const b = B.get(`${o.t}:${o.id}`);
    if (!where(o.t, o.id).o) return !Object.keys(o.c).some(f => f !== 'at' && f !== 'plan');
    for (const f in o.c) {
      if (f === 'pos') continue; // Reihenfolge von Spalten und Feldern: nicht der Rede wert
      put(o.t, o.id, f, o.c[f][1]);
      if (b && f !== 'at' && f !== 'plan' && !same(b[f], o.c[f][0])) OLD.set(`${o.t}:${o.id}|${f}`, o.c[f][0]);
    }
  }
  return true;
}

/* ---------- Oberflaeche auf dem Geraet, Updates ---------- */
let reg = null,
  installEv = null;
const reloadIdle = () => {
  const t = setInterval(() => {
    if (open || uiBusy() || inflight || document.querySelector('dialog[open]') || (ready && diff().length)) return;
    clearInterval(t);
    location.reload();
  }, 700);
};
function newVersion(v) {
  if (VERSION && v !== VERSION) reg ? reg.update().catch(() => {}) : reloadIdle();
  VERSION = v;
}
if (isSecureContext && 'serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker
    .register('sw.php')
    .then(r => (reg = r))
    .catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => had && reloadIdle());
}
addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installEv = e;
  if (view === 'settings' && sec === 'offline') drawSets();
});

/* ---------- Dateien mitnehmen ---------- */
const fileUrl = id => new URL(`api.php?action=download_file&inline=1&id=${id}`, location.href).href;
const takeCol = c => (LS.get('takeCols', null) ?? COLS.filter(x => /zugesagt/i.test(x[0])).map(x => x[3])).includes(COLS[c.col]?.[3]),
  pinned = c => LS.get('pins', []).includes(c.id),
  takes = c => offOn() && c.id > 0 && (takeCol(c) || pinned(c)),
  pinBtn = c =>
    !offOn() || c.id < 0 || !c.files.length
      ? ''
      : takeCol(c)
        ? '<span>offline dabei</span>'
        : `<button class="flat small" data-pin aria-pressed="${pinned(c)}">${pinned(c) ? '✓ offline dabei' : 'Offline behalten'}</button>`;
function togglePin(c) {
  const l = LS.get('pins', []);
  LS.set('pins', pinned(c) ? l.filter(x => x !== c.id) : [...l, c.id]);
  toast(pinned(c) ? 'Die Dateien liegen gleich auch auf diesem Gerät' : 'Die Dateien werden von diesem Gerät entfernt');
  syncFilesSoon();
}
let filesT = 0,
  filesBusy = false;
const syncFilesSoon = () => {
  clearTimeout(filesT);
  filesT = setTimeout(syncFiles, 2500);
};
const wanted = () => new Map(S.cards.filter(takes).flatMap(c => c.files.filter(f => f.id > 0 && !f.up).map(f => [fileUrl(f.id), f.name + '|' + f.tags])));
async function syncFiles() {
  if (filesBusy || !CAN || !ready || offline || !me?.csrf) return;
  filesBusy = true;
  try {
    const c = await caches.open('files'),
      want = wanted(),
      names = LS.get('fileNames', {});
    for (const r of await c.keys())
      if (!want.has(r.url)) {
        await c.delete(r);
        delete names[r.url];
      }
    for (const [url, n] of want) {
      if (names[url] === n && (await c.match(url))) continue;
      const r = await fetch(url, { credentials: 'same-origin' });
      if (r.status >= 500) break;
      if (!r.ok || r.headers.get('Content-Type')?.includes('json')) continue;
      await c.put(url, r);
      names[url] = n;
      LS.set('fileNames', names);
      offlineInfo();
    }
    LS.set('fileNames', names);
  } catch {
  } finally {
    filesBusy = false;
    offlineInfo();
  }
}

/* ---------- Einstellungen ---------- */
function offlineHtml() {
  if (!CAN)
    return `<p>Offline geht nur, wenn du event.org über eine Adresse mit <b>https://</b> öffnest, also über deine Internet-Adresse statt über die im Heimnetz. Das schreiben die Browser so vor.</p>`;
  const app = matchMedia('(display-mode: standalone)').matches;
  return `<p class="dim">Dieses Gerät merkt sich den letzten Stand. Ist der Server aus, kannst du trotzdem alles nachsehen und eintragen, und es wird später nachgereicht. Vor dem Abbauen am besten einmal kurz öffnen.</p>
  ${app ? '' : installEv ? '<button class="go" data-off="install">App installieren</button>' : '<p>Installieren: im Menü des Browsers „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.</p>'}
  <label class="tgl"><span><b>Auf diesem Gerät offline verfügbar</b><small>Nur auf eigenen Geräten mit Displaysperre einschalten</small></span><input type="checkbox" role="switch" id="off-on" ${offOn() ? 'checked' : ''}></label>
  ${offOn() ? `<h3>Dateien mitnehmen</h3><p class="dim">Von allen Plätzen in diesen Spalten. Bei anderen Plätzen geht es einzeln mit „Offline behalten“ über den Dateien.</p><div class="chf">${COLS.map(c => `<button class="tg zu" data-take="${c[3]}" aria-pressed="${takeCol({ col: COLS.indexOf(c) })}">${esc(c[0])}</button>`).join('')}</div><p class="st" id="off-st"></p>` : ''}`;
}
async function offlineInfo() {
  if (view !== 'settings' || sec !== 'offline' || !$('off-st')) return;
  const w = wanted(),
    c = await caches.open('files'),
    n = (await c.keys()).filter(r => w.has(r.url)).length,
    mb = S.cards.filter(takes).reduce((a, c) => a + c.files.reduce((x, f) => x + (f.size || 0), 0), 0) / 1048576;
  status(
    'off-st',
    n === w.size,
    `${n} von ${w.size} Dateien auf dem Gerät (${mb.toFixed(1).replace('.', ',')} MB). Stand ${seen ? shortTime(seen) : 'noch keiner'}.`,
  );
}
$('sp').addEventListener('click', async e => {
  const t = e.target.closest('[data-take]');
  if (t) {
    const id = +t.dataset.take,
      l = COLS.filter(c => takeCol({ col: COLS.indexOf(c) })).map(c => c[3]);
    LS.set('takeCols', l.includes(id) ? l.filter(x => x !== id) : [...l, id]);
    drawSets();
    syncFilesSoon();
  } else if (e.target.closest('[data-off=install]')) {
    await installEv.prompt();
    installEv = null;
    drawSets();
  }
});
$('sp').addEventListener('change', async e => {
  if (e.target.id !== 'off-on') return;
  LS.set('offline', e.target.checked);
  if (e.target.checked) {
    navigator.storage?.persist?.();
    await keepNow();
  } else {
    await wipe();
    ready = true;
  }
  drawSets();
});
