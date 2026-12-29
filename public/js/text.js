'use strict';
/* Grundlagen, Datenmodell und alles, was getippten Text versteht: Datum, Kosten, Namen, Gross- und Kleinschreibung. */
const $ = i => document.getElementById(i),
  esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const COLS = []; // je Spalte: Name, Farbe, nicht im Kalender, ID, Kontakte nicht aufs Handy
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'],
  MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const p2 = n => String(n).padStart(2, '0'),
  ymd = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const off = n => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + n);
    return ymd(d);
  },
  day = s => new Date(s + 'T00:00:00');
const nice = s => {
  const d = day(s);
  return `${WD[d.getDay()]} ${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${d.getFullYear()}`;
};
const IC = {
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21z"/><circle cx="12" cy="9.500" r="2.300"/></svg>',
  tasks: '<svg viewBox="0 0 24 24"><path d="m4 7 2 2 3-4M4 16l2 2 3-4M13 7h7M13 16h7"/></svg>',
  dates: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  people:
    '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c.6-4 3.200-6 6.500-6s5.900 2 6.500 6M16 5a3.500 3.500 0 0 1 0 6.500M18 14.500c2 .8 3.200 2.700 3.500 5.500"/></svg>',
  shows: '<svg viewBox="0 0 24 24"><path d="M4 6h16v4a2 2 0 0 0 0 4v4H4v-4a2 2 0 0 0 0-4zM14 6v2.500M14 11v2M14 15.500V18"/></svg>',
  fields: '<svg viewBox="0 0 24 24"><path d="M17 6.500A7 7 0 1 0 17 17.500M3 10.500h9M3 13.500h9"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/></svg>',
  files: '<svg viewBox="0 0 24 24"><path d="M14 3H6v18h12V7zM14 3v4h4"/></svg>',
  box: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/></svg>',
  on: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8 12 3 3 5-6"/></svg>',
  tel: '<svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z"/></svg>',
};
const T = (text, done) => ({ id: newId(), text, done: !!done }),
  D = (title, date, from, to) => ({ id: newId(), title, date, from, to: to || '' }),
  P = (anrede, name, role, tel, mail, job, org) => ({
    id: newId(),
    anrede,
    name,
    org: org || '',
    role: role || '',
    tel: tel || '',
    mail: mail || '',
    job: job || '',
  });
const FD = (name, type, o = '') => ({
  name,
  type,
  always: o.includes('i'),
  board: o.includes('b'),
  head: o.includes('h'),
  sum: o.includes('s'),
  kind: '',
  k: '',
});
const LS = {
  get(k, d) {
    try {
      return JSON.parse(localStorage.getItem('eventorg-' + k)) ?? d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('eventorg-' + k, JSON.stringify(v));
    } catch {}
  },
};
// Alles, was die Oberflaeche zeigt. Gespeichert wird in store.js durch Vergleich mit dem Stand des Servers; sort und anim gelten nur auf diesem Geraet.
let S = {
  learn: true,
  hide: [],
  org: '',
  words: [],
  fields: [],
  terms: [],
  cats: [],
  cards: [],
  draft: null,
  sort: LS.get('sort', 'recent'),
  anim: LS.get('anim', true),
};
let open = null,
  edit = null,
  view = 'board',
  month = 0,
  toastT;
const isCity = c => c.kind === 'city',
  colOf = c => COLS[c.col]?.[1] || '#5a6475',
  titleOf = c => (isCity(c) ? `${c.city} (ganze Stadt)` : `${c.city} – ${c.place}`);
const card = () => S.cards.find(c => c.id === open);
// Jede inhaltliche Aenderung macht einen Platz zum neuesten seiner Spalte. Reines Ansehen zaehlt nicht.
let lastAt = 0;
const stamp = () => (lastAt = Math.max(Date.now(), lastAt + 1)),
  touch = c => {
    c.at = stamp();
  };
const de = (a, b) => a.localeCompare(b, 'de', { numeric: true });
// Gruppen einer Spalte. "Zuletzt bearbeitet": zeitlich sortiert, Neuestes unten; gleiche Stadt wird nur zusammengefasst,
// wenn die Plaetze direkt aufeinander folgen. "Stadt A-Z": jede Stadt einmal, Plaetze darin alphabetisch.
function groups(col) {
  const cs = S.cards.filter(c => c.col === col).sort(S.sort === 'abc' ? (a, b) => de(a.city, b.city) || de(a.place, b.place) : (a, b) => a.at - b.at),
    out = [];
  cs.forEach(c => {
    const g = out.at(-1);
    if (g && g.city === c.city) g.cards.push(c);
    else out.push({ city: c.city, cards: [c] });
  });
  return out;
}
function age(t) {
  const d = Math.round((day(off(0)) - day(ymd(new Date(t)))) / 864e5);
  return Date.now() - t < 6e4 ? 'gerade eben' : d <= 0 ? 'heute' : d === 1 ? 'gestern' : d < 31 ? `vor ${d} Tagen` : nice(ymd(new Date(t))).slice(3);
}

/* ---- Verstehen, was getippt wurde ---- */
// Vorschlaege: was schon benutzt wurde, haeufigstes zuerst, dann uebliche Werte
const ranked = (used, std = []) => {
  const n = {},
    key = {};
  std
    .concat(used)
    .filter(Boolean)
    .forEach(x => {
      const k = (key[x.toLowerCase()] ??= x);
      n[k] = (n[k] || 0) + 1;
    });
  return Object.keys(n).sort((a, b) => n[b] - n[a]);
};
const jobs = () => sug('jobs');
// Alle Vorschlaege stehen in S.terms: Begriff, Kuerzel, Orte. Dazu kommt, was in den Karten schon benutzt wurde.
const PLACES = () => [
  ['tasks', 'Aufgaben'],
  ['dates', 'Termine'],
  ['files', 'Dateien'],
  ['tags', 'Datei-Tags'],
  ['jobs', 'Zuständig für'],
  ['orgs', 'Firma / Behörde'],
  ...S.fields.filter(f => /text|info/.test(f.type)).map(f => ['f:' + f.name, f.name]),
];
const terms = k => (S.terms || []).filter(t => t.in.includes(k)),
  kzs = t => (t?.k || '').toLowerCase().split(/,\s*/).filter(Boolean),
  rx = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const USED = {
  tasks: () => S.cards.flatMap(c => c.tasks.map(t => t.text)),
  dates: () => S.cards.flatMap(c => c.dates.map(d => d.title)),
  files: () => S.cards.flatMap(c => c.files.map(f => f.name)),
  tags: () => S.cards.flatMap(c => c.files.flatMap(f => f.tags)).filter(t => !/^\d/.test(t)),
  orgs: () => S.cards.flatMap(c => c.people.map(p => p.org)),
  jobs: () => S.cards.flatMap(c => c.people.flatMap(p => (p.job || '').split(/,\s*/))),
};
const usedIn = k => {
  if (USED[k]) return USED[k]().filter(Boolean);
  const f = def(k.slice(2));
  if (!f) return [];
  return f.type === 'info'
    ? S.cards
        .flatMap(c => String(c.f[f.name] || '').split(/,(?!\d)\s*|\n|\s*\+\s*/))
        .filter(x => x && !/€|\d\.\d|\d+ (Tage|Wochen|Plakat|Vorstellung)|^[\d.,]+$/i.test(x))
    : S.cards.map(c => c.f[f.name]).filter(Boolean);
};
const hid = (k, x) => S.hide.includes(k + '|' + x.toLowerCase()),
  sug = k =>
    ranked(
      S.learn ? usedIn(k).filter(x => !hid(k, x)) : [],
      terms(k).map(t => t.t),
    );
// Kuerzel im Text ausschreiben: "plg abholen" -> "Plakatiergenehmigung abholen"
const ex = (t, k) =>
  terms(k)
    .filter(x => x.k)
    .reduce((a, x) => kzs(x).reduce((b, q) => b.replace(new RegExp('(?<![\\p{L}\\d])' + rx(q) + '(?![\\p{L}\\d])', 'giu'), x.t), a), t);
const shorts = l => [...S.terms.filter(t => t.t.toLowerCase() === l), ...S.fields.filter(f => f.name.toLowerCase() === l)].flatMap(kzs);
const vals = f => (f.type === 'bool' ? ['ja', 'nein'] : /text|info/.test(f.type) ? sug('f:' + f.name) : []);
// Woran man eine Firma oder Behoerde erkennt; "Amtsleiter" und "Filialleitung Kaufland" sind Positionen
const ORG =
    /(?<!\p{L})(?:gmbh|mbh|ag|kg|ohg|gbr|ug|e\.? ?k\.?|e\.? ?v\.?|stadt|stadtwerke|stadtverwaltung|gemeinde|markt|landkreis|kreis|landratsamt|rathaus|bauhof|feuerwehr|polizei|thw|drk|tüv|dekra|rewe|edeka|kaufland|lidl|aldi|penny|norma|obi|hornbach|bauhaus|toom|hagebau|globus|real|marktkauf|ikea|möbel)(?!\p{L})|\p{L}{3,}(?:amt|behörde|werke|verwaltung|verein|verband|verbände|betrieb|betriebe|marketing|gesellschaft|center|centrum|markt|messe)(?!\p{L})/iu,
  POST =
    /leit(?:er|ung)|chef|inhaber|meister|bearbeit|sekret|mitarbeit|geschäftsf|vorstand|vorsitz|assistent|beauftragt|verwalter(?!\p{L}|\S)|manager|direktor|prokurist/iu;
