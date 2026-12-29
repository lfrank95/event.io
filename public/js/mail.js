'use strict';
/* Serienmail: Plaetze auf dem Board auswaehlen, jede Mail ansehen, einzeln mit kleiner Pause verschicken. */
const MAIL_DEFAULT = `<p>{{ANREDE}}</p>
<p>wir sind mit unserer Monster-Truck- und Stunt-Show {{ZEITRAUM_SATZ}} bei Ihnen in {{STADT}} zu Gast und würden uns freuen, Ihren Standort "{{ORT}}" als Veranstaltungsfläche nutzen zu dürfen.</p>
<p>{{FEIERTAG_HINWEIS}}</p>
<p>Einen Überblick über unsere Show, Ablauf und alle Eckdaten für Kooperationspartner finden Sie hier: <a href="{{PORTFOLIO_LINK}}">{{PORTFOLIO_LINK}}</a></p>
<p>Über eine kurze Rückmeldung würden wir uns sehr freuen.</p>
<p>Herzliche Grüße<br>{{ABSENDER_NAME}}</p>`;

/* ---------- Feiertage ---------- */
const LAND = [
  [1, 2, 'SN'],
  [3, 3, 'BB'],
  [4, 4, 'SN'],
  [6, 6, 'ST'],
  [7, 7, 'TH'],
  [8, 9, 'SN'],
  [10, 13, 'BE'],
  [14, 16, 'BB'],
  [17, 19, 'MV'],
  [20, 20, 'HH'],
  [21, 21, 'NI'],
  [22, 22, 'HH'],
  [23, 25, 'SH'],
  [26, 27, 'NI'],
  [28, 28, 'HB'],
  [29, 31, 'NI'],
  [32, 33, 'NW'],
  [34, 36, 'HE'],
  [37, 38, 'NI'],
  [39, 39, 'ST'],
  [40, 48, 'NW'],
  [49, 49, 'NI'],
  [50, 53, 'NW'],
  [54, 56, 'RP'],
  [57, 59, 'NW'],
  [60, 65, 'HE'],
  [66, 66, 'SL'],
  [67, 67, 'RP'],
  [68, 68, 'BW'],
  [69, 69, 'HE'],
  [70, 79, 'BW'],
  [80, 87, 'BY'],
  [88, 89, 'BW'],
  [90, 97, 'BY'],
  [98, 99, 'TH'],
];
const landOf = c => {
  const a = S.fields
    .filter(f => /adresse|anschrift/i.test(f.name))
    .map(f => String(c.f[f.name] || '').match(/\b(\d\d)\d{3}\b/)?.[1])
    .find(Boolean);
  return a ? LAND.find(l => +a >= l[0] && +a <= l[1])?.[2] || '' : '';
};
function easter(y) {
  const a = y % 19,
    b = Math.floor(y / 100),
    c = y % 100,
    d = b >> 2,
    e = b % 4,
    g = Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3),
    h = (19 * a + b - d - g + 15) % 30,
    l = (32 + 2 * e + 2 * (c >> 2) - h - (c % 4)) % 7,
    m = Math.floor((a + 11 * h + 22 * l) / 451),
    n = h + l - 7 * m + 114;
  return new Date(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}
function holiday(date, land) {
  const y = +date.slice(0, 4),
    e = easter(y),
    rel = n => {
      const d = new Date(e);
      d.setDate(d.getDate() + n);
      return ymd(d);
    },
    fix = date.slice(5);
  const all =
    { '01-01': 'Neujahr', '05-01': 'Tag der Arbeit', '10-03': 'Tag der Deutschen Einheit', '12-25': '1. Weihnachtstag', '12-26': '2. Weihnachtstag' }[fix] ||
    { [rel(-2)]: 'Karfreitag', [rel(1)]: 'Ostermontag', [rel(39)]: 'Christi Himmelfahrt', [rel(50)]: 'Pfingstmontag' }[date];
  if (all) return all;
  const some = [
    ['01-06', 'Heilige Drei Könige', 'BW BY ST'],
    ['08-15', 'Mariä Himmelfahrt', 'BY SL'],
    ['10-31', 'Reformationstag', 'BB MV SN ST TH HB HH NI SH'],
    ['11-01', 'Allerheiligen', 'BW BY NW RP SL'],
  ].find(x => x[0] === fix && land && x[2].includes(land));
  if (some) return some[1];
  if (date === rel(60) && land && 'BW BY HE NW RP SL'.includes(land)) return 'Fronleichnam';
  const bb = new Date(y, 10, 22);
  while (bb.getDay() !== 3) bb.setDate(bb.getDate() - 1);
  return land === 'SN' && date === ymd(bb) ? 'Buß- und Bettag' : '';
}

