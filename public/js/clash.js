'use strict';
/* Zwei Fassungen: Haben zwei Personen dasselbe Feld geaendert, bleiben beide mit Name und Uhrzeit stehen, bis jemand antippt, was gilt. */
const KIND = { task: 'Aufgabe', event: 'Termin', show: 'Vorstellung', person: 'Kontakt', file: 'Datei', place: 'Platz' },
  WHAT = {
    ...{
      text: 'Text',
      title: 'Titel',
      name: 'Name',
      date: 'Datum',
      end: 'Ende',
      from: 'Uhrzeit',
      to: 'Uhrzeit bis',
      bis: 'Frist',
      done: 'Haken',
      cat: 'Kategorie',
    },
    ...{
      note: 'Notiz',
      anrede: 'Anrede',
      org: 'Firma / Behörde',
      role: 'Position',
      job: 'Zuständig für',
      tel: 'Telefon',
      mail: 'E-Mail',
      main: 'Hauptkontakt',
    },
    ...{ tags: 'Stand', city: 'Stadt', place: 'Platz', col: 'Spalte' },
  };
const clField = f => (/^v\d+$/.test(f) ? S.fields.find(x => x.id === +f.slice(1)) : null);
function clNow(c, t, i, f) {
  const w = where(t, i);
  if (!w.o) return undefined;
  if (f === 'del') return 'edit';
  if (/^v\d+$/.test(f)) return clField(f) && enc(c.f[clField(f).name]);
  return nowRow(t, w)[f];
}
// Die Streitfaelle einer Karte, je Feld zusammengefasst; was es nicht mehr gibt, faellt weg
function clashes(c) {
  const g = new Map();
  c.clashes.forEach(x => {
    const now = clNow(c, x.t, x.i, x.f);
    if (now === undefined) return;
    const k = `${x.t}:${x.i}:${x.f}`,
      e = g.get(k) || { t: x.t, i: x.i, f: x.f, now, l: [] };
    [x.a, x.b].forEach(o => {
      if (!e.l.some(y => same(y.v, o.v))) e.l.push(o);
    });
    g.set(k, e);
  });
  return [...g.values()].map(e => {
    if (!e.l.some(o => same(o.v, e.now))) e.l.push({ v: e.now, who: '', at: 0 });
    e.l.sort((a, b) => (a.at || Infinity) - (b.at || Infinity));
    return e;
  });
}
const clItem = (t, i) => {
  const o = where(t, i).o;
  return t === 'person'
    ? [o.anrede, o.name].filter(Boolean).join(' ') || o.org || o.role || 'ohne Namen'
    : t === 'show'
      ? showDay(o)
      : o.text || o.title || o.name;
};
function clVal(t, f, v) {
  const q = clField(f);
  if (q) return v === '' ? '' : fmt(q.type, dec(q.type, v)) || v;
  if (f === 'col') return COLS.find(c => c[3] === v)?.[0] || '';
  if (f === 'cat') return v === null ? 'automatisch' : v ? S.cats.find(k => k.id === v)?.n || '' : 'keine';
  if (f === 'done') return v ? 'erledigt' : 'offen';
  if (f === 'main' || f === 'bis') return v ? 'Ja' : 'Nein';
  if (f === 'date' || f === 'end') return v ? nice(v) : '';
  return Array.isArray(v) ? v.join(', ') : String(v ?? '');
}
const by = o => (o.at ? `${esc(o.who || 'jemand')}, ${shortTime(o.at)} Uhr` : 'aktueller Stand');
function drawClash(c) {
  const l = clashes(c);
  $('cx').innerHTML = l
    .map((e, n) => {
      const thing = e.t === 'place' ? '' : `${KIND[e.t]} „${esc(clItem(e.t, e.i))}“`,
        head =
          e.f === 'del'
            ? `${thing || 'Dieser Platz'}: gelöscht oder behalten?`
            : `${esc(clField(e.f)?.name || WHAT[e.f] || e.f)}${thing ? ' bei ' + thing : ''}`;
      return `<section class="cx" data-cx="${n}"><h3>${head} <span>${e.f === 'del' ? 'Bitte entscheiden' : 'Zwei Fassungen, antippen was gilt'}</span></h3><div>${e.l
        .map((o, i) => {
          const txt = e.f === 'del' ? (o.v === 'del' ? 'Löschen' : 'Behalten') : clVal(e.t, e.f, o.v);
          return `<button data-cv="${i}" aria-pressed="${same(o.v, e.now)}"><b>${esc(txt) || '<i>leer</i>'}</b><small>${e.f === 'del' && o.at ? (o.v === 'del' ? 'gelöscht von ' : 'geändert von ') : ''}${by(o)}${same(o.v, e.now) && e.f !== 'del' ? ' · steht gerade da' : ''}</small></button>`;
        })
        .join('')}</div></section>`;
    })
    .join('');
  drawClash.l = l;
}
// Zeilen, an denen noch etwas zu entscheiden ist, am Rand markieren
function markClash(c) {
  document.querySelectorAll('#card .cx2').forEach(x => x.classList.remove('cx2'));
  clashes(c).forEach(e => {
    const k = e.t === 'place' ? 'fields' : LISTS[e.t],
      id = e.t === 'place' ? clField(e.f)?.name : e.i;
    if (id === undefined) return;
    document
      .querySelectorAll(`#card .row[data-k="${k}"][data-id="${CSS.escape(id)}"],#ov [data-go="${k}"][data-gid="${CSS.escape(id)}"]`)
      .forEach(x => x.classList.add('cx2'));
  });
}
function decide(c, t, i, f, v) {
  const l = c.clashes.filter(x => x.t === t && x.i === i && x.f === f),
    old = clNow(c, t, i, f),
    set = x => {
      if (f === 'del') return;
      if (clField(f)) setVal(c, clField(f), x);
      else put(t, i, f, x);
    };
  c.clashes = c.clashes.filter(x => !l.includes(x));
  let w = null,
    at = 0;
  if (f === 'del' && v === 'del') {
    w = where(t, i);
    at = w.l.indexOf(w.o);
    if (t === 'place') $('card').close();
    w.l.splice(at, 1);
  } else if (!same(old, v)) set(v);
  if (t !== 'place' || !w) touch(c);
  draw();
  if (open && card()) drawStat();
  toast(f === 'del' ? (v === 'del' ? 'Gelöscht' : 'Bleibt da') : 'Entschieden', () => {
    if (w) w.l.splice(at, 0, w.o);
    else set(old);
    c.clashes.push(...l);
    draw();
  });
}
$('cx').onclick = e => {
  const b = e.target.closest('[data-cv]');
  if (!b) return;
  e.stopPropagation();
  const x = drawClash.l[b.closest('[data-cx]').dataset.cx];
  if (edit?.id === x.i) edit = null;
  decide(card(), x.t, x.i, x.f, x.l[b.dataset.cv].v);
};
// Oben in der Leiste: fuehrt der Reihe nach zu allem, was noch offen ist
const clCards = () => S.cards.filter(c => c.clashes.length && clashes(c).length);
function clashPill() {
  const n = clCards().reduce((a, c) => a + clashes(c).length, 0);
  $('b-cx').hidden = !n;
  $('b-cx').textContent = `${n} zu klären`;
}
$('b-cx').onclick = () => {
  const l = clCards();
  if (l.length) openCard(l[0].id);
};