const isOrg = x => !/^(?:insgesamt|gesamt)$/i.test(x) && ((ORG.test(x) && !POST.test(x)) || USED.orgs().some(o => o && o.toLowerCase() === x.toLowerCase()));
function parsePerson(raw) {
  let t = raw.replace(/\r?\n/g, ', ');
  const o = { anrede: '', name: '', org: '', role: '', tel: '', mail: '' };
  t = t.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, m => {
    o.mail += (o.mail ? ', ' : '') + m;
    return '';
  });
  t = t.replace(/(tele)?fax\.?:?\s*\+?\d[\d\s\/()-]{5,}\d/gi, '');
  t = t.replace(/(tel(efon)?|mobil|handy|fon|phone)?\.?:?\s*(\+?\d[\d\s\/()-]{5,}\d)/gi, (m, a, b, n) => {
    o.tel += (o.tel ? ', ' : '') + n.trim();
    return '';
  });
  const part = t
    .split(/[,;|]/)
    .map(s => s.replace(/^(e-?mail|mail|web)\s*:?\s*$/i, '').trim())
    .filter(s => s && !/gr(ü|ue)(ß|ss)e|hochachtungsvoll|^www\.|^\d{5}\s|(stra(ß|ss)e|str\.|platz|weg)\s*\d+/i.test(s));
  let n = part.shift() || '';
  const a = n.match(/^(herr|frau)\s+/i);
  if (a) {
    o.anrede = a[1][0].toUpperCase() + a[1].slice(1).toLowerCase();
    n = n.slice(a[0].length);
  }
  // ohne Anrede kann vorn auch gleich die Firma stehen: "Stadtwerke Mainz, 06131 1" oder "Stadt Mainz, Max Bauer"
  const org = [];
  if (!a && n && !VORN.has(n.split(' ')[0].toLowerCase()) && isOrg(n)) {
    org.push(n);
    const i = part.findIndex(x => /^(?:herr|frau)\s/i.test(x) || VORN.has(x.split(' ')[0].toLowerCase()));
    n = i >= 0 ? part.splice(i, 1)[0] : '';
    const b = n.match(/^(herr|frau)\s+/i);
    if (b) {
      o.anrede = cap(b[1].toLowerCase());
      n = n.slice(b[0].length);
    }
  }
  o.name = n;
  const job = [];
  o.role =
    part.filter(x => {
      const m = x.match(/^(?:zuständig(?:keit)?\s*:?\s*(?:für\s+)?|für\s+)(.+)$/i),
        k = jobs().find(j => j.toLowerCase() === ex(x, 'jobs').toLowerCase());
      if (m || k) job.push(m ? m[1] : k);
      else if (isOrg(x)) org.push(x);
      else return true;
      return false;
    })[0] || '';
  o.job = tidy(job.map(x => ex(x, 'jobs')).join(', '));
  o.name = capName(o.name);
  o.role = tidy(o.role);
  o.org = orgName(org.join(', '));
  return o;
}
// bekannte Schreibweise uebernehmen, sonst Woerter gross und Rechtsformen richtig
function orgName(t) {
  t = (t || '').trim();
  const k = USED.orgs().find(o => o && o.toLowerCase() === t.toLowerCase());
  if (k) return k;
  t = t.replace(/(?<!\p{L})(?:rewe|edeka|obi|thw|drk|tüv|sv|tsv|fc|vfb|vfl|tv|sc)(?!\p{L})/giu, x => x.toUpperCase());
  return capName(t).replace(
    /(?<!\p{L})(gmbh|mbh|ag|kg|ohg|gbr|ug|co|e\.? ?v\.?|e\.? ?k\.?)(?![\p{L}])/giu,
    x =>
      ({ gmbh: 'GmbH', mbh: 'mbH', gbr: 'GbR', ohg: 'OHG', co: 'Co' })[x.toLowerCase()] ||
      (/^e/i.test(x) ? (/v/i.test(x) ? 'e. V.' : 'e. K.') : x.toUpperCase()),
  );
}
// Vorstellungen: "10.01. + 17.01. 15 Uhr", "17.01. 15 und 18 Uhr", "12.05.2024 ausverkauft", "Mai 2024", "2023"
const SHOW = /^(?:vorstellung(?:en)?|shows?|gastspiel)(?!\p{L})|(?:vorstellung|show)$/iu;
function parseShows(raw) {
  let t = ' ' + raw + ' ',
    items = [];
  const gs = findDates(t);
  if (gs.length) {
    items = gs.flatMap(g => g.items.map(o => ({ date: o.from, end: o.to || '' })));
    [...gs].reverse().forEach(g => (t = t.slice(0, g.i) + ' ' + t.slice(g.i + g.len)));
  } else {
    const spots = [...t.matchAll(new RegExp('(?<!\\p{L})(' + MON.join('|') + ')\\s+((?:19|20)\\d\\d)(?!\\d)', 'giu'))],
      ms = spots.length ? spots : [...t.matchAll(/(?<![\p{L}\d.,])()((?:19|20)\d\d)(?![\d.,:]|\s*(?:besucher|zuschauer|leute|karten|tickets|€|euro))/giu)];
    if (ms.length) {
      items = ms.map(m => {
        const y = +m[2],
          k = m[1] ? monNo(0, m[1]) : 0;
        return { date: `${y}-${p2(k || 1)}-01`, end: ymd(new Date(y, k || 12, 0)) };
      });
      ms.forEach(m => (t = t.replace(m[0], ' ')));
    } else {
      const d = parseDate(raw);
      if (d.own) return { items: [{ date: d.date, end: '', from: d.from, to: d.to }], note: showNote(d.title) };
    }
  }
  const H = '(\\d{1,2})(?:[:.](\\d{2}))?',
    at = (h, m) => (+h < 24 && +(m || 0) < 60 ? p2(h) + ':' + p2(m || 0) : '');
  let times = [],
    m =
      t.match(new RegExp('\\s(?:von\\s+)?' + H + '\\s*(?:-|–|bis)\\s*' + H + '\\s*(?:uhr|h)(?=[\\s,])', 'i')) ||
      t.match(/\s(\d{1,2}):(\d{2})\s*(?:-|–|bis)\s*(\d{1,2}):(\d{2})(?=[\s,])/);
  if (m) times = [[at(m[1], m[2]), at(m[3], m[4])]];
  else if (
    (m =
      t.match(new RegExp('\\s(?:um\\s+|jeweils\\s+)*' + H + '(?:\\s*(?:uhr)?\\s*(?:,|\\+|und|&|/)\\s*' + H + ')*\\s*(?:uhr|h)(?=[\\s,])', 'i')) ||
      t.match(/\s(?:um\s+)?\d{1,2}:\d{2}(?:\s*(?:,|\+|und|&|\/)\s*\d{1,2}:\d{2})*(?=[\s,])/i))
  )
    times = [...m[0].matchAll(new RegExp(H, 'g'))].map(x => [at(x[1], x[2]), '']);
  times = times.filter(x => x[0]);
  if (m && times.length) t = t.replace(m[0], ' ');
  if (!times.length) times = [['', '']];
  return {
    items: items.flatMap(o => (o.end ? [{ ...o, from: times[0][0], to: times[0][1] }] : times.map(([from, to]) => ({ ...o, from, to })))),
    note: showNote(t),
  };
}
const showNote = t =>
  tidy(
    t
      .replace(/(?<!\p{L})(?:\d+\s+)?(?:vorstellung(?:en)?|shows?|gastspiel|termin)(?!\p{L})/giu, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^(?:[\s,;:+–-]|(?:am|um|und|vom|ab|jeweils|(?:mo|di|mi|do|fr|sa|so)\.?)(?=\s|$))+|(?:[\s,;:+–-]|\s(?:am|um|im|und|vom|ab|jeweils))+$/gi, ''),
  );
// nur ungefaehr bekannt: ganzer Monat oder ganzes Jahr
const fuzzy = d => {
  if (!d.end || !d.date.endsWith('-01')) return '';
  const y = +d.date.slice(0, 4),
    m = +d.date.slice(5, 7);
  return d.end === ymd(new Date(y, m, 0)) ? `${MON[m - 1]} ${y}` : m === 1 && d.end === `${y}-12-31` ? String(y) : '';
};
const showDay = d => fuzzy(d) || nice(d.date) + (d.end ? ' bis ' + nice(d.end) : ''),
  firm = c => c.shows.filter(d => !fuzzy(d));
function parseDate(raw, strict) {
  let t = ' ' + raw + ' ',
    date = '',
    from = '',
    to = '';
  const now = new Date(),
    hm = (h, m) => (+h < 24 && +(m || 0) < 60 ? p2(h) + ':' + p2(m || 0) : '');
  const cut = (re, f) => {
    const m = t.match(re);
    if (!m) return false;
    const r = f(m);
    if (r === false) return false;
    t = t.replace(m[0], ' ');
    return true;
  };
  const g = findDates(t)[0];
  let items = [],
    bis = false;
  if (g) {
    items = g.items.map(o => ({ from: o.from, to: o.to || '' }));
    date = items[0].from;
    bis = /(?:^|\s)(?:bis(?:\s+zum)?|spätestens(?:\s+am)?)\s*$/i.test(t.slice(0, g.i));
    t =
      t
        .slice(0, g.i)
        .replace(
          /(?:^|\s)(?:am|ab|vom|bis(?:\s+zum)?|spätestens(?:\s+am)?|(?:mo|di|mi|do|fr|sa|so)\.?,?|(?:mon|diens|donners|frei|sams|sonn)tag,?|mittwoch,?)\s*$/i,
          ' ',
        ) +
      '  ' +
      t.slice(g.i + g.len);
  } else
    cut(/\s((?:bis|spätestens)\s+)?(heute|übermorgen|morgen)(?=\s)/i, m => {
      bis = !!m[1];
      date = off({ heute: 0, morgen: 1, übermorgen: 2 }[m[2].toLowerCase()]);
    }) ||
      cut(
        /\s((?:bis|spätestens)\s+)?(am\s+)?(nächste[nr]?\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|mo|di|mi|do|fr|sa|so)\.?(?=\s)(\s*(?:um\s+)?\d)?/i,
        m => {
          const kurz = m[4].length === 2;
          if (kurz && (strict || /^so$/i.test(m[4])) && !m[1] && !m[2] && !m[3] && !m[5]) return false;
          bis = !!m[1];
          const w = WD.findIndex(x => x.toLowerCase() === m[4].slice(0, 2).toLowerCase());
          date = off((w - now.getDay() + 7) % 7 || 7);
          m[0] = m[5] ? m[0].slice(0, -m[5].length) : m[0];
        },
      );
  const own = !!date;
  cut(/\s(?:von\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:-|–|bis)\s*(\d{1,2})(?::(\d{2}))?\s*(?:uhr)?(?=\s)/i, m => {
    from = hm(m[1], m[2]);
    to = hm(m[3], m[4]);
    if (!from || !to) return ((from = to = ''), false);
  }) ||
    cut(/\s(?:um\s+)?(\d{1,2})\.(\d{2})\s*uhr(?=\s)/i, m => {
      from = hm(m[1], m[2]);
      if (!from) return false;
    }) ||
    cut(/\s(?:um\s+)?(\d{1,2}):(\d{2})\s*(?:uhr)?(?=\s)/i, m => {
      from = hm(m[1], m[2]);
      if (!from) return false;
    }) ||
    cut(/\s(?:um\s+)?(\d{1,2})\s*(?:uhr|h)(?:\s*(\d{2}))?(?=\s)/i, m => {
      from = hm(m[1], m[2]);
      if (!from) return false;
    }) ||
    cut(/\sum\s+(\d{1,2})(?=\s)/i, m => {
      from = hm(m[1]);
      if (!from) return false;
    });
  if (!date && from && !strict) date = off(from > p2(now.getHours()) + ':' + p2(now.getMinutes()) ? 0 : 1);
  if (date && !items.length) items = [{ from: date, to: '' }];
  return {
    title:
      tidy(
        ex(
          t
            .replace(/\s+/g, ' ')
            .replace(/\s+([,;])/g, '$1')
            .trim()
            .replace(/^(?:am|um|bis|ab)\s|^[,;–-]\s*|[\s,;–-]+$|\s(?:am|um|bis|ab)$/gi, '')
            .trim(),
          strict ? 'tasks' : 'dates',
        ),
      ) || (strict ? '' : 'Termin'),
    date,
    from,
    to,
    items,
    bis,
    own,
  };
}
// Kosten und Zeitraeume aus freiem Text: "50 din a1 50 cent pro plakat pro tag 1.6. bis 14.6."
const DEP = /kaution|pfand/i,
  LBL = /\p{L}*(?:kaution|pfand|miete|gebühr|pauschale|kosten|anschluss|reinigung|genehmigung)\p{L}*/iu,
  MONEY = /miete|kosten|gebühr|preis|kaution|pacht|pauschale/i;