/* ---------- Text einer Mail ---------- */
function shows(c) {
  // alle Vorstellungstage und Zeitraeume eines Platzes
  const p = plan(c),
    days = [...p.events.filter(e => e.kind === 'show').map(e => e.date)],
    spans = p.spans.filter(e => e.kind === 'show').map(e => [e.from, e.to]);
  firm(c).forEach(d => (d.end ? spans.push([d.date, d.end]) : days.push(d.date)));
  const today = off(0); // frueher Gespieltes gehoert nicht in die Anfrage
  return { days: [...new Set(days)].filter(d => d >= today).sort(), spans: spans.filter(s => s[1] >= today) };
}
const longRange = s => (day(s[1]) - day(s[0])) / 864e5 > 7;
function when4mail(c) {
  const { days, spans } = shows(c);
  if (!days.length && !spans.length) return 'zu einem noch abzustimmenden Termin';
  if (!days.length && spans.length === 1) return `${longRange(spans[0]) ? 'an den Sonntagen im Zeitraum ' : ''}vom ${dmy(spans[0][0])} bis ${dmy(spans[0][1])}`;
  const l = [...days.map(dmy), ...spans.map(s => `${dmy(s[0])} bis ${dmy(s[1])}`)];
  return l.length === 1 ? `am ${l[0]}` : `an folgenden Tagen: ${l.join(', ')}`;
}
function hint4mail(c) {
  const { days, spans } = shows(c),
    sun = 'Ihre Kundenparkplätze stehen Ihnen unter der Woche uneingeschränkt zur Verfügung.',
    land = landOf(c);
  if (!days.length && spans.length)
    return { text: longRange(spans[0]) ? `Die Veranstaltung findet ausschließlich an den Sonntagen im genannten Zeitraum statt – ${sun}` : '', warn: '' };
  const rest = days.filter(d => day(d).getDay());
  if (!days.length) return { text: '', warn: '' };
  if (!rest.length) return { text: `Die Veranstaltung findet ausschließlich sonntags statt – ${sun}`, warn: '' };
  const h = rest.map(d => [d, holiday(d, land)]),
    no = h.filter(x => !x[1]);
  if (!no.length)
    return {
      text: `Da ${h.map(([d, n]) => `${dmy(d)} (${n})`).join(', ')} auf einen gesetzlichen Feiertag fällt, bitten wir Sie kurz zu bestätigen, dass die Parkplätze auch an diesem Tag zur Verfügung stehen.`,
      warn: '',
    };
  return {
    text: '',
    warn: `${no.map(x => nice(x[0])).join(', ')}: weder Sonntag noch Feiertag${land ? '' : ' (ohne Postleitzahl in der Adresse kenne ich das Bundesland nicht)'}. Bitte prüfen.`,
  };
}
const surname = n => (n || '').trim().match(/((?:(?:von|van|de|der|den|dem|zu|zum|zur)\s+)*\S+)$/i)?.[1] || '';
const MERGE = {
  ANREDE: (c, r) =>
    r.anrede === 'Herr'
      ? `Sehr geehrter Herr ${surname(r.name)},`
      : r.anrede === 'Frau'
        ? `Sehr geehrte Frau ${surname(r.name)},`
        : r.anrede && r.name
          ? `Guten Tag ${r.name},`
          : 'Sehr geehrte Damen und Herren,',
  ZEITRAUM_SATZ: when4mail,
  STADT: c => c.city,
  ORT: c => c.place,
  PLATZTYP: c => c.f.Platztyp || 'Fläche',
  FEIERTAG_HINWEIS: c => hint4mail(c).text,
  PORTFOLIO_LINK: () => MAIL.link,
  ABSENDER_NAME: () => SYNC?.smtp?.senderName || S.org,
};
// Ohne hinterlegten Link faellt der ganze Absatz weg, statt ins Leere zu zeigen
const mailHtml = (c, r) =>
  (MAIL.template || MAIL_DEFAULT)
    .replace(/<p>(?:(?!<\/p>)[\s\S])*<\/p>/g, p => (!MAIL.link && p.includes('{{PORTFOLIO_LINK}}') ? '' : p))
    .replace(/\{\{([A-Z_]+)\}\}/g, (m, k) => (MERGE[k] ? esc(MERGE[k](c, r)) : m))
    .replace(/<p>\s*<\/p>/g, '');
/* ---------- Auswaehlen ---------- */
let picking = null; // Set der ausgewaehlten Plaetze
const mailTo = c => c.people.filter(p => list(p.mail).length).sort((a, b) => n01(b.main) - n01(a.main));
function pickMode(on) {
  picking = on ? new Set() : null;
  $('board').classList.toggle('sel', on);
  $('selbar').hidden = !on;
  $('b-mail').textContent = on ? 'Auswahl beenden' : 'Serienmail';
  paintPick();
  if (on)
    mo(
      $('selbar'),
      [
        { opacity: 0, transform: 'translateY(14px)' },
        { opacity: 1, transform: 'none' },
      ],
      240,
    );
}
function paintPick() {
  document.querySelectorAll('#board .card').forEach(e => e.classList.toggle('on', !!picking?.has(+e.dataset.card)));
  if (!picking) return;
  $('sel-n').textContent = picking.size ? `${picking.size} ${picking.size === 1 ? 'Platz' : 'Plätze'} ausgewählt` : 'Tippe Plätze an';
  $('sel-go').disabled = !picking.size;
}
$('b-mail').onclick = () => pickMode(!picking);
$('sel-x').onclick = () => pickMode(false);
$('sel-all').onclick = () => {
  S.cards.filter(c => !isCity(c) && mailTo(c).length && !COLS[c.col]?.[2]).forEach(c => picking.add(c.id));
  paintPick();
};
$('board').addEventListener(
  'pointerdown',
  e => {
    if (picking) e.stopImmediatePropagation();
  },
  true,
);
$('board').addEventListener(
  'click',
  e => {
    if (!picking) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const c = e.target.closest('.card'),
      t = e.target.closest('.city');
    const ids = c ? [+c.dataset.card] : t ? idsOf(t) : [];
    const all = ids.every(i => picking.has(i));
    ids.forEach(i => (all ? picking.delete(i) : picking.add(i)));
    paintPick();
  },
  true,
);
new MutationObserver(() => {
  if (picking) paintPick();
}).observe($('board'), { childList: true });

/* ---------- Ansehen und senden ---------- */
let MM = [],
  mAt = 0,
  sending = false;