const cap = t => t && t[0].toUpperCase() + t.slice(1),
  r2 = n => Math.round(n * 100) / 100,
  dmy = d => d.split('-').reverse().join('.');
const DP = '(\\d{1,2})\\.\\s*(?:(\\d{1,2})(?!\\d)\\.?|(' + MON.join('|') + ')(?!\\p{L}))(?:\\s*((?:19|20)\\d\\d)(?!\\d)|(?<=\\.)(\\d\\d)(?![\\d.,]))?';
const RANGE = new RegExp(
    '(?<![\\p{L}\\d.,])(?:(?:vom|von|ab)\\s+)?(?:(?:mo|di|mi|do|fr|sa|so)\\.?,?\\s+)?(?:' +
      DP +
      '|(\\d{1,2})\\.?)\\s*(?:-|–|bis(?:\\s+zum)?)\\s*(?:(?:mo|di|mi|do|fr|sa|so)\\.?,?\\s+)?' +
      DP,
    'giu',
  ),
  ONE = new RegExp(
    '(?<![\\p{L}\\d.,])(\\d{1,2})\\.\\s*(?:(\\d{1,2})\\.|(' + MON.join('|') + ')(?!\\p{L}))(?:\\s*((?:19|20)\\d\\d)(?!\\d)|(?<=\\.)(\\d\\d)(?![\\d.,]))?',
    'giu',
  );
const mkDay = (y, m, d) => {
    const x = new Date(y, m - 1, d);
    return m >= 1 && m <= 12 && x.getMonth() === m - 1 ? ymd(x) : '';
  },
  monNo = (n, w) => (n ? +n : w ? MON.findIndex(x => x.toLowerCase() === w.toLowerCase()) + 1 : 0),
  yr = (a, b) => (a ? +a : b ? 2000 + +b : 0);
// alle Datumsangaben eines Textes; ohne Jahr gilt das naechste passende
// ohne Jahr: dieses Jahr, und wenn der Tag schon vorbei ist, das naechste (29.02.: das naechste Schaltjahr)
const nextYear = (m, d) => {
  const y = new Date().getFullYear();
  for (let i = 0; i < 9; i++) {
    const x = mkDay(y + i, m, d);
    if (x && x >= off(0)) return y + i;
  }
  return y;
};
function findDates(t) {
  const out = [];
  for (const m of t.matchAll(RANGE)) {
    const m2 = monNo(m[8], m[9]),
      m1 = m[1] ? monNo(m[2], m[3]) : m2,
      d1 = +(m[1] || m[6]),
      d2 = +m[7];
    let y1 = yr(m[4], m[5]),
      y2 = yr(m[10], m[11]);
    const over = m1 > m2 || (m1 === m2 && d1 > d2);
    if (!y2) y2 = y1 ? y1 + (over ? 1 : 0) : nextYear(m2, d2);
    if (!y1) y1 = y2 - (over ? 1 : 0);
    const a = mkDay(y1, m1, d1),
      b = mkDay(y2, m2, d2);
    if (!a || !b || a > b) continue;
    out.push({ i: m.index, len: m[0].length, from: a, to: b, days: Math.round((day(b) - day(a)) / 864e5) + 1 });
  }
  for (const m of t.matchAll(ONE)) {
    if (out.some(o => m.index < o.i + o.len && m.index + m[0].length > o.i)) continue;
    const mo = monNo(m[2], m[3]);
    let y = yr(m[4], m[5]);
    const auto = !y;
    if (!y) y = nextYear(mo, +m[1]);
    const a = mkDay(y, mo, +m[1]);
    if (a) out.push({ i: m.index, len: m[0].length, from: a, auto });
  }
  for (const m of t.matchAll(
    /(?<![\p{L}\d.,])(\d{1,2})\.(\d{1,2})(?![\d.,]*\d)(?!\.|\s*(?:€|eur|cents?|ct|netto|brutto|pro\s|je\s|\/|%|m²|qm|kw|uhr|x\s|h\s))/giu,
  )) {
    if (out.some(o => m.index < o.i + o.len && m.index + m[0].length > o.i)) continue;
    const y = nextYear(+m[2], +m[1]),
      a = mkDay(y, +m[2], +m[1]);
    if (a) out.push({ i: m.index, len: m[0].length, from: a, auto: true, weak: m[2].length < 2 });
  }
  out.sort((a, b) => a.i - b.i);
  // was nur durch +, Komma oder "und" getrennt ist, gehoert zusammen; "10. + 17.01." nimmt den Monat vom naechsten
  const gs = [];
  out.forEach(o => {
    const g = gs.at(-1);
    if (g && /^\s*(?:\+|,|&|und|sowie)\s*$/i.test(t.slice(g.i + g.len, o.i))) {
      g.items.push(o);
      g.len = o.i + o.len - g.i;
    } else gs.push({ i: o.i, len: o.len, items: [o] });
  });
  // Aufzaehlung ohne Jahr: alle Tage richten sich nach dem letzten, auch wenn der erste schon vorbei ist
  gs.forEach(g => {
    for (let i = g.items.length - 2; i >= 0; i--) {
      const o = g.items[i],
        n = g.items[i + 1].from;
      if (!o.auto || o.to) continue;
      const x = mkDay(+n.slice(0, 4) - (o.from.slice(5) > n.slice(5) ? 1 : 0), +o.from.slice(5, 7), +o.from.slice(8));
      if (x) o.from = x;
    }
    let m;
    while ((m = t.slice(0, g.i).match(/(?<![\p{L}\d.,])(\d{1,2})\.\s*(?:\+|,|&|und)\s*$/iu))) {
      const f = g.items[0].from,
        a = mkDay(+f.slice(0, 4), +f.slice(5, 7), +m[1]);
      if (!a || a > f) break;
      g.items.unshift({ from: a });
      g.len += g.i - m.index;
      g.i = m.index;
    }
    const ds = new Set();
    g.items.forEach(o => {
      for (let d = day(o.from); ymd(d) <= (o.to || o.from); d.setDate(d.getDate() + 1)) ds.add(ymd(d));
    });
    const all = [...ds].sort();
    g.days = ds.size;
    g.ext = Math.round((day(all.at(-1)) - day(all[0])) / 864e5) + 1;
    g.multi = g.days > 1;
    g.list = g.items.length > 1;
    const x = g.items.map(o => dmy(o.from) + (o.to ? ' bis ' + dmy(o.to) : ''));
    g.text = x.length > 1 ? x.slice(0, -1).join(', ') + ' und ' + x.at(-1) : x[0];
  });
  return gs.filter(g => g.items.length > 1 || !g.items[0].weak);
}
// steht das Datum fuer sich (oder hinter "Vorstellung", "am"), ist es ein Spieltag und kein "bis 5.6. beantragen"
const alone = (t, g) =>
  /(?:^|[,;\n+]|(?:vorstellung(?:en)?|shows?)(?:\s+am)?|(?:^|[,;\n+])\s*am)\s*$/i.test(t.slice(0, g.i)) && /^\s*(?:$|[,;\n+])/.test(t.slice(g.i + g.len));
const hide = (t, ds) => ds.reduce((x, d) => x.slice(0, d.i) + '\u0001'.repeat(d.len) + x.slice(d.i + d.len), t);
const CH = /,(?!\d|\s*(?:pro|je)\s)|;|\n|\+(?!\s*mwst)|\s(?:und(?!\s+(?:tag|woche|monat|plakat|seite|stück|platz))|(?:zzgl\.?|zuzüglich|plus)(?!\s*mwst))\s/gi;
const UNIT = 'seite|hälfte|stück|plakat|platz|standort|ständer|stelle|schild|a[0-4]';
const RENT = { test: n => /miete|pacht|platzgeld|standgeld|platzgebühr/i.test(n) || def(n || '')?.kind === 'rent' },
  PLAK = n => /plakat/i.test(n) || def(n || '')?.kind === 'plak',
  e2 = n => (Number.isInteger(n) ? n.toLocaleString('de-DE') : n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 3 })) + ' €',
  poster = (t, name) => PLAK(name) || /plakat|din\s*-?a\s?[0-4]/i.test(t);