$('sel-go').onclick = () => {
  MM = [...picking]
    .map(id => S.cards.find(c => c.id === id))
    .filter(Boolean)
    .map(c => {
      const p = mailTo(c)[0];
      return { c, on: !!p, who: p?.id || 0, name: '', mail: '', done: '' };
    });
  mAt = 0;
  drawMail();
  $('mail').showModal();
};
const target = m => {
  const p = m.c.people.find(x => x.id === m.who);
  return p
    ? { anrede: p.anrede, name: p.name, mail: list(p.mail)[0] }
    : { anrede: /^herr\s/i.test(m.name) ? 'Herr' : /^frau\s/i.test(m.name) ? 'Frau' : '', name: m.name.replace(/^(herr|frau)\s+/i, ''), mail: m.mail };
};
function drawMail() {
  const okay = MM.filter(m => m.on && !m.done && /\S@\S/.test(target(m).mail || ''));
  $('ml').innerHTML = MM.map((m, i) => {
    const w = hint4mail(m.c).warn,
      t = target(m);
    return `<button data-i="${i}" ${i === mAt ? 'aria-current="true"' : ''}><b>${esc(titleOf(m.c))}</b><small>${esc(t.mail || 'keine Mail-Adresse')}</small><span class="kc">${m.done === 'ok' ? bdg('gesendet', 'ok') : m.done ? bdg(esc(m.done), 'no2') : m.on ? '' : bdg('wird übersprungen', 'dep')}${w && !m.done ? bdg('prüfen', 'zu') : ''}</span></button>`;
  }).join('');
  const m = MM[mAt],
    r = target(m),
    w = hint4mail(m.c).warn,
    sh = shows(m.c);
  $('mp').innerHTML =
    `<label class="mit"><input type="checkbox" id="mm-on" ${m.on ? 'checked' : ''} ${m.done === 'ok' ? 'disabled' : ''} style="width:22px;min-height:22px;margin:0;accent-color:var(--acc)">An diesen Platz senden</label>
    <div class="g"><label class="${m.who ? 'w' : ''}">An<select id="mm-who">${mailTo(m.c)
      .map(
        p =>
          `<option value="${p.id}" ${p.id === m.who ? 'selected' : ''}>${esc([p.anrede, p.name].filter(Boolean).join(' ') || p.org || p.role)} (${esc(list(p.mail)[0])})</option>`,
      )
      .join(
        '',
      )}<option value="0" ${m.who ? '' : 'selected'}>Andere Adresse</option></select></label>${m.who ? '' : `<label>Name<input id="mm-name" value="${esc(m.name)}" placeholder="Frau Klein"></label><label class="w">E-Mail<input id="mm-mail" inputmode="email" value="${esc(m.mail)}"></label>`}</div>
    <p class="small dim" style="margin:0">Betreff: ${esc(subject(m.c))}${sh.days.length || sh.spans.length ? ' · mit Kalendereinladung' : ''} · Kopie an dich</p>${w ? `<p class="wrn">${esc(w)}</p>` : ''}<div class="mtx" id="mm-text"></div>`;
  const f = document.createElement('iframe');
  f.sandbox = '';
  f.title = 'Vorschau';
  f.style.cssText = 'border:0;width:100%;height:330px;background:#fff;display:block';
  f.srcdoc = `<body style="font:15px/1.55 system-ui,sans-serif;margin:0;color:#1b1f27">${mailHtml(m.c, r)}`;
  $('mm-text').append(f);
  $('mm-go').textContent = okay.length === 1 ? '1 Mail senden' : `${okay.length} Mails senden`;
  $('mm-go').disabled = sending || !okay.length;
}
const subject = c => `Anfrage: Nutzung ${c.place} in ${c.city}`;
$('ml').onclick = e => {
  const b = e.target.closest('[data-i]');
  if (b) {
    mAt = +b.dataset.i;
    drawMail();
  }
};
$('mp').addEventListener('change', e => {
  const m = MM[mAt];
  if (e.target.id === 'mm-on') m.on = e.target.checked;
  else if (e.target.id === 'mm-who') {
    m.who = +e.target.value;
    m.on = true;
  } else if (e.target.id === 'mm-name') m.name = e.target.value.trim();
  else if (e.target.id === 'mm-mail') {
    m.mail = e.target.value.trim();
    m.on = !!m.mail;
  }
  drawMail();
});
$('mm-go').onclick = async () => {
  const todo = MM.filter(m => m.on && !m.done && /\S@\S/.test(target(m).mail || ''));
  sending = true;
  let n = 0;
  for (const m of todo) {
    $('mm-hint').textContent = `Sende ${++n} von ${todo.length} …`;
    mAt = MM.indexOf(m);
    drawMail();
    const r = target(m);
    try {
      await call(
        'send_mail',
        { to: r.mail, toName: [r.anrede, r.name].filter(Boolean).join(' '), subject: subject(m.c), html: mailHtml(m.c, r), place: m.c.id },
        { timeout: 60000 },
      );
      m.done = 'ok';
      m.c.tasks.push(T('Anfrage-Mail versendet', true));
      touch(m.c);
      save();
    } catch (e) {
      m.done = e.message;
    }
    drawMail();
    if (n < todo.length) await new Promise(r => setTimeout(r, 1500));
  }
  sending = false;
  const bad = todo.filter(m => m.done !== 'ok').length;
  $('mm-hint').textContent = bad ? `${bad} nicht gesendet, siehe links.` : 'Alles gesendet.';
  todo.forEach(m => {
    if (m.done !== 'ok') {
      m.err = m.done;
    }
  });
  drawMail();
  draw();
  if (!bad) pickMode(false);
};
$('mail').addEventListener('close', () => {
  $('mm-hint').textContent = '';
});