// Betraege mit ihrer Stelle im Text
function amounts(t, name) {
  const out = [],
    allNet = /[,;\n]\s*(?:alles\s+)?(?:netto|(?:\+|zzgl\.?|zuzüglich|plus)\s*mwst\.?)\s*$/i.test(t);
  let pos = 0;
  const parts = [];
  for (const m of t.matchAll(CH)) {
    parts.push([pos, m.index]);
    pos = m.index + m[0].length;
  }
  parts.push([pos, t.length]);
  parts.forEach(([a0, b0]) => {
    const ch = t.slice(a0, b0),
      lead = !t.slice(0, a0).replace(/[\s,\u0001]/g, '');
    let end = 0;
    const ms = [...ch.matchAll(/(?<![\p{L}\d.,])(?:€\s*)?(\d[\d.,]*)\s*(€|(?:euro|eur|cents?|ct)(?!\p{L}))?(?:\s*(netto|brutto|\+\s*mwst\.?))?/giu)].filter(
      m => {
        const a = ch.slice(m.index + m[0].length),
          b = ch.slice(0, m.index);
        return (
          m[0][0] === '€' ||
          m[2] ||
          m[3] ||
          (RENT.test(name) && /(?:^|\s)(?:à|je|zu)\s*$/i.test(b)) ||
          /^\s*(kaution|pfand|miete|gebühr|pauschale)/i.test(a) ||
          /(kaution|pfand|miete|gebühr|pauschale)\s*:?\s*$/i.test(b) ||
          (MONEY.test(name) &&
            lead &&
            !b.replace(/[\s\u0001]/g, '') &&
            /^\s*($|[\p{L}\u0001]|\/)/u.test(a) &&
            !/^\s*(x(?!\s*\d)|stück|stk|plakat|din|tag|woche|monat|vorstellung|show|spieltag|gastspiel|m²|qm|uhr|a\s|kw)/i.test(a))
        );
      },
    );
    const front = ms[0] && /(kaution|pfand|miete|gebühr|pauschale|kosten)\s*:?\s*$/i.test(ch.slice(0, ms[0].index));
    ms.forEach((m, i) => {
      const n = num(m[1].replace(/[.,]$/, ''));
      if (n === null) return;
      const after = ch.slice(m.index + m[0].length, ms[i + 1]?.index),
        before = ch.slice(end, m.index);
      end = m.index + m[0].length;
      const net = /netto|mwst/i.test(m[3] || ''),
        late =
          !net &&
          (allNet ||
            /(?<!\p{L})netto|(?:\+|zzgl\.?|zuzüglich|plus)\s*mwst/iu.test(after) ||
            (i === ms.length - 1 && /^\s*,?\s*(?:\+|zzgl\.?|zuzüglich|plus)\s*mwst/i.test(t.slice(b0)))),
        c = /^c/i.test(m[2] || '') ? n / 100 : n,
        lab = (front ? before : after).match(LBL)?.[0] || '';
      const find = re => after.match(re) || (i ? null : before.match(re));
      const per = (
        find(/(?:pro|je|\/|am|die|im|und)\s*(tag|woche|monat|vorstellung|show|spieltag)(?!\p{L})/iu)?.[1]
          .replace(/spieltag/i, 'tag')
          .replace(/show/i, 'vorstellung') ||
        { täglich: 'tag', wöchentlich: 'woche', monatlich: 'monat' }[find(/täglich|wöchentlich|monatlich/i)?.[0].toLowerCase()] ||
        ''
      ).toLowerCase();
      const unit = find(new RegExp('(?:pro|je|\\/|und)\\s*(?:din\\s*)?(' + UNIT + ')(?!\\p{L})', 'iu'))?.[1].toLowerCase() || '',
        use =
          find(/(?:pro|je|\/)\s*(kwh|kilowattstunde|m³|m3|kubikmeter|kubik|cbm|liter)/i)?.[1]
            .toLowerCase()
            .replace(/^kw.*|^kil.*/, 'kWh')
            .replace(/^(m3|kub.*|cbm)$/, 'm³')
            .replace('liter', 'Liter') || '';
      out.push({
        i: a0 + m.index,
        len: m[0].trimEnd().length,
        c,
        net,
        late,
        gro: /brutto/i.test(m[3] || ''),
        v: gross({ v: c, net: net || late }),
        lab,
        dep: DEP.test(lab) || (!lab && DEP.test(name)),
        per,
        unit,
        use,
      });
    });
  });
  return out;
}
const QTY = /(\d+)\s*(?:x|×|stück|stk|sandwich\p{L}*|plakat\p{L}*|ständer|schild\p{L}*|din|a\s?[0-4](?![\p{L}\d]))/iu;
// ein Sandwich-Plakat hat zwei Seiten: "pro Seite" zaehlt doppelt, "pro Plakat" einmal
// Aus Platzmiete und Plakatierung ergeben sich Kalendereintraege. Plakate werden nach der letzten Vorstellung eingesammelt,
// ausser im Feld steht ausdruecklich ein anderes Ende.
let LAST = '';
const HANG = /(?:^|[\s,])(?:ab|seit|vom|von)\s*$/i;
function plan(c) {
  const events = [],
    spans = [],
    showDays = new Set();
  const add = (date, title, kind, src) => events.push({ date, title, kind, from: '', c, src }),
    mine = firm(c),
    has = d => mine.some(s => s.date <= d && (s.end || s.date) >= d);
  S.fields
    .filter(f => f.type === 'info' && RENT.test(f.name) && !DEP.test(f.name) && c.f[f.name])
    .forEach(f => {
      const t = pretty(c.f[f.name], f.name);
      findDates(t).forEach(g => {
        const own = alone(t, g) || g.multi,
          lab = t.slice(0, g.i).match(/(Aufbau|Abbau|Anreise|Abreise|Übergabe|Abnahme|Begehung)\s*(?:am\s*)?$/i)?.[1];
        if (lab) return g.items.forEach(o => add(o.from, lab, 'info'));
        if (!own) return;
        g.items.forEach(o => {
          if (o.to) {
            if (!has(o.from) && !has(o.to)) spans.push({ from: o.from, to: o.to, title: 'Gastspiel', kind: 'show', c, src: f.name });
            showDays.add(o.to);
          } else {
            showDays.add(o.from);
            if (!has(o.from)) add(o.from, 'Vorstellung', 'show', f.name);
          }
        });
      });
    });
  mine.forEach(d => showDays.add(d.end || d.date));
  const last = [...showDays].sort().at(-1) || '';
  S.fields
    .filter(f => PLAK(f.name) && c.f[f.name])
    .forEach(f => {
      const t = pretty(c.f[f.name], f.name);
      if (/macht die stadt|nicht erlaubt|keine plakat/i.test(t)) return;
      const ds = findDates(t),
        m = ds.find(g => g.multi && !g.list),
        one = !m && ds.find(g => alone(t, g) || HANG.test(t.slice(0, g.i)));
      const from = m ? m.items[0].from : one ? one.items[0].from : '',
        to = m ? m.items[0].to : last;
      if (from) add(from, 'Plakate aufstellen', 'plak');
      if (to && to >= from) {
        add(to, 'Plakate einsammeln', 'plak');
        if (from) spans.push({ from, to, title: 'Plakate hängen', kind: 'plak', c });
      }
      if (to && to === last) events.at(-1).sub = 'nach der letzten Vorstellung';
    });
  return { events, spans, last };
}
function costs(raw, name = '') {
  const src = pretty(raw, name),
    ds = findDates(src),
    t = hide(src, ds),
    span = ds.find(d => d.multi) || ds.find(g => alone(src, g)),
    DAYS = { tag: 1, woche: 7, monat: 30 },
    PL = { tag: 'Tage', woche: 'Wochen', monat: 'Monate' },
    EN = { tag: 'Tag', woche: 'Woche', monat: 'Monat' };
  const pp = poster(t, name),
    rent = RENT.test(name) && !DEP.test(name),
    qty = pp ? +(t.match(QTY)?.[1] || t.match(/a[0-4]\s+(\d+)\s*(?:x|stück|stk)/i)?.[1] || 0) : 0;
  const dur = t.match(/(\d+)\s*(?:vorstellungs|spiel|show|gastspiel)?(tag|woche|monat)(?:en|e|n)?(?!\p{L})/iu),
    shows = +(t.match(/(\d+)\s*(?:vorstellungen|vorstellung|shows?)(?!\p{L})/iu)?.[1] || 0),
    hang = pp && LAST && !ds.some(d => d.multi) ? ds.find(g => (alone(src, g) || HANG.test(src.slice(0, g.i))) && g.items[0].from <= LAST) : null,
    days = hang ? Math.round((day(LAST) - day(hang.items[0].from)) / 864e5) + 1 : span ? span.days : dur ? dur[1] * DAYS[dur[2].toLowerCase()] : 0;
  const dayWord = n =>
      /vorstellung/i.test(src) && !(span && !span.list && span.multi) ? (n === 1 ? 'Vorstellungstag' : 'Vorstellungstage') : n === 1 ? 'Tag' : 'Tage',
    flat = /pauschal|gesamt|komplett|einmalig|festpreis/i.test(t);
  const out = amounts(t, name).map(a => {
    const { v, c, dep, per, use } = a,
      side = pp && /seite|hälfte/.test(a.unit),
      unit = pp ? a.unit : /platz|standort|stelle/.test(a.unit) ? '' : a.unit;
    const each = !!unit || (pp && qty > 1 && v < 5 && !a.lab),
      q = each && qty ? qty : 1,
      two = side && !/einseitig/i.test(t) ? 2 : 1,
      open = each && !qty,
      tax = a.net || a.late ? 1.19 : 1;
    // Miete gilt immer je Tag oder Vorstellung und wird mit der ausgemachten Zahl malgenommen, ausser sie ist pauschal
    let k = 0,
      kw = '';
    if (per === 'vorstellung') {
      k = shows || days;
      kw = k === 1 ? 'Vorstellung' : 'Vorstellungen';
    } else if (per && days) {
      k = Math.ceil((span && !hang && per !== 'tag' ? span.ext : days) / DAYS[per]);
      kw = per === 'tag' ? dayWord(k) : k === 1 ? EN[per] : PL[per];
    } else if (per === 'tag' && shows) {
      k = shows;
      kw = k === 1 ? 'Vorstellung' : 'Vorstellungen';
    } else if (!per && rent && !dep && !flat && (!a.lab || RENT.test(a.lab))) {
      k = days || shows;
      kw = days ? dayWord(k) : k === 1 ? 'Vorstellung' : 'Vorstellungen';
    }
    const known = !use && !open && (!per || k || rent),
      mul = q * two * (k || 1),
      total = known ? r2(c * mul * tax) : null,
      base = r2(c * q * two * tax),
      tail = (open ? ' pro Plakat' : '') + (per && !k ? (open ? ' und ' : ' pro ') + cap(per) : '');
    const fac = [q > 1 ? q + ' Plakate' : '', two > 1 ? '2 Seiten' : '', k ? `${k} ${kw}` : ''].filter(Boolean),
      end = known ? total : base,
      G = r2(c * tax),
      exact = r2(G * mul) === end;
    let say;
    if (use) say = (tax > 1 ? `${e2(c)} netto = ${e2(G)} brutto` : e2(c)) + ' pro ' + use;
    else if (!fac.length) say = tax > 1 ? `${e2(c)} netto = ${e2(end)} brutto` + tail : e2(c) + tail;
    else if (tax === 1) say = `${e2(c)} × ${fac.join(' × ')} = ${e2(end)}` + tail;
    else
      say = exact
        ? `${e2(c)} netto = ${e2(G)} brutto × ${fac.join(' × ')} = ${e2(end)}` + tail
        : `${e2(c)} netto × ${fac.join(' × ')} = ${e2(r2(c * (known ? mul : q * two)))} netto = ${e2(end)} brutto` + tail;
    return {
      v,
      dep,
      net: tax > 1,
      total,
      per,
      calc: !use && (!!fac.length || tax > 1),
      bare: say,
      say: (dep ? 'Kaution ' : (a.lab && !RENT.test(a.lab)) || (a.lab && !rent) ? cap(a.lab) + ' ' : '') + say,
      run: total === null ? (use ? say : e2(base) + tail) : '',
      wait: per && !k,
      pure: a.len === src.trim().length,
    };
  });
  if (/verbrauch/i.test(t) && !/(inkl\p{L}*\.?|inklusive|ohne)\s+verbrauch|verbrauch\s+(inkl|frei)/iu.test(t) && !out.some(k => /kwh|m³/i.test(k.run)))
    out.push({ say: '+ Verbrauch', run: 'nach Verbrauch', total: null });
  return out;
}
/* Schnell getippt -> schoen geschrieben. Aendert nur Schreibweise, nie den Inhalt; Unbekanntes bleibt stehen. */
const NOUNS = new Set(
  (
    'strom wasser hydrant hydranten standrohr miete platzmiete kaution verbrauch pauschale aggregat aggregate anschluss anschlüsse adapter ampere meter liter uhr kabel schlauch schläuche zähler verteiler hauptverteiler ' +
    'stadt städte gemeinde innenstadt ort ortsschild ortsteil dorf kreis landkreis land bund bürgermeister bürgermeisterin rathaus bauhof amt ordnungsamt bauamt stadtwerke feuerwehr polizei sanitäter security behörde behörden kirche schule verein sportplatz stadion halle hallen platz platzes plätze platzwart hausmeister marktleiter filialleiter chef chefin inhaber eigentümer besitzer pächter vermieter kollege kollegin sekretariat vorzimmer büro zentrale vertretung nachfolger ' +
    'plakat plakate plakaten aufkleber werbung werbefirma plakatfirma laterne laternen flächen fläche bande banner flyer genehmigung antrag anträge formular formulare bescheid auflage auflagen vertrag verträge angebot angebote rechnung rechnungen quittung überweisung vorkasse bar­zahlung barzahlung geld betrag preis preise kosten gebühr gebühren steuer rabatt konto ' +
    'versicherung versicherungsnachweis sicherheitskonzept konzept nachweis lageplan plan pläne skizze foto fotos bild bilder video datei dateien unterlagen dokumente mail mails brief post telefon telefonat anruf nummer adresse anschrift kontakt kontakte ansprechpartner name namen info infos frage antwort rückruf zusage absage bestätigung erinnerung ' +
    'termin termine begehung besichtigung abnahme übergabe rückgabe treffen besprechung vorstellung vorstellungen vorstellungstag vorstellungstage show shows spieltag spieltage gastspiel aufbau abbau anreise abreise ankunft abfahrt einlass beginn ende pause tag tage tagen woche wochen monat monate monaten jahr jahre stunde stunden minute minuten morgen­s montag dienstag mittwoch donnerstag freitag samstag sonntag wochenende feiertag januar februar märz april mai juni juli august september oktober november dezember ostern pfingsten weihnachten frühjahr sommer herbst winter ' +
    'rettungsweg rettungswege rettungswegen fluchtweg fluchtwege fluchtwegen zufahrt einfahrt ausfahrt eingang ausgang tor schranke schlüssel tür boden untergrund asphalt schotter wiese rasen kies nordseite südseite ostseite westseite seite seiten rand ecke straße straßen weg kreuzung ampel kreisel autobahn bahnhof nähe anwohner nachbar nachbarn lärm müll mülltonne container reinigung toilette toiletten abwasser kanal gully ' +
    'auto autos fahrzeug fahrzeuge transporter wohnwagen anhänger auflieger zelt tribüne tribünen bühne kasse kassenwagen zaun zäune bauzaun absperrung absperrungen gitter licht ton musik lautsprecher mikrofon ticket tickets karten besucher zuschauer kinder familie familien parkplatz parkplätze stellplatz stellplätze festplatz messeplatz marktplatz messe markt supermarkt baumarkt filiale filialleitung marktleitung'
  )
    .replace(/\u00ad/g, '')
    .split(' '),
);
const NSUF =
    /(?:ung|ungen|heit|heiten|keit|keiten|schaft|schaften|tion|tionen|ität|platz|plätze|amt|ämter|straße|strasse|gasse|allee|markt|märkte|halle|hallen|meister|leiter|leiterin|leitung|anschluss|kasten|kosten|gebühr|gebühren|haus|häuser|werke|zaun|zäune|schein|plan|pläne|konzept|nachweis|vertrag|nummer|adresse|termin|termine|zeit|zeiten|woche|plakat|plakate|kabel|schlauch|schlüssel|dienst|büro|firma|feld|wiese|gelände|container|toiletten|miete|kaution|pauschale|wagen|tage|partner)$/,
  NOTN = new Set('jung gesamt insgesamt durchaus derzeit zurzeit jederzeit seinerzeit zeit­weise heutzutage beitrage sage frage trage'.split(' ')),
  AVOID = new Set(
    'klein kleine groß große gross weiß weiss schwarz rot roth grün braun grau blau alt alte neu neue lang lange kurz kurze jung stark reich hell dunkel fest frei gut süß still scharf'.split(
      ' ',
    ),
  );
const VORN = new Set(
  'max moritz peter hans klaus jürgen stefan stephan michael thomas andreas martin markus frank uwe bernd ralf wolfgang werner günter günther dieter horst heinz helmut manfred jörg jens lars sven kai tim tom timo tobias daniel david dennis florian felix philipp patrick sebastian simon alexander alex benjamin ben lukas leon jonas jan julian kevin marcel marco mario matthias oliver paul rainer robert roland rolf rudi sascha torsten thorsten ulrich volker lorenzo luca giovanni ali mehmet mustafa ahmet murat eva anna anne anja andrea angelika barbara bettina birgit brigitte carmen carolin claudia christina christine daniela doris elke emma franziska gabi gabriele heike helga ines inge jana jasmin jennifer jessica julia jutta karin katharina kathrin katja kerstin kristina lara laura lea lena lisa manuela maria marie marion martina melanie michaela monika nadine natalie nicole nina petra renate sabine sabrina sandra sarah silke silvia simone sonja sophie stefanie stephanie susanne svenja tanja ute vanessa yvonne'.split(
    ' ',
  ),
);
const SPEC = {
  rewe: 'REWE',
  edeka: 'EDEKA',
  obi: 'OBI',
  aldi: 'Aldi',
  lidl: 'Lidl',
  kaufland: 'Kaufland',
  netto: 'netto',
  lkw: 'LKW',
  pkw: 'PKW',
  kfz: 'Kfz',
  thw: 'THW',
  drk: 'DRK',
  adac: 'ADAC',
  tüv: 'TÜV',
  wc: 'WC',
  cee: 'CEE',
  din: 'DIN',
  ec: 'EC',
  pdf: 'PDF',
  mwst: 'MwSt',
  whatsapp: 'WhatsApp',
  'e-mail': 'E-Mail',
  email: 'E-Mail',
};
const SMALL = /^(?:von|van|de|der|den|dem|des|zu|zum|zur|am|an|im|in|auf|bei|beim|ob|und|unter|vor|vom|hinter|neben|a|d|i)$/,
  WORD = /(?<![\p{L}\d_])\p{Ll}[\p{L}]*(?![\p{L}_])/gu,
  up = w => w[0].toUpperCase() + w.slice(1);
const NOSUR =
  /^(?:und|oder|ist|hat|war|will|kann|soll|muss|wird|kommt|fragt|ruft|sagt|meldet|wegen|wenn|weil|dass|nicht|nur|noch|auch|schon|erst|ab|an|auf|aus|bei|bis|für|im|in|mit|nach|von|vor|zu|zum|zur|per|am|um|er|sie|es|der|die|das|den|dem|ein|eine|kein|bitte|heute|gestern)$|^(?:an|auf|ab|zu|nach|vor|ein|aus|mit|be|ver).*en$|(?:ieren|fragen|rufen|schreiben|schicken|treffen|klären|geben|holen|bringen|sprechen|zahlen)$/;
// Mailadressen und Links bleiben unangetastet
const guard = (t, f) => {
  const k = [];
  return f(t.replace(/\S+@\S+|(?:https?:\/\/|www\.)\S+/g, x => (k.push(x), '\uF000'))).replace(/\uF000/g, () => k.shift());
};
// aus den eigenen Karten gelernt: Staedte und Namen
const known = () => {
  const o = new Set();
  S.cards.forEach(c =>
    [c.city, ...c.people.map(p => p.name)].forEach(x =>
      (x || '').split(/[^\p{L}]+/u).forEach(w => {
        if (w.length > 3 && /^\p{Lu}/u.test(w) && !AVOID.has(w.toLowerCase()) && !SMALL.test(w.toLowerCase())) o.add(w.toLowerCase());
      }),
    ),
  );
  return o;
};
const initials = n =>
  esc(
    (n || '')
      .split(/\s+/)
      .filter(w => /^\p{Lu}/u.test(w))
      .map(w => w[0])
      .slice(0, 2)
      .join('') || '?',
  );
function capName(t) {
  return guard(t, x => x.replace(WORD, (w, o) => (w === 'dr' || w === 'prof' ? up(w) : SPEC[w] && w !== 'netto' ? SPEC[w] : o && SMALL.test(w) ? w : up(w))));
}
function words(t) {
  if (!t) return t;
  const kn = known(),
    own = Object.fromEntries(S.words.map(w => [w.toLowerCase(), w]));
  return guard(t, x => {
    let sur = -1;
    return x
      .replace(/(?<!\p{L})e-?mail(?!\p{L})/gu, 'E-Mail')
      .replace(/(?<=(?<!\p{L})(?:Herrn?|Frau) )\p{Ll}/gu, c => c.toUpperCase())
      .replace(WORD, (w, o) => {
        const after = sur === o;
        if (/^(?:herrn?|frau)$/.test(w)) {
          sur = o + w.length + 1;
          return up(w);
        }
        if (VORN.has(w) && !(w === 'max' && /^max\.?\s*\d/.test(x.slice(o)))) {
          sur = o + w.length + 1;
          return up(w);
        }
        if (after && w.length > 2 && !NOSUR.test(w) && !NOUNS.has(w)) return up(w);
        return own[w] || SPEC[w] || (NOUNS.has(w) || kn.has(w) || (w.length > 4 && NSUF.test(w) && !NOTN.has(w)) ? up(w) : w);
      });
  });
}
function tidy(t) {
  t = (t || '').trim().replace(/[ \t]+/g, ' ');
  return words(t).replace(/(^|\n)(\p{Ll})/gu, (m, a, b, o) => (/^(?:\S+@|https?:|www\.|kWh|m³)/.test(t.slice(o + a.length)) ? m : a + b.toUpperCase()));
}
// zweimal, weil erst die gesetzten Kommas zeigen, was fuer sich steht
function pretty(raw, name = '') {
  return neat(neat(ex(String(raw || ''), 'f:' + name), name), name);
}
function neat(raw, name = '') {
  const src = String(raw || '').trim();
  if (!src) return '';
  const ds = findDates(src),
    am = amounts(hide(src, ds), name),
    tok = [],
    pp = poster(src, name);
  const put = (k, x) => {
    tok.push(x);
    return String.fromCharCode(k + tok.length - 1);
  };
  let x = src;
  const daily = am.some(a => a.per === 'tag'),
    shows = !/plakat|kaution/i.test(name) && !pp;
  [
    ...ds.map(d => ({
      ...d,
      k: d.multi ? 0xe800 : 0xe900,
      o:
        (shows && alone(src, d) && (d.list || (!d.multi && daily)) && !/(vorstellung(en)?|shows?)( am)?\s*$/i.test(src.slice(0, d.i))
          ? 'Vorstellung am '
          : '') + d.text,
    })),
    ...am.map(a => ({
      ...a,
      k: 0xe000,
      o:
        (Number.isInteger(a.c) ? a.c.toLocaleString('de-DE') : a.c.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 3 })) +
        ' €' +
        (a.net ? ' netto' : a.gro ? ' brutto' : ''),
    })),
  ]
    .sort((a, b) => b.i - a.i)
    .forEach(o => (x = x.slice(0, o.i) + put(o.k, o.o) + x.slice(o.i + o.len)));
  const M = '[\uE000-\uE7FF]',
    R = '[\uE800-\uE8FF]',
    U = u => (pp ? (/seite|hälfte/i.test(u) ? 'Seite' : 'Plakat') : cap(u.toLowerCase())),
    T = w => cap(w.toLowerCase());
  const go = (re, f, fl = 'giu') => (x = x.replace(new RegExp(re, fl), f));
  go('[ \\t]+', ' ');
  go(' ?\\+ ?(?=[-])', ', ');
  go('(^|[,\\n]) ?am (?=[-])', (m, a) => a + ' ');
  go('(?<!\\d ?)(?:vorstellung(?:en)?|shows?) (?:am )?(?=[-])', 'Vorstellung am ');
  go('(' + M + ')(?=[\\p{L}/])', '$1 ');
  go('(?<=[\\p{L}\\d])(?=[\uE000-\uE9FF])', ' ');
  go('\\s*/\\s*(?=(?:' + UNIT + '|tag|woche|monat|kwh|m³|m3|cbm)(?!\\p{L}))', ' pro ');
  go('(?<=' + M + ') täglich', ' pro Tag');
  go('(?<=' + M + ') wöchentlich', ' pro Woche');
  go('(?<=' + M + ') monatlich', ' pro Monat');
  go('(?:pro|je) (?:din )?(' + UNIT + ')(?: und| ,|,)? (?:pro |je |am |die |im )?(tag|woche|monat)(?!\\p{L})', (m, u, t) => `pro ${U(u)} und ${T(t)}`);
  go('(?:pro|je|am|die|im) (tag|woche|monat)(?: und| ,|,)? (?:pro |je )?(?:din )?(' + UNIT + ')(?!\\p{L})', (m, t, u) => `pro ${U(u)} und ${T(t)}`);
  go('(?:pro|je) (?:vorstellung|show)(?!\\p{L})', 'pro Vorstellung');
  go('(?:pro|je) spieltag(?!\\p{L})', 'pro Tag');
  go('(\\d+) ?(?:tage?|x|mal) ?(?:vorstellungen|vorstellung|shows?)(?!\\p{L})', (m, n) => n + (+n === 1 ? ' Vorstellungstag' : ' Vorstellungstage'));
  go('(\\d+) shows?(?!\\p{L})', (m, n) => n + (+n === 1 ? ' Vorstellung' : ' Vorstellungen'));
  if (RENT.test(name)) {
    go('(' + M + '(?: pro (?:Tag|Vorstellung))?),? ?(?:mal|x|×|\\*) ?(\\d+)(?= *(?:$|[,;\\n+]))', (m, a, n) => `${a}, ${n} ${+n === 1 ? 'Tag' : 'Tage'}`);
    go(',? ?(?:mal|x|×|\\*) ?(?=\\d+ ?(?:vorstellung|tag|woche|spieltag))', ', ');
  }
  go('(?:pro|je) (?:din )?(' + UNIT + ')(?!\\p{L})', (m, u) => 'pro ' + U(u));
  go('(?:(?:pro|je) |(?<=' + M + ' )(?:am |die |im ))(tag|woche|monat)(?!\\p{L})', (m, t) => 'pro ' + T(t));
  go('(?:pro|je) (kwh|kilowattstunde)(?!\\p{L})', 'pro kWh');
  go('(?:pro|je) (?:m3|cbm|kubik|kubikmeter)(?!\\p{L})', 'pro m³');
  const P = n => n + (+n === 1 ? ' Plakat' : ' Plakate');
  if (pp) {
    go('(?<![\\p{L}\\d])(?:din ?-?)?a ?([0-4]) (\\d+) ?(?:x|×|stück|stk\\.?|plakate?)(?!\\p{L})', (m, a, n) => `${P(n)} DIN A${a}`);
    go(
      '(\\d+) ?(?:x |× ?|stück |stk\\.? )?(sandwich-?)? ?(?:plakaten? |plakate? |ständer )?(?:in )?(?:din ?-?)?a ?([0-4])(?![\\p{L}\\d])(?: ?-?(?:plakaten?|plakate?|sandwich))?',
      (m, n, w, a) => `${n} ${w ? 'Sandwich-Plakat' : 'Plakat'}${+n === 1 ? '' : 'e'} DIN A${a}`,
    );
    go('(?<![\\p{L}\\d])din ?-?a ?([0-4])', 'DIN A$1');
    go('(\\d+) ?(?:stück|stk\\.?|x)(?!\\p{L})(?! ?(?:plakat|DIN))', (m, n) => P(n));
  }
  if (/strom/i.test(name)) go('(\\d+) ?(?:a|amp|ampere)(?!\\p{L})', '$1 A');
  go(' ?(?:,|\\+|(?<!\\p{L})(?:plus|und|zzgl\\.?|zuzüglich))? ?(?:(?:plus|zzgl\\.?|zuzüglich|nach) )?verbrauch(?!\\p{L})(?! ?(?:inkl|ist|frei))', (m, o) =>
    /(inkl\p{L}*\.?|inklusive|ohne)$/iu.test(x.slice(0, o)) ? m : /nach/i.test(m) ? (o ? ', ' : '') + 'nach Verbrauch' : (o ? ', ' : '') + 'zzgl. Verbrauch',
  );
  go('(?<!\\p{L})inkl(?:usive|\\.)?(?= )', 'inkl.');
  go('(?<!\\p{L})(?:zzgl|zuzüglich)(?!\\.)(?= )', 'zzgl.');
  go('(?<=[^\\s,;+(\\n]) (?=' + R + '|(?:ohne|mit) aufkleber|nur privat|inkl\\. |zzgl\\. (?!mwst)|\\d+ (?:Sandwich-)?Plakat)', (m, o) =>
    /(zeitraum|von|vom|für|im|nur|und|ca\.?|max\.?|bis|am|abbau|aufbau|plakatierung|plakate|aushang)$/i.test(x.slice(0, o)) ? m : ', ',
  );
  go('(?<=[^\\s,;:+(\\n]) (?=' + M + ')', (m, o) =>
    /((?:^|\P{L})(?:kaution|pfand|\p{L}*miete|\p{L}*gebühr|pauschale|kosten|kostet|für|zu|ca\.?|etwa|mit|von|bis|à|je|pro|und|max\.?|nur|ab|um|zzgl\.?|inkl\.?|plus|sind))$/iu.test(
      x.slice(0, o),
    )
      ? m
      : ', ',
  );
  go('(' + R + ') (?=[\\p{L}\\d])', '$1, ');
  go('(pro Tag(?: netto| brutto)?) (?=[\uE900-\uE9FF])', '$1, ');
  go('(\\d+) sandwich-? ?plakat', '$1 Sandwich-Plakat');
  go('(?<=[^\\s,;+(\\n]) (?=\\d+ (?:tage?|wochen?|monate?|vorstellungen|vorstellung|vorstellungstage?|spieltage?)(?!\\p{L}))', (m, o) =>
    /(für|max\.?|nach|vor|ab|bis|je|pro|alle|ca\.?|mind\.?|von|und|in)$/i.test(x.slice(0, o)) ? m : ', ',
  );
  go('(' + M + ') (?=\\p{L}*(?:kaution|pfand|miete|gebühr|pauschale) ' + M + ')', '$1, ');
  go('(?<!\\p{L})mwst\\.?', 'MwSt.');
  go('(?<!\\p{L})(herrn?|frau) (\\p{L})', (m, a, b) => cap(a.toLowerCase()) + ' ' + b.toUpperCase());
  go('(?<!\\p{L})(cee|din)(?!\\p{L})', m => m.toUpperCase());
  go(' *, *(?=\\S)', ', ');
  go(' *\\+ *', ' + ');
  go('(?:, )+', ', ');
  go('[ ,]+(?=\\n|$)', '');
  x = words(x);
  x = x.replace(/(^|\n)(\p{Ll})/gu, (m, a, b) => (/^(kwh|m³)/.test(x) ? m : a + b.toUpperCase()));
  return x
    .replace(/[\uE000-\uE9FF]/g, c => {
      const k = c.charCodeAt(0);
      return tok[k - (k >= 0xe900 ? 0xe900 : k >= 0xe800 ? 0xe800 : 0xe000)];
    })
    .trim();
}
// Jede Angabe wird ein Badge; nur laengere Saetze bleiben Text. Ausgerechnetes steht hervorgehoben in der letzten Zeile.
const bdg = (t, k = '') => `<i class="${k}">${t}</i>`;
function badges(raw, name) {
  const t = pretty(raw, name);
  if (!t) return '';
  const ds = findDates(t),
    m = hide(t, ds),
    am = amounts(m, name),
    ks = costs(t, name),
    K = { Details: [], Wann: [], Preis: [], Kaution: [] },
    long = [];
  let a = 0;
  const mark = x => esc(x).replace(/= ([^=]*)$/, '= <strong>$1</strong>');
  const seg = b => {
    const x = t.slice(a, b).trim(),
      a0 = a;
    if (!x || /^(?:netto|zzgl\. MwSt\.?)$/i.test(x)) return;
    const g = ds.find(d => d.i >= a0 && d.i < b),
      ys = am.map((y, i) => ({ ...y, k: ks[i] })).filter(d => d.i >= a0 && d.i < b);
    if (ys.length) {
      let rest = t.slice(a0, b);
      [...ys].reverse().forEach(y => (rest = rest.slice(0, y.i - a0) + ' ' + rest.slice(y.i - a0 + y.len)));
      rest = rest.replace(
        /(?<!\p{L})(?:pro (?:Plakat|Seite|Tag|Woche|Monat|Vorstellung|kWh|m³|Liter|Platz)(?: und (?:Tag|Woche|Monat))?|netto|brutto|zzgl\. MwSt\.?|Kaution|je|à)(?!\p{L})/giu,
        ' ',
      );
      ys.forEach(y => {
        if (y.lab) rest = rest.replace(y.lab, ' ');
      });
      rest = rest.replace(/\s+/g, ' ').trim();
      const keep = /\p{L}{2}/u.test(rest);
      ys.forEach(y =>
        y.dep
          ? K.Kaution.push(bdg(mark(y.k.bare) + (keep && ys.length === 1 ? ' ' + esc(rest) : ''), 'dep'))
          : K.Preis.push(bdg(mark(y.k.say), y.k.calc ? 'res' : 'eur')),
      );
      if (keep && !(ys.length === 1 && ys[0].dep)) K.Details.push(bdg(esc(cap(rest))));
    } else if (g)
      K.Wann.push(
        bdg(
          esc(cap(x)) +
            (g.multi
              ? ` <em>${g.days}\u00a0Tage</em>`
              : poster(t, name) && LAST && g.items[0].from <= LAST && (alone(t, g) || HANG.test(t.slice(0, g.i)))
                ? ` <em>bis letzte Vorstellung ${dmy(LAST)}, ${Math.round((day(LAST) - day(g.items[0].from)) / 864e5) + 1}\u00a0Tage</em>`
                : ''),
          'dat',
        ),
      );
    else if (/^\d+ (?:Vorstellung|Tag|Woche|Monat|Spieltag)/.test(x)) K.Wann.push(bdg(esc(x), 'dat'));
    else if (/verbrauch/i.test(x) && x.length < 30) K.Preis.push(bdg(esc(x)));
    else if (x.length > 46) long.push(x);
    else K.Details.push(bdg(esc(cap(x))));
  };
  for (const c of m.matchAll(/,\s+|\n|\s\+\s/g)) {
    seg(c.index);
    a = c.index + c[0].length;
  }
  seg(t.length);
  if (RENT.test(name) && ks.some(k => k.wait)) K.Wann.push(bdg('Wie viele Tage?', 'dep'));
  const cats = Object.entries(K).filter(([, v]) => v.length);
  return `<span class="cats ${cats.length + !!long.length < 2 ? 'one' : ''}">${cats.map(([k, v]) => `<span class="cl">${k}</span><span class="kc">${v.join('')}</span>`).join('')}${long.length ? `<span class="cl">Text</span><span class="lg">${long.map(esc).join('<br>')}</span>` : ''}</span>`;
}
// Kurzform fuers Board: Betrag, wenn es einen gibt, sonst der Text
const brief = (f, v) => {
  if (f.type !== 'info') return fmt(f.type, v);
  const k = costs(v, f.name).find(x => x.v);
  return k ? k.run || eur(k.total) : String(v);
};
const TYPES = { text: 'Text', info: 'Mit Kosten', price: 'Preis', number: 'Zahl', date: 'Datum', bool: 'Ja/Nein' };
const eur = n => n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' }),
  gross = p => (p.net ? Math.round(p.v * 119) / 100 : p.v),
  def = n => S.fields.find(f => f.name.toLowerCase() === n.toLowerCase());
const num = t => {
  t = t.replace(/\s/g, '');
  t = /,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : /\.\d{1,2}$/.test(t) && !/\.\d+\./.test(t) ? t : t.replace(/[.,]/g, '');
  return t && !isNaN(t) ? +t : null;
};
const fmt = (type, v) =>
  v === undefined || v === null || v === ''
    ? ''
    : type === 'info'
      ? (k => (k?.pure ? eur(k.v) : String(v)))(costs(v, 'Preis')[0])
      : type === 'price' && typeof v === 'object'
        ? eur(gross(v))
        : type === 'date'
          ? nice(v)
          : type === 'bool'
            ? v
              ? 'Ja'
              : 'Nein'
            : String(v);
const raw = (type, v) =>
  type === 'info'
    ? String(v || '')
    : type === 'price' && v
      ? String(v.v).replace('.', ',') + (v.net ? ' netto' : '')
      : type === 'date' && v
        ? nice(v).slice(3)
        : fmt(type, v);
const PRICE = /(-?\d[\d.,]*)\s*(€|eur|euro)?\s*(netto|brutto|\+\s*mwst\.?)?\s*$/i;
// Text -> Wert der gewuenschten Art, null = passt nicht
function toVal(type, t) {
  t = t.trim();
  if (!t) return '';
  if (type === 'price') {
    const m = t.match(new RegExp('^' + PRICE.source, 'i')),
      n = m && num(m[1]);
    return n === null || !m ? null : { v: n, ...(/netto|mwst/i.test(m[3] || '') ? { net: true } : {}) };
  }
  if (type === 'date') {
    const d = parseDate(/\d\.\d+$/.test(t) && !/\.\d+\.\d+$/.test(t) ? t + '.' : t);
    return d.date || null;
  }
  if (type === 'bool') return /^(ja|j|x|vorhanden|1)$/i.test(t) ? true : /^(nein|n|0|nicht vorhanden)$/i.test(t) ? false : null;
  if (type === 'number') return /\d/.test(t) ? t : null;
  return t;
}
// "Platzmiete 450 netto": bekanntes Feld am Anfang suchen, sonst Art aus dem Wert erkennen
function parseField(t) {
  t = t.trim();
  const sw = t.match(/^(\d[\d.,]*\s*(?:€|eur|euro)?\s*(?:netto|brutto)?)\s+(?:für\s+)?(\p{L}[^\d]*)$/iu);
  if (
    sw &&
    (/€|eur|netto|brutto/i.test(sw[1]) || S.fields.some(f => MONEY.test(f.name) && f.name.toLowerCase() === sw[2].toLowerCase())) &&
    !/^(€|eur|euro|netto|brutto)/i.test(sw[2])
  )
    t = sw[2] + ' ' + sw[1];
  const al = t.match(/^\p{L}+/u)?.[0] || '',
    to = al && S.fields.find(f => kzs(f).includes(al.toLowerCase()))?.name;
  if (to && !def(al)) t = to + t.slice(al.length);
  const l = t.toLowerCase(),
    d = [...S.fields]
      .sort((a, b) => b.name.length - a.name.length)
      .find(f => l === f.name.toLowerCase() || [' ', ':', '='].some(c => l.startsWith(f.name.toLowerCase() + c)));
  if (d) {
    const v = t.slice(d.name.length).replace(/^[\s:=]+/, '');
    return { name: d.name, type: d.type, old: true, text: v, v: toVal(d.type, v) };
  }
  const mk = (name, type, v) =>
    (type === 'text' || type === 'number') && costs(v).length
      ? { name: name.replace(/[\s:=]+$/, '').trim(), type: 'info', text: v, v }
      : { name: name.replace(/[\s:=]+$/, '').trim(), type, text: v, v: toVal(type, v) };
  let m;
  if ((m = t.match(PRICE)) && (m[2] || m[3]) && m.index) return mk(t.slice(0, m.index), 'price', m[0]);
  if ((m = t.match(/^(.+?)[\s:=]+(ja|nein)$/i))) return mk(m[1], 'bool', m[2]);
  if ((m = t.match(/^(.+?)[\s:=]+(\d{1,2}\.\d{1,2}\.?(?:\d{2,4})?)$/)) && !costs(t).length && toVal('date', m[2])) return mk(m[1], 'date', m[2]);
  if ((m = t.match(/^(.+?):\s*(.+)$/))) return mk(m[1], /^\d[\d.,]*\s*\S{0,4}$/.test(m[2]) ? 'number' : 'text', m[2]);
  if ((m = t.match(/^(\D+?)\s+(\d[\d.,]*\s*\S{0,4})$/))) return mk(m[1], 'number', m[2]);
  if ((m = t.match(/^(\S+)\s+(.+)$/))) return mk(m[1], 'text', m[2]);
  return mk(t, 'text', '');
}
// "Kaution 1500 brutto + Miete 1000 € netto": getrennt wird nur, wo danach wirklich ein neues Feld anfaengt
const SEP = /\s*(?:\+|;|\n|,(?=\s)|\s&\s|\sund\s)\s*|(?<=netto|brutto|€)\s+(?=\p{L})/giu;
function parseFields(t) {
  const cut = [];
  let from = 0;
  for (const m of t.matchAll(SEP)) {
    const rest = t.slice(m.index + m[0].length),
      seg = rest.split(/^\d/.test(rest) ? /\+|;|\n|,\s|\sund\s/i : SEP)[0].trim();
    if (!seg || /^(mwst|netto|brutto|eur)/i.test(seg) || m.index <= from) continue;
    const d = parseField(seg),
      cur = parseField(t.slice(from, m.index)),
      own = S.fields.find(f => [' ', ':', '='].some(x => seg.toLowerCase().startsWith(f.name.toLowerCase() + x)));
    if (cur.type === 'info' && !MONEY.test(cur.name) && !/[;\n]/.test(m[0]) && (!own || DEP.test(own.name))) continue;
    if (cur.type === 'info' && !DEP.test(cur.name) && /^\d/.test(seg) && DEP.test(d.name) && !/[;\n]/.test(m[0])) continue;
    if (cur.type === 'info' && !/[;\n+]/.test(m[0]) && !d.old) continue;
    if ((d.old && d.text) || (/price|info/.test(d.type) && d.text) || (m[0].includes('+') && d.type === 'number')) {
      cut.push(t.slice(from, m.index));
      from = m.index + m[0].length;
    }
  }
  const all = [...cut, t.slice(from)].filter(x => x.trim()).map(parseField),
    money = all.some(d => d.type === 'price' || (d.type === 'info' && MONEY.test(d.name)));
  return all.map(d => (!d.old && money && d.type === 'number' && /^[\d.,]+$/.test(d.text) ? { ...d, type: 'price', v: toVal('price', d.text) } : d));
}
const shown = c => {
  const a = S.fields.filter(f => f.head || f.always || fmt(f.type, c.f[f.name]) !== ''),
    o = f => (f.head ? 0 : f.type === 'info' ? 1 : 2);
  return a.sort((x, y) => o(x) - o(y));
};
// Aufgabe mit Frist: "rueckruf 12.01. 15 uhr". Ohne erkanntes Datum bleibt der Text, wie er ist
function parseTask(v) {
  const d = parseDate(v, true);
  if (!d.own || !d.title) return { text: tidy(ex(v, 'tasks')), date: '', from: '', to: '', bis: false };
  return { text: d.title, date: d.date, from: d.from, to: d.to, bis: d.bis };
}
const taskWhen = t => (t.bis ? 'bis ' : '') + nice(t.date) + (t.from ? ', ' + t.from + (t.to ? '–' + t.to : '') + ' Uhr' : ''),
  late = t => !t.done && t.date && t.date < off(0),
  taskRaw = t => t.text + (t.date ? ` ${t.bis ? 'bis ' : ''}${dmy(t.date)}${t.from ? ' ' + t.from + (t.to ? '-' + t.to : '') + ' Uhr' : ''}` : '');
const when = d => nice(d.date) + (d.end ? ' bis ' + nice(d.end) : '') + (d.from ? ', ' + d.from + (d.to ? '–' + d.to : '') + ' Uhr' : '');

/* ---- Dateinamen ---- */
// Dateinamen: Art des Dokuments + Stand. "plakatgen unterz" -> Plakatiergenehmigung (unterzeichnet)
const DOCS0 = [
  ['Plakatiergenehmigung', /plakat\p{L}*[\s_-]*(?:gen|erlaub|bescheid)|sondernutzung/iu],
  ['Platzvertrag', /vertrag|mietvertr/i],
  ['Versicherungsnachweis', /versicher|haftpflicht/i],
  ['Sicherheitskonzept', /sicherheits?k/i],
  ['Lageplan', /lage\s*plan|lgpl/i],
  ['Stellplan', /stell\s*plan/i],
  ['Stromrechnung', /strom\s*re/i],
  ['Rechnung', /rechnung|invoice|^re[\s_-]?\d/i],
  ['Angebot', /angebot|offer/i],
  ['Bauabnahme', /abnahme/i],
  ['Antrag Hydrant', /hydrant/i],
  ['Quittung Kaution', /quittung|kaution/i],
  ['Plakatmotiv', /motiv/i],
  ['Genehmigung', /genehm|gestattung/i],
  ['Antrag', /antrag/i],
  ['Foto vom Platz', null],
  ['Straßensperrung', /sperrung/i],
  ['Reisegewerbekarte', /reisegew/i],
];
const TAGS0 = [
  ['unterzeichnet', /unterzeichnet|unterschrieben|unterschr\.?|unterz\.?|signiert|signed/i, 'ok'],
  ['Entwurf', /entwurf|draft/i, 'dep'],
  ['beantragt', /beantragt|eingereicht/i, 'dat'],
  ['genehmigt', /genehmigt/i, 'ok'],
  ['abgelehnt', /abgelehnt/i, 'no2'],
  ['offen', /offen|unbezahlt/i, 'zu'],
  ['bezahlt', /bezahlt|paid/i, 'ok'],
];
const AG = {
  unterzeichnet: ['Entwurf'],
  Entwurf: ['unterzeichnet'],
  beantragt: ['genehmigt', 'abgelehnt'],
  genehmigt: ['beantragt', 'abgelehnt', 'Entwurf'],
  abgelehnt: ['beantragt', 'genehmigt'],
  offen: ['bezahlt'],
  bezahlt: ['offen'],
};
const BUILT = Object.fromEntries([...DOCS0, ...TAGS0].filter(x => x[1]).map(x => [x[0], x[1].source]));
const reOf = (t, own) =>
  new RegExp(
    [t.o && BUILT[t.o], own && t.t.length > 3 && rx(t.t), ...kzs(t).map(q => '(?<![\\p{L}\\d])' + rx(q) + '(?![\\p{L}\\d])')].filter(Boolean).join('|') ||
      '(?!)',
    'iu',
  );
const docs = () => terms('files').map(t => [t.t, reOf(t, true)]),
  tags = () => terms('tags').map(t => [t.t, reOf(t, true), t.c || '']),
  against = n => {
    const L = terms('tags');
    return (AG[L.find(x => x.t === n)?.o] || []).map(o => L.find(x => x.o === o)?.t).filter(Boolean);
  };
const whole = re => new RegExp('(?<![\\p{L}\\d])(?:' + re.source + ')(?![\\p{L}\\d])', 'iu');
function parseFile(t, guess) {
  t = ex((t || '').trim(), 'files');
  if (guess) t = t.replace(/[_]+|-(?=\p{L})/gu, ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  const tgs = [];
  tags().forEach(([n, re]) => {
    const m = t.match(whole(re));
    if (m) {
      tgs.push(n);
      t = t.replace(m[0], ' ');
    }
  });
  t = t.replace(/(?<!\d)(20\d\d)-(\d\d)-(\d\d)(?!\d)/, (m, y, a, b) => {
    tgs.push(`${b}.${a}.${y}`);
    return ' ';
  });
  findDates(t)
    .filter(g => !g.multi)
    .reverse()
    .forEach(g => {
      tgs.push(g.text);
      t = t.slice(0, g.i) + ' ' + t.slice(g.i + g.len);
    });
  t = t
    .replace(/\(([^)]*)\)/g, (m, x) => {
      x.split(',')
        .map(y => y.trim())
        .filter(Boolean)
        .forEach(y => tgs.push(y));
      return ' ';
    })
    .replace(/\s+/g, ' ')
    .replace(/^[\s,–-]+|[\s,–-]+$/g, '');
  const known = S.cards.flatMap(c => c.files.map(f => f.name)).find(n => n.toLowerCase() === t.toLowerCase());
  if (known) return { name: known, tags: tgs };
  const d = docs().find(
    ([n, re]) =>
      n.toLowerCase() === t.toLowerCase() ||
      (re && (guess ? re.test(t) : t.length > 3 && !t.includes(' ') && new RegExp('^(?:' + re.source + ')\\p{L}*\\.?$', 'iu').test(t))),
  );
  if (guess && !d)
    return {
      name: /^(?:img|dsc|pxl|foto|photo|bild|p\d{6}|\d{8})/i.test(t)
        ? 'Foto vom Platz'
        : /^(?:scan|dok|doc|document|datei|unbenannt|whatsapp|\d)/i.test(t)
          ? ''
          : tidy(t),
      tags: tgs,
    };
  return { name: d ? d[0] : tidy(t), tags: tgs };
}
const size = n => (n < 1048576 ? Math.max(1, Math.ceil(n / 1024)) + ' KB' : (n / 1048576).toFixed(1).replace('.', ',') + ' MB'),
  fileName = f => `${f.name}${f.no ? ' ' + f.no : ''}${f.tags.length ? ' (' + f.tags.join(', ') + ')' : ''}${f.ext ? '.' + f.ext : ''}`,
  tagKind = t => tags().find(x => x[0] === t)?.[2] || (/^\d/.test(t) ? 'dat' : '');
const join = (a, b) => {
  const o = [...a];
  b.forEach(t => {
    against(t).forEach(x => {
      const i = o.indexOf(x);
      if (i >= 0) o.splice(i, 1);
    });
    if (!o.includes(t)) o.push(t);
  });
  return o;
};
// gleicher Name in derselben Karte bekommt eine Nummer
function number(c) {
  const n = {};
  c.files.forEach(f => {
    const k = f.name + '|' + f.ext + '|' + f.tags.join();
    n[k] = (n[k] || 0) + 1;
    f.no = n[k] > 1 ? n[k] : 0;
  });
}
