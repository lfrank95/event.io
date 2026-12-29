'use strict';
/* Oberflaeche. Sie aendert S und COLS und ruft draw(); gespeichert wird automatisch (siehe store.js). */
/* ---- Zeichnen ---- */
function draw() {
  LS.set('sort', S.sort);
  save();
  if (view === 'people') drawPeople();
  if (view === 'settings' && !document.activeElement?.closest?.('#sp')) drawSets();
  const live = view === 'board' && !open && !!$('board').firstChild,
    old = {};
  if (live)
    document.querySelectorAll('#board .card').forEach(e => {
      const b = e.getBoundingClientRect();
      old[e.dataset.card] = [b.top, e.closest('.col').dataset.c, e.querySelector('.prog i')?.style.width];
    });
  const ae = document.activeElement,
    f = ae?.dataset?.card,
    fc = ae?.dataset?.ids?.split(',')[0],
    pos = [...document.querySelectorAll('.lst')].map(l => (l.scrollHeight - l.scrollTop - l.clientHeight < 8 ? null : l.scrollTop));
  const cnt = COLS.map((x, i) => S.cards.filter(c => c.col === i).length);
  $('pipe').innerHTML = COLS.map(([n, c], i) => `<button data-go="${i}" style="--c:${c}"><b>${cnt[i]}</b> ${n}</button>`).join('');
  if ($('flow').children.length !== COLS.length) $('flow').innerHTML = '<i></i>'.repeat(COLS.length);
  COLS.forEach(([n, c], i) => {
    const e = $('flow').children[i];
    e.style.setProperty('--c', c);
    e.style.flexGrow = cnt[i];
  });
  $('board').innerHTML = COLS.map(([n, c], i) => {
    const gs = groups(i);
    return (
      `<div class="col" data-c="${i}" style="--c:${c}"><h2>${n}<span class="dim">${gs.reduce((a, g) => a + g.cards.length, 0)}</span></h2><div class="lst">` +
      gs
        .map(
          g =>
            `<button class="city" data-city="${esc(g.city)}" data-ids="${g.cards.map(x => x.id)}" data-col="${i}" title="Verschieben oder umbenennen"><span class="cn">${IC.pin}${esc(g.city)}</span><span>${g.cards.length}</span></button>` +
            g.cards
              .map(x => {
                const o = x.tasks.filter(t => !t.done).length,
                  pl = plan(x),
                  d = [...x.dates.filter(e => !e.done), ...firm(x).map(e => ({ ...e, kind: 'show' })), ...pl.events.filter(e => e.kind === 'show')]
                    .filter(e => (e.end || e.date) >= off(0))
                    .sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from))[0];
                LAST = pl.last;
                return `<button class="card" data-card="${x.id}"><span class="ttl"><span>${esc(x.place)}</span>${S.sort === 'recent' ? `<i title="zuletzt bearbeitet">${age(x.at)}</i>` : ''}</span><span class="kc">${[...(n => (n ? [bdg(n + ' überfällig', 'no2')] : []))(x.tasks.filter(late).length), o ? bdg(o + ' offen', 'todo') : x.tasks.length ? bdg('alles erledigt', 'ok') : '', d ? bdg((d.kind ? 'Vorstellung ' : '') + nice(d.date) + (d.from ? ', ' + d.from : ''), 'dat') : '', ...S.fields.filter(q => q.board && fmt(q.type, x.f[q.name])).map(q => bdg(esc(q.name) + ' ' + esc(brief(q, x.f[q.name])), 'eur'))].join('') || '<small>noch leer</small>'}</span>${x.tasks.length ? `<span class="prog" aria-hidden="true"><i style="width:${((x.tasks.length - o) / x.tasks.length) * 100}%"></i></span>` : ''}</button>`;
              })
              .join(''),
        )
        .join('') +
      `</div><button class="plus" data-new="${i}">+ Platz</button></div>`
    );
  }).join('');
  $('board').style.setProperty('--bh', Math.max(300, innerHeight - $('board').getBoundingClientRect().top - scrollY - 24) + 'px');
  document
    .querySelectorAll('.lst')
    .forEach((l, i) => (l.scrollTop = pos[i] === null || pos[i] === undefined ? (S.sort === 'abc' && pos[i] === undefined ? 0 : l.scrollHeight) : pos[i]));
  [...$('sort').children].forEach(b => b.setAttribute('aria-pressed', b.dataset.s === S.sort));
  if (live && Object.keys(old).length)
    document.querySelectorAll('#board .card').forEach(e => {
      const o = old[e.dataset.card],
        b = e.getBoundingClientRect().top;
      if (!o) {
        rise(e);
        flash(e);
        return;
      }
      if (o[1] !== e.closest('.col').dataset.c) {
        mo(
          e,
          [
            { opacity: 0, transform: `translateX(${+o[1] < +e.closest('.col').dataset.c ? -28 : 28}px)` },
            { opacity: 1, transform: 'none' },
          ],
          280,
        );
        flash(e);
      } else if (Math.abs(o[0] - b) > 1 && Math.abs(o[0] - b) < 1600) mo(e, [{ transform: `translateY(${o[0] - b}px)` }, { transform: 'none' }], 280);
      const pr = e.querySelector('.prog i');
      if (pr && o[2] && o[2] !== pr.style.width) mo(pr, [{ width: o[2] }, { width: pr.style.width }], 400);
    });
  if (f) document.querySelector(`#${view} [data-card="${f}"]`)?.focus();
  if (fc) [...document.querySelectorAll('.city')].find(b => b.dataset.ids.split(',').includes(fc))?.focus();
  const m = new Date();
  m.setDate(1);
  m.setMonth(m.getMonth() + month);
  const key = ymd(m).slice(0, 7),
    inCal = S.cards.filter(c => COLS[c.col] && !COLS[c.col][2]),
    pls = inCal.map(plan),
    showT = d => 'Vorstellung' + (d.note ? ` (${d.note})` : ''),
    spans = [
      ...pls.flatMap(x => x.spans),
      ...inCal.flatMap(c =>
        firm(c)
          .filter(d => d.end)
          .map(d => ({ from: d.date, to: d.end, title: esc(showT(d)), kind: 'show', c })),
      ),
      ...S.cards.flatMap(c => c.dates.filter(d => d.end).map(d => ({ from: d.date, to: d.end, title: esc(d.title), kind: 'dt', c }))),
    ],
    all = [
      ...S.cards.flatMap(c => c.tasks.filter(t => t.date && !t.done).map(t => ({ ...t, title: t.text, kind: 'todo', c, sub: late(t) ? 'überfällig' : '' }))),
      ...S.cards.flatMap(c => c.dates.filter(d => !d.end || innerWidth < 820).map(d => ({ ...d, c, kind: d.done ? 'past' : '' }))),
      ...inCal.flatMap(c =>
        firm(c)
          .filter(d => !d.end || innerWidth < 820)
          .map(d => ({ ...d, title: showT(d), c, kind: 'show' })),
      ),
      ...pls.flatMap(x => x.events),
    ].sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from)),
    ev = all.filter(d => d.date.startsWith(key));
  const nav = `<div class="mon"><h2>${MON[m.getMonth()]} ${m.getFullYear()}</h2><button data-mon="-1" aria-label="Voriger Monat">‹</button><button data-mon="0">Heute</button><button data-mon="1" aria-label="Nächster Monat">›</button></div>`,
    wo = c => `${esc(titleOf(c))}`;
  if (innerWidth >= 820) {
    const st = new Date(m);
    st.setDate(1 - ((st.getDay() + 6) % 7));
    const wk = [];
    for (let w = new Date(st); w < new Date(m.getFullYear(), m.getMonth() + 1, 1); w.setDate(w.getDate() + 7))
      wk.push(
        [...Array(7)].map((_, i) => {
          const d = new Date(w);
          d.setDate(d.getDate() + i);
          return ymd(d);
        }),
      );
    $('cal').innerHTML =
      nav +
      `<div class="grid"><div class="wd">${[1, 2, 3, 4, 5, 6, 0].map(i => `<span>${WD[i]}</span>`).join('')}</div>` +
      wk
        .map(ds => {
          const lanes = [];
          let bars = '';
          spans
            .filter(x => x.from <= ds[6] && x.to >= ds[0])
            .sort((a, b) => a.from.localeCompare(b.from))
            .forEach(x => {
              const a = Math.max(0, ds.indexOf(x.from)),
                b = ds.includes(x.to) ? ds.indexOf(x.to) : 6;
              let l = lanes.findIndex(e => e < a);
              if (l < 0) l = lanes.length;
              lanes[l] = b;
              bars += `<button class="barx ${x.kind} ${ds.includes(x.from) ? 's' : ''} ${ds.includes(x.to) ? 'e' : ''}" style="grid-column:${a + 1}/${b + 2};grid-row:${l + 2}" data-card="${x.c.id}" title="${x.title}, ${wo(x.c)}, ${dmy(x.from)} bis ${dmy(x.to)}">${x.title}, ${wo(x.c)}</button>`;
            });
          return `<div class="wk">${ds.map((d, i) => `<span class="dn ${d.startsWith(key) ? '' : 'o'} ${d === off(0) ? 't' : ''}" style="grid-column:${i + 1};grid-row:1"><b>${+d.slice(8)}</b></span>`).join('')}${bars}${ds
            .map((d, i) =>
              all
                .filter(e => e.date === d)
                .map(
                  (e, n) =>
                    `<button class="evx ${e.kind || ''}" style="grid-column:${i + 1};grid-row:${lanes.length + 2 + n}" data-card="${e.c.id}" title="${esc(e.title)}, ${wo(e.c)}${e.sub ? ', ' + e.sub : ''}"><b>${e.from ? e.from + ' ' : ''}${esc(e.title)}</b>${wo(e.c)}</button>`,
                )
                .join(''),
            )
            .join('')}</div>`;
        })
        .join('') +
      '</div>';
  } else {
    const inM = spans.filter(x => x.from.slice(0, 7) <= key && x.to.slice(0, 7) >= key);
    $('cal').innerHTML =
      nav +
      (inM.length
        ? `<div class="sps">${inM.map(x => `<button class="barx s e ${x.kind}" data-card="${x.c.id}"><b>${x.title}</b> ${dmy(x.from)} bis ${dmy(x.to)}<small>${wo(x.c)}</small></button>`).join('')}</div>`
        : '') +
      ([...new Set(ev.map(e => e.date))]
        .map(
          d =>
            `<div class="day"><time>${+d.slice(8)}<small>${WD[day(d).getDay()]}</small></time><div>${ev
              .filter(e => e.date === d)
              .map(
                e =>
                  `<button class="ev ${e.kind || ''}" data-card="${e.c.id}"><i>${e.from || 'ganzt.'}</i><span>${esc(e.title)}<small>${wo(e.c)}${e.sub ? ', ' + e.sub : ''}</small></span></button>`,
              )
              .join('')}</div></div>`,
        )
        .join('') || '<p class="dim">Keine Termine in diesem Monat.</p>');
  }
  drawViewers();
  if (open) drawCard();
}
const fld = (k, l, v, w, x = '') => `<label class="${w ? 'w' : ''}">${l}<input id="e-${k}" value="${esc(v)}" ${x}></label>`;
const list = s =>
  (s || '')
    .split(/[,;\n]+/)
    .map(x => x.trim())
    .filter(Boolean);
const reach = p =>
  list(p.tel)
    .map(t => `<a class="call" tabindex="-1" href="tel:${esc(t.replace(/[^\d+]/g, ''))}" aria-label="Anrufen ${esc(t)}">${IC.tel}<span>${esc(t)}</span></a>`)
    .join('') +
  list(p.mail)
    .map(
      t =>
        `<button class="call" tabindex="-1" data-copy="${esc(t)}" aria-label="${esc(t)} kopieren"><svg viewBox="0 0 24 24"><path d="M9 9h11v11H9zM5 15H4V4h11v1"/></svg><span>${esc(t)}</span></button>`,
    )
    .join('');
function drawCard() {
  const c = card();
  if (!c) return;
  $('card').style.setProperty('--c', colOf(c));
  $('card').classList.toggle('town', isCity(c));
  const seen = drawCard.id === c.id ? drawCard.keys : null,
    keysNow = () => [...document.querySelectorAll('#card .row')].filter(x => x.dataset.k && x.dataset.k !== 'fields').map(x => [x.dataset.k + x.dataset.id, x]);
  queueMicrotask(() => {
    if (open !== c.id) return;
    const k = keysNow();
    if (seen)
      k.forEach(([n, x]) => {
        if (!seen.has(n)) rise(x);
      });
    drawCard.keys = new Set([...(seen || []), ...k.map(x => x[0])]);
    drawCard.id = c.id;
  });
  LAST = plan(c).last;
  $('c-h').innerHTML = isCity(c)
    ? `${esc(c.city)} <span class="sep">–</span> ganze Stadt`
    : `<button id="c-loc" title="Stadt oder Platz ändern">${esc(c.city)} <span class="sep">–</span> ${esc(c.place)}</button>`;
  const todo = [...c.tasks, ...c.dates];
  $('t-n').textContent = todo.length ? `${todo.filter(t => t.done).length} von ${todo.length} erledigt` : '';
  const line = (k, o, main, extra = '', pre = '', cls = '') =>
    edit && edit.k === k && edit.id === o.id
      ? editor(k, o)
      : `<li class="row ${cls}" data-k="${k}" data-id="${o.id}">${pre}<button class="flat main">${main}</button>${extra}</li>`;
  $('l-tasks').innerHTML = c.tasks
    .map(t =>
      line(
        'tasks',
        t,
        esc(t.text) + (t.date ? `<span class="kc">${bdg(taskWhen(t) + (late(t) ? ' <em>überfällig</em>' : ''), late(t) ? 'no2' : 'dat')}</span>` : ''),
        '',
        `<button class="flat chk" tabindex="-1" aria-label="${t.done ? 'Wieder öffnen' : 'Abhaken'}">${t.done ? IC.on : IC.box}</button>`,
        t.done ? 'x' : '',
      ),
    )
    .join('');
  $('l-dates').innerHTML = [...c.dates]
    .sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from))
    .map(d =>
      line(
        'dates',
        d,
        `${esc(d.title)}<span class="kc">${bdg(nice(d.date) + (d.end ? ' bis ' + nice(d.end) : ''), 'dat')}${d.from ? bdg(d.from + (d.to ? ' bis ' + d.to : '') + ' Uhr') : ''}</span>`,
        '',
        `<button class="flat chk" tabindex="-1" aria-label="${d.done ? 'Wieder öffnen' : 'Abhaken'}">${d.done ? IC.on : IC.box}</button>`,
        d.done ? 'x' : '',
      ),
    )
    .join('');
  drawShows(c, line);
  drawFields();
  $('l-people').innerHTML = c.people
    .map(p =>
      line(
        'people',
        p,
        `${esc([p.anrede, p.name].filter(Boolean).join(' ') || p.org) || 'Ohne Namen'}${
          p.job || p.main || p.role || (p.org && p.name)
            ? `<span class="kc">${p.main ? bdg('Hauptkontakt', 'ok') : ''}${p.job
                .split(/,\s*/)
                .filter(Boolean)
                .map(x => bdg(esc(x), 'zu'))
                .join('')}${p.org && p.name ? bdg(esc(p.org), 'org') : ''}${p.role ? bdg(esc(p.role)) : ''}</span>`
            : ''
        }`,
        p.tel || p.mail ? `<div class="chips">${reach(p)}</div>` : '',
        `<span class="av" aria-hidden="true">${initials(p.name || p.org)}</span>`,
      ),
    )
    .join('');
  if (edit?.k === 'files') wireFile();
  if (edit?.k === 'people') {
    combo($('e-job'), jobIdeas($('e-job')), () => $('e-job').focus());
    combo($('e-org'), orgIdeas, () => $('e-org').focus());
  }
  if (look) drawOv();
}
// Geplantes zuerst (naechste oben), darunter Gewesenes (letzte oben). Was in der Platzmiete steht, erscheint von selbst mit.
let allPast = false;
function drawShows(c, line) {
  const pl = plan(c),
    today = off(0),
    all = [
      ...c.shows,
      ...pl.events.filter(e => e.kind === 'show').map(e => ({ date: e.date, end: '', from: '', note: '', src: e.src })),
      ...pl.spans.filter(e => e.kind === 'show').map(e => ({ date: e.from, end: e.to, from: '', note: '', src: e.src })),
    ].sort((a, b) => (a.date + a.from).localeCompare(b.date + b.from)),
    next = all.filter(d => (d.end || d.date) >= today),
    past = all.filter(d => (d.end || d.date) < today).reverse(),
    row = (d, old) => {
      const main = `${esc(showDay(d))}${d.from || d.note || d.src ? `<span class="kc">${d.from ? bdg(d.from + (d.to ? ' bis ' + d.to : '') + ' Uhr', 'dat') : ''}${d.note ? bdg(esc(d.note)) : ''}${d.src ? bdg('aus ' + esc(d.src)) : ''}</span>` : ''}`;
      return d.src
        ? `<li class="row ${old ? 'old' : ''}"><button class="flat main" data-src="${esc(d.src)}">${main}</button></li>`
        : line('shows', d, main, '', '', old ? 'old' : '');
    },
    few = allPast || past.length <= 4 ? past : past.slice(0, 3);
  $('w-n2').textContent = [next.length && next.length + ' geplant', past.length && past.length + ' gewesen'].filter(Boolean).join(', ');
  $('l-shows').innerHTML =
    next.map(d => row(d)).join('') +
    (past.length
      ? `<li class="sub">Gewesen</li>${few.map(d => row(d, 1)).join('')}${few.length < past.length ? `<li><button class="flat small" data-past>Alle ${past.length} zeigen</button></li>` : ''}`
      : '');
}
let fe = null,
  feBase = '';
function drawFields() {
  const c = card();
  const one = f => {
    const v = c.f[f.name],
      t = fmt(f.type, v);
    if (f.type === 'info' && !f.head)
      return fe === f.name
        ? `<li class="big ed"><label>${esc(f.name)}<div class="cb"><textarea id="fe" rows="2" role="combobox" enterkeyhint="done" autocomplete="off" placeholder="${esc({ Platzmiete: '250 netto, 10.01 + 17.01, kaution 500', Strom: '63 A, 180 € Pauschale', Wasser: 'Hydrant beantragen 1000 € Kaution, 100 € Miete + Verbrauch', Plakatierung: '50 din a1 50 cent pro plakat pro tag 1.6. bis 14.6.' }[f.name] || 'Text und Kosten')}">${esc(v || '')}</textarea></div></label><p class="hint" id="h-fe"></p></li>`
        : `<li class="row big" data-k="fields" data-id="${esc(f.name)}"><button class="flat main"><span>${esc(f.name)}</span>${t ? badges(v, f.name) : '<b class="no">eintragen</b>'}</button></li>`;
    return fe === f.name
      ? `<li class="fe" ${f.head ? `data-h="${esc(f.name)}"` : ''}>${f.head ? '' : `<span class="dim">${esc(f.name)}</span>`}<div class="cb"><input id="fe" value="${esc(raw(f.type, v))}" aria-label="${esc(f.name)}" autocomplete="off" role="combobox" placeholder="${f.head ? esc(f.name) : { price: '450 oder 450 netto', date: '5.1.' + day(off(8)).getFullYear(), bool: 'ja oder nein', number: 'Zahl' }[f.type] || ''}"></div><p class="hint" id="h-fe"></p></li>`
      : `<li class="row" data-k="fields" data-id="${esc(f.name)}"><button class="flat main" ${f.head ? `aria-label="${esc(f.name)}: ${esc(t) || 'eintragen'}"` : ''}>${f.head ? '' : `<span>${esc(f.name)}</span>`}<b class="${t ? '' : 'no'}">${esc(t) || (f.head ? esc(f.name) + ' ' : '') + 'eintragen'}</b></button></li>`;
  };
  $('l-head').innerHTML = shown(c)
    .filter(f => f.head)
    .map(one)
    .join('');
  $('l-fields').innerHTML = shown(c)
    .filter(f => !f.head)
    .map(one)
    .join('');
  let t = 0,
    back = 0;
  const run = [];
  S.fields
    .filter(f => c.f[f.name])
    .forEach(f => {
      const ks = f.type === 'price' ? [{ total: gross(c.f[f.name]), dep: DEP.test(f.name) }] : f.type === 'info' ? costs(c.f[f.name], f.name) : [];
      ks.forEach(k => {
        if (k.dep && !(f.sum && DEP.test(f.name))) back += k.total || 0;
        else if (!f.sum) return;
        else if (k.total === null) run.push(`${f.name} ${k.run}`);
        else t += k.total;
      });
    });
  $('sum').innerHTML =
    t || back || run.length
      ? `<div class="sum"><p><span>Kosten zusammen</span><span><b>${eur(t)}</b><small>${eur(t / 1.19)} netto</small></span></p>${run.length ? `<p><span>Kommt laufend dazu</span><span class="ri">${run.map(esc).join('<br>')}</span></p>` : ''}${back ? `<p><span>Kaution, kommt zurück</span><span>${eur(back)}</span></p>` : ''}</div>`
      : '';
  $('l-files').innerHTML = c.files
    .map(f =>
      edit?.k === 'files' && edit.id === f.id
        ? editor('files', f)
        : `<li class="row" data-k="files" data-id="${f.id}"><span class="xt ${/pdf/.test(f.ext) ? 'pdf' : /jpe?g|png|heic|webp/.test(f.ext) ? 'img' : ''}" aria-hidden="true">${esc(f.ext || '?')}</span><button class="flat main">${esc(f.name)}${f.no ? ' ' + f.no : ''}<span class="kc">${f.tags.map(t => bdg(esc(t), tagKind(t))).join('')}<small>${size(f.size)}</small></span></button>${f.up ? `<span class="upb"><i data-up="${f.id}" style="width:${f.up}%"></i></span>` : `<a class="flat small opn" tabindex="-1" target="_blank" rel="noopener" href="api.php?action=download_file&inline=1&id=${f.id}">Öffnen</a>`}</li>`,
    )
    .join('');
  if (document.activeElement !== $('note') || $('note').value.trim() === noteBase) {
    if ($('note').value !== c.note) $('note').value = c.note;
    noteBase = c.note;
  }
  $('jump').innerHTML = [
    ['tasks', 'Aufgaben und Termine', [...c.tasks, ...c.dates].filter(t => !t.done).length],
    ['shows', 'Vorstellungen', c.shows.length],
    ['people', 'Kontakte', c.people.length],
    ['fields', 'Details', Object.values(c.f).filter(v => v !== '' && v !== undefined).length],
    ['note', 'Notiz', 0],
    ['files', 'Dateien', c.files.length],
  ]
    .filter(([k]) => !isCity(c) || !/shows|fields/.test(k))
    .map(([k, t, n]) => `<button data-j="${k}">${t}${n ? ` <span class="dim">${n}</span>` : ''}</button>`)
    .join('');
}
function editField(n) {
  if (look) setLook(false, 'fields');
  const f = def(n),
    c = card();
  if (f.type === 'bool' && typeof c.f[n] === 'boolean') {
    setField(n, !c.f[n]);
    rowBtn('fields', n)?.focus();
    home();
    return;
  }
  fe = n;
  feBase = enc(c.f[n]);
  drawFields();
  const i = $('fe'),
    op = () => {
      const pre = i.value.slice(0, op.cut?.() || 0),
        has = pre.toLowerCase();
      return vals(f)
        .filter(x => !has.includes(x.toLowerCase()))
        .map(x => pre + x);
    };
  op.open = true;
  if (f.type === 'info') op.cut = () => lastCut(i.value, /,(?!\d)\s*|\n|\+\s*/g);
  combo(i, op, () => (f.type === 'info' ? i.focus() : saveField(0)));
  i.focus();
  if (f.type === 'info') i.setSelectionRange(i.value.length, i.value.length);
  else i.select();
  const say = () => {
    const v = toVal(f.type, i.value),
      h = $('h-fe');
    h.classList.toggle('bad', v === null);
    if (f.type === 'info') {
      const k = costs(i.value, f.name);
      h.innerHTML =
        badges(i.value, f.name) +
        (k.some(x => x.wait) && !RENT.test(f.name) ? '<span class="wt">Zeitraum oder Tage dazuschreiben, dann steht hier der Endpreis.</span>' : '');
      return;
    }
    h.textContent =
      v === null
        ? `Das passt nicht zu „${TYPES[f.type]}“.`
        : f.type === 'price' && v
          ? v.net
            ? `${eur(gross(v))} brutto`
            : `${eur(v.v / 1.19)} netto`
          : f.type === 'date' && v
            ? nice(v)
            : '';
  };
  i.oninput = say;
  say();
  i.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      saveField(0);
    } else if (e.key === 'Tab' && !e.defaultPrevented) {
      e.preventDefault();
      saveField(e.shiftKey ? -1 : 1);
    }
  };
  i.onblur = () =>
    setTimeout(() => {
      if (fe === n && document.activeElement !== $('fe')) saveField(null);
    }, 0);
}
function saveField(step) {
  const n = fe;
  if (!n || !open) return;
  const f = def(n),
    v = toVal(f.type, $('fe').value);
  if (v === null) {
    if (step === null) {
      fe = null;
      drawFields();
      home();
    } else $('fe').oninput();
    return;
  }
  const list = shown(card()).map(x => x.name),
    i = list.indexOf(n);
  fe = null;
  const theirs = card().f[n],
    mine = nicer(f, v);
  if (enc(theirs) !== feBase && enc(mine) !== feBase && enc(mine) !== enc(theirs))
    setTimeout(() => toast(`${n} wurde gerade auch von jemand anderem geändert.`, () => setField(n, theirs), 'Andere Fassung'));
  if (enc(mine) !== feBase || enc(theirs) === feBase) setField(n, mine);
  else draw();
  // ein Klick auf das naechste Feld loest erst "verlassen" aus: dann hier bleiben, sonst zurueck zum Ueberblick
  if (step === null) return void (document.activeElement?.closest('#card .cols') || home());
  const to = step ? list[i + step] : null;
  if (to) (editField.call(null, to), def(to).type === 'bool' && rowBtn('fields', to)?.focus());
  else step ? $('a-fields').focus() : rowBtn('fields', n)?.focus();
  if (!step) home();
}
const nicer = (f, v) =>
  f.type === 'info' ? pretty(v, f.name) : f.type === 'text' ? ((v = ex(v, 'f:' + f.name)), /adresse|anschrift|ort/i.test(f.name) ? capName(v) : tidy(v)) : v;
function setField(n, v) {
  const c = card();
  if (JSON.stringify(c.f[n] ?? '') !== JSON.stringify(v)) {
    c.f[n] = v;
    if (enc(v) === '') unpay(c, n);
    touch(c);
    draw();
    flash(rowBtn('fields', n)?.closest('li'));
    mo(
      document.querySelector('#sum b'),
      [
        { color: 'var(--acc)', transform: 'scale(1.08)' },
        { color: 'var(--ink)', transform: 'none' },
      ],
      500,
    );
    return;
  }
  draw();
}
// Steht im Feld nichts mehr, gibt es auch nichts Bezahltes
function unpay(c, n) {
  const l = c.marks.filter(m => m.k === 'pay' && m.f === def(n).id);
  c.marks = c.marks.filter(m => !l.includes(m));
  return l;
}
function clearField(n) {
  const c = card(),
    o = c.f[n],
    was = c.at;
  if (o === undefined || o === '') return;
  delete c.f[n];
  const paid = unpay(c, n);
  touch(c);
  draw();
  (rowBtn('fields', n) || $('a-fields')).focus();
  toast(`${n} geleert`, () => {
    c.f[n] = o;
    c.marks.push(...paid);
    c.at = was;
    draw();
  });
}
/* Felder verwalten */
function drawDefs() {
  $('fd').innerHTML = S.fields
    .map(
      (f, i) =>
        `<div class="fd" data-i="${i}"><input id="fd-n${i}" value="${esc(f.name)}" aria-label="Name"><select id="fd-t${i}" aria-label="Art">${Object.entries(
          TYPES,
        )
          .map(([k, t]) => `<option value="${k}" ${k === f.type ? 'selected' : ''}>${t}</option>`)
          .join('')}</select>${[
          ['head', 'Kopfzeile'],
          ['always', 'Immer'],
          ['board', 'Board'],
          ['sum', 'Summe'],
        ]
          .map(
            ([k, t]) =>
              `<label style="${k === 'sum' && !/price|info/.test(f.type) ? 'visibility:hidden' : ''}"><input type="checkbox" id="fd-${k}${i}" data-b="${k}" ${f[k] ? 'checked' : ''}>${t}</label>`,
          )
          .join(
            '',
          )}<button class="flat" data-x="${i}" aria-label="${esc(f.name)} löschen" style="padding:0"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button><label class="fk">Hört auch auf<input data-kz id="fd-k${i}" value="${esc(f.k || '')}" placeholder="Kürzel, mit Komma getrennt"></label></div>`,
    )
    .join('');
}
$('b-fields').onclick = () => {
  $('fd-hint').textContent = '';
  drawDefs();
  $('fields').showModal();
};
$('fields').addEventListener('close', () => {
  if (open) draw();
});
$('fd').addEventListener('change', e => {
  const f = S.fields[+e.target.closest('.fd').dataset.i],
    h = $('fd-hint');
  h.textContent = '';
  h.classList.remove('bad');
  if ('kz' in e.target.dataset) {
    f.k = e.target.value.trim();
    return;
  }
  const no = t => {
    h.textContent = t;
    h.classList.add('bad');
    drawDefs();
  };
  if (e.target.dataset.b) f[e.target.dataset.b] = e.target.checked;
  else if (e.target.tagName === 'SELECT') {
    const ty = e.target.value,
      all = S.cards.filter(c => fmt(f.type, c.f[f.name])).map(c => [c, toVal(ty, raw(f.type, c.f[f.name]))]),
      n = all.filter(x => x[1] === null).length;
    if (n) return no(`Geht nicht: ${n === 1 ? 'Ein vorhandener Wert passt' : n + ' vorhandene Werte passen'} nicht zu „${TYPES[ty]}“.`);
    all.forEach(([c, v]) => (c.f[f.name] = v));
    f.type = ty;
    if (!/price|info/.test(ty)) f.sum = false;
  } else {
    const v = e.target.value.trim(),
      o = f.name;
    if (!v || (def(v) && def(v) !== f)) return no(v ? 'Dieses Feld gibt es schon.' : 'Ein Feld braucht einen Namen.');
    f.name = v;
    if (v !== o) {
      S.terms.forEach(t => (t.in = t.in.map(k => (k === 'f:' + o ? 'f:' + v : k))));
      S.hide = S.hide.map(h => (h.startsWith('f:' + o + '|') ? 'f:' + v + h.slice(o.length + 2) : h));
    }
    if (v !== o)
      S.cards.forEach(c => {
        if (o in c.f) {
          c.f[v] = c.f[o];
          delete c.f[o];
        }
      });
  }
  drawDefs();
  $(e.target.id)?.focus();
});
$('fd').addEventListener('click', e => {
  const b = e.target.closest('[data-x]');
  if (!b) return;
  const i = +b.dataset.x,
    f = S.fields[i],
    vals = S.cards.filter(c => fmt(f.type, c.f[f.name])).map(c => [c, c.f[f.name]]);
  S.fields.splice(i, 1);
  vals.forEach(([c]) => delete c.f[f.name]);
  drawDefs();
  draw();
  toast(`${f.name} gelöscht${vals.length ? `, mit ${vals.length} ${vals.length === 1 ? 'Wert' : 'Werten'}` : ''}`, () => {
    S.fields.splice(i, 0, f);
    vals.forEach(([c, v]) => (c.f[f.name] = v));
    drawDefs();
    draw();
  });
});
/* Notiz, Dateien, Sprungleiste */
let noteBase = '';
$('note').addEventListener('focus', () => (noteBase = card()?.note || ''));
$('note').addEventListener('change', () => {
  const c = card();
  if (c && noteBase !== $('note').value.trim() && c.note !== $('note').value.trim()) {
    const theirs = c.note;
    c.note = $('note').value.trim().split('\n').map(tidy).join('\n');
    if (theirs !== noteBase)
      toast(
        'Die Notiz wurde gerade auch von jemand anderem geändert.',
        () => {
          c.note = theirs;
          draw();
        },
        'Andere Fassung',
      );
    noteBase = c.note;
    $('note').value = c.note;
    touch(c);
    draw();
  }
});
const fileIdeas = () => {
  const v = $('e-fname').value,
    l = v.toLowerCase(),
    names = sug('files'),
    n = names.filter(x => l.startsWith(x.toLowerCase() + ' ')).sort((a, b) => b.length - a.length)[0];
  return n ? tags().map(t => v.slice(0, n.length) + ' ' + t[0]) : names;
};
fileIdeas.open = fileIdeas.fuzzy = true;
function fileNow() {
  const p = parseFile($('e-fname').value);
  return { name: p.name, tags: join(edit.tags, p.tags), typed: p.tags };
}
function paintFile() {
  const o = card().files.find(x => x.id === edit.id),
    n = fileNow();
  $('e-tags').innerHTML = [...tags().map(t => t[0]), ...n.tags.filter(t => !tags().some(x => x[0] === t))]
    .map(t => `<button type="button" data-tag="${esc(t)}" class="tg ${tagKind(t)}" aria-pressed="${n.tags.includes(t)}">${esc(t)}</button>`)
    .join('');
  $('h-edit').innerHTML = n.name ? `Heißt dann: <b>${esc(fileName({ ...o, ...n, no: 0 }))}</b>` : 'Was ist das für eine Datei?';
}
function wireFile() {
  combo($('e-fname'), fileIdeas, () => {
    $('e-fname').focus();
    $('e-fname').dispatchEvent(new Event('input'));
  });
  $('e-fname').addEventListener('input', paintFile);
  paintFile();
  $('e-tags').onclick = e => {
    const b = e.target.closest('[data-tag]');
    if (!b) return;
    const t = b.dataset.tag,
      n = fileNow();
    $('e-fname').value = n.name;
    edit.tags = n.tags.includes(t) ? n.tags.filter(x => x !== t) : join(n.tags, [t]);
    paintFile();
    applyEdit();
    $('e-tags')
      .querySelector(`[data-tag="${CSS.escape(t)}"]`)
      ?.focus();
  };
}
const FILE_OK = /\.(jpe?g|png|gif|webp|heic|pdf|docx?|xlsx?|od[ts]|csv|txt)$/i;
const addFiles = l => {
  const c = card(),
    bad = [...l].filter(f => !FILE_OK.test(f.name) || f.size > 25 * 1048576);
  if (bad.length) toast(`„${bad[0].name}“ geht nicht: ${FILE_OK.test(bad[0].name) ? 'größer als 25 MB' : 'dieser Dateityp ist nicht erlaubt'}`);
  const blobs = [...l].filter(f => !bad.includes(f)),
    neu = blobs.map(f => {
      const m = f.name.match(/^(.*?)(?:\.([a-z0-9]{1,5}))?$/i),
        g = parseFile(m[1], true);
      return { id: newId(), name: g.name || tidy(m[1]), tags: g.tags, ext: (m[2] || '').toLowerCase(), size: f.size, up: 1 };
    });
  if (!neu.length) return;
  c.files.push(...neu);
  number(c);
  touch(c);
  draw();
  neu.forEach((f, i) => upload(c, f, blobs[i]));
  startEdit('files', neu[0].id);
  edit.q = neu.slice(1).map(f => f.id);
  $('s-files').scrollIntoView({ block: 'nearest' });
};
$('file').onchange = e => {
  addFiles(e.target.files);
  e.target.value = '';
};
$('card').addEventListener('dragover', e => e.preventDefault());
$('card').addEventListener('drop', e => {
  e.preventDefault();
  addFiles(e.dataTransfer.files);
});
$('jump').onclick = e => {
  const b = e.target.closest('[data-j]');
  if (b) $('s-' + b.dataset.j).scrollIntoView({ block: 'start' });
};
['tasks', 'shows', 'people', 'fields', 'note', 'files'].forEach(k =>
  document.querySelector('#s-' + k + ' h3').insertAdjacentHTML('afterbegin', `<span class="hi">${IC[k]}</span>`),
);
function drawStat() {
  if (isCity(card())) return void ($('c-stat').innerHTML = '');
  $('c-stat').innerHTML = COLS.map(
    ([n, c], i) =>
      `<label style="--c:${c}"><input type="radio" name="st" id="st${i}" value="${i}" ${card().col === i ? 'checked' : ''}><span>${n}</span></label>`,
  ).join('');
}
function editor(k, o) {
  const f =
    k === 'files'
      ? `<div class="cb w">${fld('fname', 'Name der Datei', edit.fresh || o.name, 0, 'role="combobox" placeholder="Plakatiergenehmigung unterzeichnet"')}</div><div class="w tgs" id="e-tags" role="group" aria-label="Stand"></div>`
      : k === 'tasks'
        ? fld('text', 'Aufgabe', taskRaw(o), 1)
        : k === 'dates'
          ? fld('title', 'Titel', o.title, 1) +
            fld('date', 'Datum', dmy(o.date) + (o.end ? ' bis ' + dmy(o.end) : ''), 0, 'inputmode="decimal"') +
            fld('time', 'Zeit', o.from + (o.to ? '-' + o.to : ''), 0, 'placeholder="14 oder 14-16"')
          : k === 'shows'
            ? fld('date', 'Datum', fuzzy(o) || dmy(o.date) + (o.end ? ' bis ' + dmy(o.end) : ''), 0) +
              fld('time', 'Zeit', o.from + (o.to ? '-' + o.to : ''), 0, 'placeholder="15 oder 15-17"') +
              fld('note', 'Notiz', o.note, 1, 'placeholder="450 Besucher, Regen"')
            : fld('anrede', 'Anrede', o.anrede, 0) +
              fld('name', 'Name', o.name) +
              '<div class="cb">' +
              fld('org', 'Firma / Behörde', o.org, 0, 'placeholder="Stadtwerke Mainz" role="combobox"') +
              '</div>' +
              fld('role', 'Position', o.role) +
              '<div class="cb">' +
              fld('job', 'Zuständig für', o.job, 0, 'placeholder="Strom, Wasser" role="combobox"') +
              '</div>' +
              fld('tel', 'Telefon <span class="small">(mehrere mit Komma)</span>', o.tel, 0, 'type="tel"') +
              fld('mail', 'E-Mail <span class="small">(mehrere mit Komma)</span>', o.mail, 1, 'inputmode="email"') +
              `<label class="w mit"><input type="checkbox" id="e-main" style="width:22px;min-height:22px;margin:0;accent-color:var(--acc)" ${o.main ? 'checked' : ''}>Hauptkontakt, bekommt die Serienmail</label>`;
  return `<li class="edit"><form id="f-edit" autocomplete="off" novalidate><div class="g">${f}</div><p class="hint" id="h-edit"></p><div class="act"><button type="button" class="flat" id="e-del" style="color:var(--red);margin-right:auto">Löschen</button><button type="button" id="e-esc">Verwerfen</button><button class="go">Fertig</button></div></form></li>`;
}
const rowBtn = (k, id) => [...document.querySelectorAll(`.row[data-k="${k}"]`)].find(x => x.dataset.id === String(id))?.querySelector('.main');

/* ---- Aktionen ---- */
function toast(t, undo, label = 'Rückgängig') {
  clearTimeout(toastT);
  const b = $('toast');
  $('toast-t').textContent = t;
  $('toast-u').hidden = !undo;
  $('toast-u').textContent = label;
  $('toast-u').onclick = () => {
    undo();
    b.hidePopover();
  };
  if (b.matches(':popover-open')) b.hidePopover();
  ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(b);
  b.showPopover();
  toastT = setTimeout(() => b.matches(':popover-open') && b.hidePopover(), undo ? 7000 : 2200);
}
function openCard(id) {
  open = +id;
  allPast = false;
  sendView();
  edit = null;
  fe = null;
  $('note').blur();
  $('f-loc').hidden = true;
  $('find').close();
  draw();
  drawStat();
  flt = 0;
  const e = empty(card());
  setLook(!e); // eine leere Karte gleich zum Ausfuellen
  $('card').showModal();
  $('card').scrollTop = 0;
  (e && !matchMedia('(hover:none)').matches ? $('a-tasks') : $('card')).focus();
}
function startEdit(k, id) {
  if (look) setLook(false, k === 'dates' ? 'tasks' : k);
  edit = { k, id: +id, at: card().at };
  edit.base = structuredClone(card()[k].find(x => x.id === +id));
  edit.was = structuredClone(edit.base);
  edit.mine = {};
  if (k === 'files') edit.tags = [...card().files.find(x => x.id === +id).tags];
  drawCard();
  const i = $('f-edit').querySelector('input:not([id=e-anrede])');
  i.focus();
  i.select();
}
const inputOf = k => $('a-' + (k === 'dates' ? 'tasks' : k)) || $('file');
function endEdit() {
  const e = edit;
  edit = null;
  draw();
  if (e) (rowBtn(e.k, e.id) || inputOf(e.k)).focus();
  home();
}
function saveEdit() {
  if (!applyEdit()) return;
  const q = edit.q;
  if (q?.length) {
    startEdit('files', q[0]);
    edit.q = q.slice(1);
  } else endEdit();
}
// Nur was im Formular wirklich geaendert wurde, ueberschreibt den Eintrag; Aenderungen, die inzwischen von anderen kamen, bleiben stehen
function merge(o, n, base) {
  for (const k in n) {
    if (same(n[k] ?? '', base[k] ?? '')) continue;
    const theirs = o[k];
    if (!same(theirs ?? '', base[k] ?? '') && !same(theirs ?? '', n[k] ?? ''))
      toast(
        `${LABEL[k] || 'Der Eintrag'} wurde gerade auch von jemand anderem geändert.`,
        () => {
          o[k] = theirs;
          draw();
        },
        'Andere Fassung',
      );
    o[k] = edit.mine[k] = n[k];
  }
  Object.assign(base, structuredClone(o));
}
function applyEdit() {
  if (!edit || !$('f-edit')) return false;
  const before = JSON.stringify(card()[edit.k]);
  const real = card()[edit.k].find(x => x.id === edit.id),
    v = i => $('e-' + i).value.trim();
  if (!real) return true;
  const o = { ...edit.base };
  if (edit.k === 'files') {
    const n = fileNow();
    if (n.name) o.name = n.name;
    o.tags = n.tags;
  } else if (edit.k === 'tasks') {
    if (v('text')) Object.assign(o, parseTask(v('text')));
  } else if (edit.k === 'people') {
    for (const i of ['anrede', 'name', 'org', 'role', 'job', 'tel', 'mail'])
      o[i] = i === 'org' ? orgName(v(i)) : i === 'name' || i === 'anrede' ? capName(v(i)) : i === 'role' || i === 'job' ? tidy(v(i)) : v(i);
    o.main = $('e-main').checked;
    if (o.main && !edit.base.main)
      card().people.forEach(p => {
        if (p !== real) p.main = false;
      });
  } else if (edit.k === 'shows') {
    const a = parseShows(v('date')).items[0],
      tm = v('time') ? parseDate(v('time').replace(/^(\d{1,2})$/, '$1 uhr')) : { from: '', to: '' };
    if (!a || (v('time') && !tm.from)) {
      $('h-edit').textContent = 'Datum oder Zeit nicht erkannt. Beispiel: 10.1. und 15 oder 15-17. Früher geht auch nur „Mai 2024“.';
      $('h-edit').classList.add('bad');
      return false;
    }
    $('h-edit').textContent = '';
    $('h-edit').classList.remove('bad');
    Object.assign(o, { date: a.date, end: a.end, from: tm.from, to: tm.to, note: tidy(v('note')) });
  } else {
    const a = parseDate(v('date')),
      tm = v('time').replace(/^(\d{1,2})$/, '$1 uhr'),
      r = v('time') ? parseDate(tm) : { from: '', to: '' };
    if (!a.date || !a.own || (v('time') && !r.from)) {
      $('h-edit').textContent = 'Datum oder Zeit nicht erkannt. Beispiel: 5.1. und 14 oder 14-16.';
      $('h-edit').classList.add('bad');
      return false;
    }
    $('h-edit').textContent = '';
    $('h-edit').classList.remove('bad');
    o.title = tidy(ex(v('title'), 'dates')) || 'Termin';
    o.date = a.items[0].from;
    o.end = a.items[0].to;
    o.from = r.from;
    o.to = r.to;
  }
  merge(real, o, edit.base);
  if (edit.k === 'files') number(card());
  if (JSON.stringify(card()[edit.k]) !== before) touch(card());
  return true;
}
$('card').addEventListener('focusout', e => {
  if (edit && e.target.closest('#f-edit') && e.relatedTarget?.closest('#f-edit') && !['e-esc', 'e-del'].includes(e.relatedTarget.id)) applyEdit();
});
$('card').addEventListener('input', e => {
  const h = $('h-edit');
  if (!edit || !h) return;
  if (e.target.id === 'e-text') {
    const d = parseTask(e.target.value);
    h.innerHTML = d.date ? `<b>${esc(d.text)}</b>, fällig ${taskWhen(d)}` : '';
  }
  if (e.target.id === 'e-date' && edit.k === 'shows') {
    const d = parseShows(e.target.value).items[0];
    h.classList.remove('bad');
    h.textContent = d ? showDay(d) : '';
  } else if (e.target.id === 'e-date') {
    const d = parseDate(e.target.value);
    h.classList.remove('bad');
    h.textContent = d.own ? nice(d.items[0].from) + (d.items[0].to ? ' bis ' + nice(d.items[0].to) : '') : '';
  }
});
function dropEdit() {
  const c = card(),
    o = c[edit.k].find(x => x.id === edit.id);
  if (o) for (const k in edit.mine) if (same(o[k], edit.mine[k])) o[k] = edit.was[k] ?? '';
  c.at = edit.at;
  endEdit();
}
function del(k, id) {
  const c = card(),
    a = c[k],
    i = a.findIndex(x => x.id === +id);
  if (i < 0) return;
  const [o] = a.splice(i, 1),
    was = c.at;
  touch(c);
  edit = null;
  draw();
  const n = a[Math.min(i, a.length - 1)];
  ((n && rowBtn(k, n.id)) || inputOf(k)).focus();
  home();
  toast('Gelöscht', () => {
    a.splice(i, 0, o);
    c.at = was;
    draw();
    rowBtn(k, o.id)?.focus();
  });
}
function toggle(k, id) {
  const t = card()[k].find(x => x.id === +id);
  t.done = !t.done;
  touch(card());
  draw();
  rowBtn(k, id)?.focus();
  mo(
    rowBtn(k, id)?.closest('li').querySelector('.chk svg'),
    [{ transform: 'scale(.6)' }, { transform: 'scale(1.15)', offset: 0.6 }, { transform: 'none' }],
    260,
  );
}
function hint(k) {
  const v = $('a-' + k).value.trim(),
    h = $('h-' + k);
  if (v && k === 'tasks' && /dates|shows/.test(guess(v))) k = 'dates';
  h.classList.remove('bad');
  if (!v) {
    h.textContent = {
      tasks: 'Aufgaben und Termine in einer Zeile: „Vertrag prüfen“, „Bauzaun bis 12.1.“ oder „5.1. 14-16 Uhr Begehung“.',
      shows: 'Auch mehrere: „10.1. + 17.1. 15 und 18 Uhr“. Frühere mit Jahr: „12.05.2024 ausverkauft“ oder nur „Mai 2024“.',
      people: 'Firma oder Behörde und wofür einfach dazuschreiben: „Herr Weber, Stadtwerke, Strom“.',
      fields:
        'Feld und Wert in einem: „Plakatierung 50 din a1 50 cent pro plakat pro tag 1.6. bis 14.6.“ oder „Kaution 1500 + Miete 1000 netto“. Neue Felder entstehen von selbst.',
    }[k];
    return;
  }
  if (k === 'tasks') {
    const d = parseTask(v);
    h.innerHTML = d.date ? `Aufgabe: <b>${esc(d.text)}</b>, fällig ${taskWhen(d)}` : '';
  }
  if (k === 'dates') {
    const d = parseDate(v);
    h.innerHTML = d.date
      ? `${d.items.length > 1 ? d.items.length + ' Termine' : 'Termin'}: <b>${esc(d.title)}</b>, ${d.items.map(o => when({ ...d, date: o.from, end: o.to })).join(' und ')}`
      : 'Wann? Zum Beispiel „Di 14 Uhr“ dazuschreiben.';
  }
  if (k === 'shows') {
    const d = parseShows(v);
    h.innerHTML = d.items.length
      ? `${d.items.length > 1 ? d.items.length + ' Vorstellungen' : 'Wird'}: <b>${d.items.map(o => esc(showDay(o)) + (o.from ? ', ' + o.from + (o.to ? '–' + o.to : '') + ' Uhr' : '')).join('</b> und <b>')}</b>${d.note ? ', ' + esc(d.note) : ''}`
      : 'Wann? Zum Beispiel „10.1. 15 Uhr“ oder „Mai 2024“.';
  }
  if (k === 'fields')
    h.innerHTML = parseFields(v)
      .map(d => {
        const o = d.old && fmt(d.type, card().f[d.name]);
        return d.v === null
          ? `„${esc(d.text)}“ passt nicht zu <b>${esc(d.name)}</b> (${TYPES[d.type]}).`
          : `${d.old ? '' : 'Neues Feld '}<b>${esc(d.name)}</b>${d.text ? (d.type === 'info' ? badges(d.v, d.name) : ': <b>' + esc(fmt(d.type, nicer(d, d.v))) + '</b>') : d.old ? ', jetzt den Wert' : ''}${d.type === 'price' && d.v ? (d.v.net ? ' brutto' : ` (${eur(d.v.v / 1.19)} netto)`) : ''}${d.old ? (o ? (d.type === 'info' ? `<span class="wt">Ersetzt: ${esc(o)}</span>` : `, bisher ${esc(o)}`) : '') : ` · ${TYPES[d.type]}`}`;
      })
      .join('<br>');
  if (k === 'people') {
    const p = parsePerson(v);
    h.innerHTML =
      'Erkannt: ' +
      [[p.anrede, p.name].filter(Boolean).join(' '), p.org, p.role, p.job && 'zuständig für ' + p.job, p.tel, p.mail]
        .filter(Boolean)
        .map(x => `<b>${esc(x)}</b>`)
        .join(' · ');
  }
}
// art: was die Schnellzeile daraus machen soll; sonst entscheidet der Text (Uhrzeit oder "Begehung" = Termin)
function add(k, art) {
  const i = $('a-' + k),
    v = i.value.trim();
  if (!v) return;
  const c = card(),
    dates = k === 'tasks' && (art === 'dates' || (!art && /dates|shows/.test(guess(v))));
  if (k === 'tasks' && !dates) {
    c.tasks.push({ ...T(''), ...parseTask(v) });
  }
  if (dates) {
    const d = parseDate(v);
    if (!d.date) {
      hint(k);
      $('h-tasks').classList.add('bad');
      return;
    }
    // "3.2. 15 Uhr Vorstellung" gehoert zu den Vorstellungen, auch wenn es hier getippt wurde
    if (SHOW.test(d.title) && !isCity(c)) {
      const s = parseShows(v);
      s.items.forEach(o => c.shows.push({ id: newId(), ...o, note: s.note }));
      toast('Steht jetzt bei den Vorstellungen');
    } else d.items.forEach(o => c.dates.push({ ...D(d.title, o.from, d.from, d.to), end: o.to }));
  }
  if (k === 'shows') {
    const d = parseShows(v);
    if (!d.items.length) {
      $('h-shows').classList.add('bad');
      return;
    }
    d.items.forEach(o => c.shows.push({ id: newId(), ...o, note: d.note }));
  }
  if (k === 'people') {
    const p = parsePerson(v);
    c.people.push(P(p.anrede, p.name, p.role, p.tel, p.mail, p.job, p.org));
  }
  if (k === 'fields') {
    const all = parseFields(v);
    if (all.some(d => d.v === null)) {
      $('h-fields').classList.add('bad');
      return;
    }
    let last;
    all.forEach(d => {
      if (!def(d.name)) S.fields.push(FD(tidy(d.name), d.type, /price|info/.test(d.type) ? 's' : ''));
      const n = def(d.name).name;
      if (d.text) {
        c.f[n] = nicer(def(n), d.v);
      } else last = n;
    });
    if (last) {
      if (all.length > 1) touch(c);
      i.value = '';
      hint(k);
      draw();
      const f = def(last),
        was = f.always;
      f.always = true;
      editField(last);
      f.always = was;
      return;
    }
  }
  touch(c);
  i.value = '';
  hint(k);
  draw();
  i.focus();
  i.scrollIntoView({ block: 'nearest' });
}
/* ---- Neue Anfrage ---- */
const NF = ['city', 'place', 'name', 'org', 'role', 'job', 'tel', 'mail'];
let newCol = 0;
function openNew(col) {
  newCol = +col || 0;
  $('new-h').textContent = newCol ? `Neu in „${COLS[newCol][0]}“` : 'Neue Anfrage';
  NF.forEach(k => ($('n-' + k).value = S.draft?.[k] || ''));
  $('n-hint').textContent = S.draft ? 'Dein angefangener Entwurf ist noch da.' : 'Nur Stadt und Platz sind nötig.';
  $('n-hint').classList.remove('bad');
  $('new').showModal();
  $('n-city').focus();
}
function keep() {
  if (autoNew()) return;
  const d = {};
  NF.forEach(k => (d[k] = $('n-' + k).value.trim()));
  S.draft = Object.values(d).some(Boolean) ? d : null;
}
// Sobald Stadt und Platz stehen, ist die Karte angelegt; jedes weitere Feld speichert beim Verlassen
let fresh = null;
function autoNew() {
  const d = {};
  NF.forEach(k => (d[k] = $('n-' + k).value.trim()));
  if (!d.city || !d.place) return false;
  d.city = cities().find(x => x.toLowerCase() === d.city.toLowerCase()) || capName(d.city);
  d.place = capName(d.place);
  d.org = orgName(d.org);
  d.role = tidy(d.role);
  d.job = tidy(d.job);
  const p = parsePerson(d.name),
    has = d.name || d.org || d.tel || d.mail || d.job || d.role,
    who = has ? [P(p.anrede, p.name, d.role || p.role, d.tel || p.tel, d.mail || p.mail, d.job || p.job, d.org || p.org)] : [];
  if (!fresh) {
    fresh = {
      id: newId(),
      at: stamp(),
      city: d.city,
      place: d.place,
      col: newCol,
      tasks: [],
      dates: [],
      shows: [],
      marks: [],
      f: {},
      note: '',
      files: [],
      people: who,
    };
    S.cards.push(fresh);
    const twin = S.cards.find(c => c !== fresh && c.city === d.city && c.place.toLowerCase() === d.place.toLowerCase());
    $('n-hint').textContent = twin
      ? `Angelegt. Achtung: ${titleOf(twin)} gibt es schon in „${COLS[twin.col]?.[0]}“.`
      : 'Angelegt. Alles Weitere ist freiwillig und wird sofort gespeichert.';
    $('n-hint').classList.remove('bad');
  } else Object.assign(fresh, { city: d.city, place: d.place, people: who });
  S.draft = null;
  draw();
  return true;
}
function doneNew() {
  const c = fresh;
  fresh = null;
  if (!c) return;
  show(c.id);
  document.querySelector(`#board [data-card="${c.id}"]`)?.focus();
  toast(`${titleOf(c)} angelegt`, () => {
    S.cards = S.cards.filter(x => x !== c);
    draw();
  });
}
function saveNew(more) {
  if (!autoNew()) {
    const ci = $('n-city').value.trim();
    $('n-hint').textContent = (ci ? 'Der Platz' : 'Die Stadt') + ' fehlt noch.';
    $('n-hint').classList.add('bad');
    $(ci ? 'n-place' : 'n-city').focus();
    return;
  }
  if (more) {
    const c = fresh;
    fresh = null;
    openFields(c.city);
    toast(`${titleOf(c)} angelegt`, () => {
      S.cards = S.cards.filter(x => x !== c);
      draw();
    });
  } else $('new').close();
}
$('f-new').addEventListener('focusout', () => {
  if ($('new').open) autoNew();
});
$('new').addEventListener('close', doneNew);
function openFields(city) {
  NF.forEach(k => ($('n-' + k).value = ''));
  $('n-city').value = city;
  $('n-hint').textContent = 'Gespeichert. Gleiche Stadt ist schon eingetragen.';
  $('n-place').focus();
}
function fillPerson(raw) {
  const p = parsePerson(raw);
  $('n-name').value = [p.anrede, p.name].filter(Boolean).join(' ');
  if (p.org) $('n-org').value = p.org;
  if (p.role) $('n-role').value = p.role;
  if (p.job) $('n-job').value = p.job;
  if (p.tel) $('n-tel').value = p.tel;
  if (p.mail) $('n-mail').value = p.mail;
}
function combo(inp, opts, soft) {
  const box = inp.closest('.cb'),
    ul = document.createElement('ul');
  ul.hidden = true;
  ul.role = 'listbox';
  ul.id = inp.id + '-l';
  inp.setAttribute('aria-controls', ul.id);
  box.append(ul);
  let list = [],
    at = 0,
    cut = 0;
  const paint = () => {
    ul.innerHTML = list
      .map((o, i) => `<li role="option" id="${ul.id}${i}" aria-selected="${i === at}" data-i="${i}">${o.isNew ? `Neu: ${esc(o.v)}` : esc(o.v.slice(cut))}</li>`)
      .join('');
    ul.hidden = !list.length;
    inp.setAttribute('aria-expanded', !ul.hidden);
    inp.setAttribute('aria-activedescendant', list.length && at >= 0 ? ul.id + at : '');
  };
  const shut = () => {
      list = [];
      paint();
    },
    take = i => {
      inp.value = list[i].v;
      shut();
    };
  if (soft) at = -1;
  const find = () => {
    const v = inp.value.trim();
    cut = soft && opts.cut ? opts.cut() : 0;
    const l = inp.value.slice(cut).trim().toLowerCase();
    if (!l && !opts.open) return shut();
    const all = opts(),
      low = o => o.slice(cut).toLowerCase();
    list = [
      ...all.filter(o => low(o).startsWith(l)),
      ...all.filter(o => low(o).indexOf(l) > 0),
      ...(soft && l ? all.filter(o => !low(o).includes(l) && shorts(low(o).trim()).some(q => q.startsWith(l))) : []),
      ...(opts.fuzzy && l.length > 2
        ? all.filter(o => !low(o).includes(l) && low(o)[0] === l[0] && [...l].reduce((p, ch) => (p < 0 ? p : low(o).indexOf(ch, p) + 1 || -1), 0) > 0)
        : []),
    ]
      .slice(0, l ? 4 : 5)
      .map(v => ({ v }));
    if (soft) {
      if (l && all.some(o => low(o) === l)) list = [];
      list = list.filter(o => low(o.v).trim() !== l);
      at = -1;
    } else {
      if (!all.some(o => o.toLowerCase() === l)) list.push({ v, isNew: 1 });
      at = 0;
    }
    paint();
  };
  inp.addEventListener('input', find);
  if (opts.open)
    inp.addEventListener('focus', () => {
      if (!inp.value.trim()) find();
    });
  inp.addEventListener('keydown', e => {
    if (ul.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      at = at < 0 ? (e.key === 'ArrowDown' ? 0 : list.length - 1) : (at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      paint();
    } else if (soft && e.key === 'Tab' && at < 0 && !inp.value.slice(cut).trim()) shut();
    else if (soft && e.key === 'Tab') {
      e.preventDefault();
      take(Math.max(at, 0));
      inp.dispatchEvent(new Event('input'));
    } else if (soft && e.key === 'Enter') {
      if (at >= 0) take(at);
      else shut();
    } else if (e.key === 'Tab' || e.key === 'Enter') take(at);
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      shut();
    }
  });
  ul.addEventListener('pointerdown', e => {
    e.preventDefault();
    const li = e.target.closest('li');
    if (li) {
      take(+li.dataset.i);
      if (soft) soft();
      else nextField(inp);
    }
  });
  inp.addEventListener('blur', shut);
}
const cities = () => [...new Set(S.cards.map(c => c.city))],
  places = () => [...new Set([...S.cards.map(c => c.place).filter(Boolean), 'Festplatz', 'Marktplatz', 'Messeplatz'])];
// Aufgaben: was schon oft vorkam, steht oben; was auf dieser Karte schon steht, faellt weg
const taskIdeas = () => {
  const has = new Set(card().tasks.map(t => t.text));
  return sug('tasks').filter(t => !has.has(t));
};
combo($('n-city'), cities);
combo($('n-place'), places);
combo($('l-city'), cities);
combo($('l-place'), places);
// Kosten-Zeile: erst Feldnamen, danach passende Werte; nach "+" oder Komma beginnt ein neues Stueck
const lastCut = (v, re) => {
  let c = 0;
  for (const m of v.matchAll(re)) c = m.index + m[0].length;
  return c;
};
const fi = $('a-fields'),
  fieldIdeas = () => {
    const pre = fi.value.slice(0, fieldIdeas.cut()),
      seg = fi.value.slice(pre.length);
    const f = [...S.fields]
      .sort((a, b) => b.name.length - a.name.length)
      .find(f => [' ', ':'].some(x => seg.toLowerCase().startsWith(f.name.toLowerCase() + x)));
    if (f) {
      const h = seg.slice(0, f.name.length) + seg.slice(f.name.length).match(/^[\s:]+/)[0];
      return vals(f).map(x => pre + h + x);
    }
    const on = pre ? parseFields(pre).at(-1) : null,
      g = on?.type === 'info' && def(on.name);
    return [...(g ? vals(g) : []).map(x => pre + x), ...S.fields.map(f => pre + f.name + ' ')];
  };
fieldIdeas.cut = () => lastCut(fi.value, /\+\s*|;\s*|\n|,\s+|\sund\s+/g);
const again = i => () => {
  i.focus();
  i.dispatchEvent(new Event('input'));
};
combo(fi, fieldIdeas, again(fi));
fi.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    add('fields');
  }
});
// Zustaendig fuer: mehrere durch Komma, schon genannte fallen weg
function jobIdeas(i) {
  const o = () => {
    const pre = i.value.slice(0, o.cut()),
      has = pre.toLowerCase().split(/,\s*/);
    return jobs()
      .filter(j => !has.includes(j.toLowerCase()))
      .map(j => pre + j);
  };
  o.cut = () => lastCut(i.value, /,\s*/g);
  o.open = true;
  return o;
}
const orgIdeas = () => sug('orgs');
orgIdeas.open = true;
combo($('n-org'), orgIdeas, () => $('n-org').focus());
combo($('n-job'), jobIdeas($('n-job')), () => $('n-job').focus());
// vorne ein Datum oder eine Uhrzeit: danach passen Termine und Aufgaben, sonst Aufgaben zuerst
const di = $('a-tasks'),
  dIdeas = () => {
    const c = dIdeas.cut();
    return c ? [...sug('dates'), ...taskIdeas()].map(x => di.value.slice(0, c) + x) : [...new Set([...taskIdeas(), ...sug('dates')])];
  };
dIdeas.cut = () =>
  lastCut(
    di.value,
    /(?:\d[\d.:–-]*(?:\s*uhr|\s*h)?|heute|übermorgen|morgen|(?:mon|diens|donners|frei|sams|sonn)tag|mittwoch|\b(?:mo|di|mi|do|fr|sa|so)\.?)\s+/gi,
  );
combo(di, dIdeas, again(di));
const pi = $('a-people'),
  pIdeas = () => {
    const c = pIdeas.cut();
    return c ? [...jobs(), ...sug('orgs')].map(j => pi.value.slice(0, c) + j) : [];
  };
pIdeas.cut = () => lastCut(pi.value, /,\s*(?:(?:zuständig\s+)?für\s+)?/gi);
combo(pi, pIdeas, again(pi));
async function copy(t) {
  let ok = true;
  try {
    await navigator.clipboard.writeText(t);
  } catch {
    const a = document.createElement('textarea');
    a.value = t;
    a.style.cssText = 'position:fixed;opacity:0';
    ([...document.querySelectorAll('dialog[open]')].pop() || document.body).append(a);
    const f = document.activeElement;
    a.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    a.remove();
    f?.focus?.();
  }
  toast(ok ? `${t} kopiert` : `Kopieren ging hier nicht: ${t}`);
}

/* ---- Verschieben ---- */
const show = id => document.querySelector(`#board [data-card="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
function move(ids, col, what) {
  const cs = S.cards.filter(c => ids.includes(c.id) && c.col !== col).sort((a, b) => a.at - b.at),
    old = cs.map(c => [c, c.col, c.at]);
  if (!cs.length) return;
  cs.forEach(c => {
    c.col = col;
    touch(c);
  });
  draw();
  show(cs.at(-1).id);
  if (open) drawStat();
  toast(`${what} nach „${COLS[col][0]}“ verschoben`, () => {
    old.forEach(([c, k, t]) => {
      c.col = k;
      c.at = t;
    });
    draw();
    show(cs[0].id);
    if (open) drawStat();
  });
}
const townIds = (ct, col) => S.cards.filter(c => c.city === ct && c.col === col).map(c => c.id),
  townText = (ct, n) => `${ct} (${n} ${n === 1 ? 'Platz' : 'Plätze'})`,
  idsOf = el => el.dataset.ids.split(',').map(Number);
function keyMove(el, k) {
  const d = k === 'arrowleft' ? -1 : k === 'arrowright' ? 1 : 0;
  if (!d) return;
  if (el.dataset.city) {
    const col = +el.dataset.col + d,
      ids = idsOf(el);
    if (COLS[col]) move(ids, col, townText(el.dataset.city, ids.length));
    return;
  }
  const c = S.cards.find(x => x.id === +el.dataset.card);
  if (c && COLS[c.col + d]) move([c.id], c.col + d, titleOf(c));
}
let town = null;
// Was fuer eine ganze Stadt gilt (Bauamt, Ordnungsamt ...), liegt auf einer eigenen Karte, die es erst bei Bedarf gibt
function cityCard(city) {
  let c = S.cards.find(x => isCity(x) && x.city === city);
  if (!c) {
    c = {
      id: newId(),
      kind: 'city',
      at: Date.now(),
      city,
      place: '',
      col: -1,
      tasks: [],
      dates: [],
      shows: [],
      people: [],
      files: [],
      marks: [],
      f: {},
      note: '',
    };
    S.cards.push(c);
  }
  return c;
}
function openTown(ct, col, ids) {
  const all = townIds(ct, col),
    rest = all.length - ids.length;
  town = { ct, col, ids, all };
  const say = () => {
    const n = $('w-more').checked ? all.length : ids.length;
    $('w-n').textContent = `${n === 1 ? 'Den Platz' : n + ' Plätze'} aus „${COLS[col][0]}“ verschieben nach:`;
  };
  $('w-h').textContent = ct;
  $('w-city').textContent = `Für ganz ${ct}: Ansprechpartner, Aufgaben, Termine`;
  $('w-more').checked = false;
  $('w-all').hidden = !rest;
  $('w-more-t').textContent = rest === 1 ? `Den anderen Platz aus ${ct} mitnehmen` : `Die ${rest} anderen Plätze aus ${ct} mitnehmen`;
  $('w-more').onchange = say;
  say();
  $('w-pick').innerHTML = COLS.map(([t, c], i) => `<button data-to="${i}" style="--c:${c}" ${i === col ? 'disabled' : ''}>${t}</button>`).join('');
  $('w-name').value = ct;
  $('town').showModal();
  $('w-pick').querySelector('button:enabled').focus();
}
$('w-city').onclick = () => {
  const c = cityCard(town.ct);
  $('town').close();
  openCard(c.id);
};
$('w-pick').onclick = e => {
  const b = e.target.closest('[data-to]');
  if (!b) return;
  const ids = $('w-more').checked ? town.all : town.ids;
  $('town').close();
  move(ids, +b.dataset.to, townText(town.ct, ids.length));
};
$('f-town').onsubmit = e => {
  e.preventDefault();
  const v = $('w-name').value.trim(),
    o = town.ct;
  if (!v || v === o) return $('town').close();
  const hit = S.cards.filter(c => c.city === o),
    merge = cities().includes(v);
  hit.forEach(c => (c.city = v));
  const tw = S.cards.filter(c => isCity(c) && c.city === v);
  if (tw.length > 1) {
    const [a, ...more] = tw;
    more.forEach(b => {
      for (const k of ['tasks', 'dates', 'people', 'files']) a[k].push(...b[k].splice(0));
      if (b.note) a.note = [a.note, b.note].filter(Boolean).join('\n');
    });
    S.cards = S.cards.filter(c => !more.includes(c));
  }
  $('town').close();
  draw();
  toast(
    merge ? `${o} mit ${v} zusammengelegt` : `${o} heißt jetzt ${v}`,
    merge
      ? null
      : () => {
          hit.forEach(c => (c.city = o));
          draw();
        },
  );
};
$('w-name').oninput = e => {
  const v = e.target.value.trim();
  $('w-hint').textContent = v !== town.ct && cities().includes(v) ? `${v} gibt es schon, beide werden zusammengelegt.` : 'Gilt für alle Plätze dieser Stadt.';
};
$('f-loc').onsubmit = e => {
  e.preventDefault();
  const c = card(),
    o = [c.city, c.place],
    n = [capName($('l-city').value.trim()), capName($('l-place').value.trim())];
  if (!n[0] || !n[1]) return;
  const was = c.at;
  [c.city, c.place] = n;
  touch(c);
  $('f-loc').hidden = true;
  draw();
  $('c-loc').focus();
  if (o.join() !== n.join())
    toast('Geändert', () => {
      [c.city, c.place] = o;
      c.at = was;
      draw();
    });
};
$('l-esc').onclick = () => {
  $('f-loc').hidden = true;
  $('c-loc').focus();
};

// Ziehen mit Maus (sofort) oder Finger (kurz halten)
let dr = null,
  swallow = false;
const dragEnd = () => {
  if (!dr) return;
  clearTimeout(dr.hold);
  cancelAnimationFrame(dr.raf);
  dr.ghost?.remove();
  document.querySelectorAll('.over,.drag').forEach(x => x.classList.remove('over', 'drag'));
  $('board').classList.remove('busy');
  dr = null;
};
function dragOn() {
  const q = dr.el.getBoundingClientRect();
  dr.on = true;
  dr.dx = dr.x - q.left;
  dr.dy = dr.y - q.top;
  dr.ghost = dr.el.cloneNode(true);
  dr.ghost.classList.add('ghost');
  dr.ghost.style.width = q.width + 'px';
  document.body.append(dr.ghost);
  dr.el.classList.add('drag');
  if (dr.el.dataset.city) {
    let n = dr.el.nextElementSibling;
    while (n?.matches('.card')) {
      n.classList.add('drag');
      n = n.nextElementSibling;
    }
  }
  $('board').classList.add('busy');
  navigator.vibrate?.(15);
  dragMove();
  const roll = () => {
    if (!dr) return;
    const w = innerWidth;
    if (dr.x > w - 50) $('board').scrollLeft += 9;
    else if (dr.x < 50) $('board').scrollLeft -= 9;
    dragMove();
    dr.raf = requestAnimationFrame(roll);
  };
  roll();
}
function dragMove() {
  dr.ghost.style.left = dr.x - dr.dx + 'px';
  dr.ghost.style.top = dr.y - dr.dy + 'px';
  const cols = [...document.querySelectorAll('.col')],
    col = cols.find(c => {
      const q = c.getBoundingClientRect();
      return dr.x >= q.left && dr.x <= q.right;
    });
  cols.forEach(c => c.classList.toggle('over', c === col && c !== dr.el.closest('.col')));
  dr.to = col ? +col.dataset.c : null;
}
$('board').addEventListener('pointerdown', e => {
  const el = e.target.closest('.card,.city');
  if (!el || e.button) return;
  swallow = false;
  dragEnd();
  dr = { el, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, touch: e.pointerType !== 'mouse' };
  if (dr.touch) dr.hold = setTimeout(dragOn, 320);
});
addEventListener('pointermove', e => {
  if (!dr) return;
  dr.x = e.clientX;
  dr.y = e.clientY;
  const far = Math.hypot(dr.x - dr.sx, dr.y - dr.sy) > 6;
  if (dr.on) dragMove();
  else if (far) {
    if (dr.touch) dragEnd();
    else dragOn();
  }
});
addEventListener('pointerup', () => {
  if (!dr) return;
  const { on, el, to } = dr;
  dragEnd();
  if (!on) return;
  swallow = true;
  setTimeout(() => (swallow = false), 60);
  if (to === null) return;
  if (el.dataset.city) move(idsOf(el), to, townText(el.dataset.city, idsOf(el).length));
  else {
    const c = S.cards.find(x => x.id === +el.dataset.card);
    move([c.id], to, titleOf(c));
  }
});
addEventListener('pointercancel', dragEnd);
$('board').addEventListener(
  'touchmove',
  e => {
    if (dr?.on) e.preventDefault();
  },
  { passive: false },
);
$('board').addEventListener('contextmenu', e => {
  if (dr?.touch) e.preventDefault();
});
$('board').addEventListener(
  'click',
  e => {
    if (swallow) {
      swallow = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  },
  true,
);
function nextField(el) {
  const a = [...el.form.querySelectorAll('input')],
    n = a[a.indexOf(el) + 1];
  if (n) {
    n.focus();
    n.select();
  }
  return n;
}

/* ---- Suche ---- */
let hits = [],
  hi = 0;
function search() {
  const w = $('q').value.toLowerCase().split(/\s+/).filter(Boolean);
  hits = S.cards
    .map(c => {
      const more = [
          ...c.people.map(p => p.name + ' ' + p.org + ' ' + p.role + ' ' + p.job),
          ...c.tasks.map(t => t.text),
          ...c.dates.map(d => d.title),
          ...c.shows.map(d => 'Vorstellung ' + showDay(d) + ' ' + d.note),
          ...S.fields.filter(f => fmt(f.type, c.f[f.name])).map(f => f.name + ' ' + fmt(f.type, c.f[f.name])),
          c.note,
          ...c.files.map(fileName),
        ],
        hay = (c.city + ' ' + c.place + ' ' + more.join(' ')).toLowerCase();
      return w.every(x => hay.includes(x)) && { c, why: w.length ? more.find(m => w.some(x => m.toLowerCase().includes(x))) : '' };
    })
    .filter(Boolean)
    .slice(0, 7);
  hi = 0;
  paintHits();
}
function paintHits() {
  $('hits').innerHTML =
    hits
      .map(
        (h, i) =>
          `<li role="option" aria-selected="${i === hi}" data-i="${i}">${esc(titleOf(h.c))}<small>${esc(h.why || COLS[h.c.col]?.[0] || '')}</small></li>`,
      )
      .join('') || '<li class="dim">Nichts gefunden</li>';
}
function pick(i) {
  if (!hits[i]) return;
  const id = hits[i].c.id;
  openCard(id);
}
function openFind() {
  $('q').value = '';
  search();
  $('find').showModal();
  $('q').focus();
}

/* ---- Ereignisse ---- */
$('pipe').onclick = e => {
  const b = e.target.closest('[data-go]');
  if (!b) return;
  setView('board');
  const c = document.querySelector(`.col[data-c="${b.dataset.go}"]`);
  c.scrollIntoView({ block: 'nearest', inline: 'center' });
  c.animate([{ boxShadow: `0 0 0 3px ${COLS[b.dataset.go][1]}` }, { boxShadow: '0 0 0 3px transparent' }], 900);
};
$('b-new').onclick = () => openNew();
$('b-find').onclick = openFind;
$('n-more').onclick = () => saveNew(true);
const VIEWS = ['board', 'cal', 'people', 'settings'];
function setView(v) {
  const was = view;
  view = v;
  VIEWS.forEach(x => ($(x).hidden = x !== v));
  $('bar').hidden = v !== 'board';
  $('nav').style.setProperty('--i', VIEWS.indexOf(v));
  [...$('nav').children].forEach(b => (b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  draw();
  if (was !== v) {
    scrollTo(0, 0);
    mo(
      $(v),
      [
        { opacity: 0, transform: 'translateY(10px)' },
        { opacity: 1, transform: 'none' },
      ],
      240,
    );
  }
}
$('nav').onclick = e => {
  const b = e.target.closest('[data-v]');
  if (b) setView(b.dataset.v);
};
/* ---- Bewegung: kurz, gleiche Kurve ueberall, zeigt was sich geaendert hat ---- */
function mo(el, kf, ms = 200, o = {}) {
  if (!el || !S.anim || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  return el.animate(kf, { duration: ms, easing: 'cubic-bezier(.2,.8,.2,1)', ...o });
}
const flash = el => mo(el, [{ boxShadow: '0 0 0 2px var(--cl,var(--acc))' }, { boxShadow: '0 0 0 2px transparent' }], 900, { easing: 'ease-out' }),
  rise = (el, d = 0) =>
    mo(
      el,
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      240,
      { delay: d, fill: 'backwards' },
    );
function intro() {
  if (view === 'board')
    document.querySelectorAll('#board .col').forEach((c, i) => {
      rise(c, i * 50);
    });
}
/* ---- Kontakte ---- */
let pj = '';
function drawPeople() {
  const w = $('pq').value.trim().toLowerCase().split(/\s+/).filter(Boolean),
    all = S.cards.flatMap(c => c.people.map(p => ({ p, c }))),
    js = x => (x.p.job || '').split(/,\s*/).filter(Boolean),
    cn = {};
  all.forEach(x => js(x).forEach(j => (cn[j] = (cn[j] || 0) + 1)));
  if (pj && !cn[pj]) pj = '';
  $('pj').innerHTML = Object.keys(cn).length
    ? ['', ...Object.keys(cn).sort((a, b) => cn[b] - cn[a] || de(a, b))]
        .map(j => `<button class="tg" data-j="${esc(j)}" aria-pressed="${pj === j}">${esc(j) || 'Alle'}</button>`)
        .join('')
    : '';
  const hit = all
    .filter(
      x =>
        (!pj || js(x).includes(pj)) &&
        w.every(q =>
          [x.p.anrede, x.p.name, x.p.org, x.p.role, x.p.job, x.p.tel, x.p.tel.replace(/\D/g, ''), x.p.mail, x.c.city, x.c.place]
            .join(' ')
            .toLowerCase()
            .includes(q),
        ),
    )
    .sort((a, b) => de(a.c.city, b.c.city) || de(a.c.place, b.c.place) || de(a.p.name, b.p.name));
  $('pn').textContent = hit.length;
  let ct = '';
  $('pl').innerHTML = hit.length
    ? [...new Set(hit.map(x => x.c.city))]
        .map(
          t =>
            `<section class="pg"><h3><span class="cn">${IC.pin}${esc(t)}</span></h3><div class="pgr">${hit
              .filter(x => x.c.city === t)
              .map(
                ({ p, c }) =>
                  `<article class="pc" style="--c:${colOf(c)}"><button class="flat pm" data-card="${c.id}" data-pid="${p.id}"><span class="av" aria-hidden="true">${initials(p.name || p.org || p.role)}</span><span><b>${esc([p.anrede, p.name].filter(Boolean).join(' ') || p.org || p.role || 'Ohne Namen')}</b><small>${esc(isCity(c) ? 'ganze Stadt' : c.place)}</small></span></button>${
                    p.job || p.main || p.role || p.org
                      ? `<span class="kc">${p.main ? bdg('Hauptkontakt', 'ok') : ''}${js({ p })
                          .map(x => bdg(esc(x), 'zu'))
                          .join('')}${p.org && p.name ? bdg(esc(p.org), 'org') : ''}${p.role && (p.name || p.org) ? bdg(esc(p.role)) : ''}</span>`
                      : ''
                  }<div class="chips">${reach(p)}</div></article>`,
              )
              .join('')}</div></section>`,
        )
        .join('')
    : `<p class="dim">${all.length ? 'Kein Kontakt passt dazu.' : 'Noch keine Kontakte.'}</p>`;
}
$('pq').oninput = drawPeople;
$('pj').onclick = e => {
  const b = e.target.closest('[data-j]');
  if (!b) return;
  pj = b.dataset.j;
  drawPeople();
  [...$('pj').children].find(x => x.dataset.j === pj)?.focus();
  document.querySelectorAll('.pc').forEach(x => rise(x));
};
$('pl').onclick = e => {
  const cp = e.target.closest('[data-copy]');
  if (cp) return copy(cp.dataset.copy);
  const b = e.target.closest('[data-pid]');
  if (b) {
    openCard(b.dataset.card);
    startEdit('people', b.dataset.pid);
    $('s-people').scrollIntoView({ block: 'nearest' });
  }
};
const spots = () => [...S.cards.filter(c => !isCity(c)).map(titleOf), ...cities().map(x => x + ' (ganze Stadt)')].sort(de);
spots.open = true;
combo($('p-where'), spots, () => $('p-where').focus());
$('p-who').oninput = () => {
  const p = parsePerson($('p-who').value);
  $('h-pnew').classList.remove('bad');
  $('h-pnew').innerHTML = $('p-who').value.trim()
    ? 'Erkannt: ' +
      [[p.anrede, p.name].filter(Boolean).join(' '), p.org, p.role, p.job && 'zuständig für ' + p.job, p.tel, p.mail]
        .filter(Boolean)
        .map(x => `<b>${esc(x)}</b>`)
        .join(' · ')
    : '';
};
$('p-who').onkeydown = e => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('p-where').focus();
  }
};
$('f-pnew').onsubmit = e => {
  e.preventDefault();
  const v = $('p-who').value.trim(),
    w = $('p-where').value.trim().toLowerCase(),
    town0 = cities().find(x => (x + ' (ganze stadt)').toLowerCase() === w),
    c = S.cards.find(c => titleOf(c).toLowerCase() === w) || (town0 && cityCard(town0)),
    bad = t => {
      $('h-pnew').textContent = t;
      $('h-pnew').classList.add('bad');
    };
  if (!v) return (bad('Wer soll angelegt werden?'), $('p-who').focus());
  if (!c) return (bad('Bitte einen Platz aus der Liste wählen.'), $('p-where').focus());
  const q = parsePerson(v),
    p = P(q.anrede, q.name, q.role, q.tel, q.mail, q.job, q.org);
  c.people.push(p);
  touch(c);
  $('p-who').value = $('p-where').value = '';
  $('h-pnew').textContent = '';
  $('pq').value = '';
  pj = '';
  draw();
  const el = document.querySelector(`[data-pid="${p.id}"]`)?.closest('.pc');
  el?.scrollIntoView({ block: 'nearest' });
  flash(el);
  $('p-who').focus();
  toast(`${q.name || q.org || q.role || 'Kontakt'} bei ${titleOf(c)} angelegt`, () => {
    c.people = c.people.filter(x => x !== p);
    draw();
  });
};
/* ---- Einstellungen ---- */
const PAL = ['#4a6fc2', '#1f7f9c', '#1b8260', '#5f7d1f', '#9a6c0e', '#b4551c', '#b23a50', '#9a3f8c', '#6f52b5', '#5a6475'];
const tog = (id, t, sub, on) =>
  `<label class="tgl"><span><b>${t}</b><small>${sub}</small></span><input type="checkbox" role="switch" id="${id}" ${on ? 'checked' : ''}></label>`;
let sec = 'all',
  tp = 'tasks',
  te = 0;
// Umbenennen aendert auch die Karten, in denen genau dieser Begriff steht
function renameTerm(t, neu) {
  const alt = t.t,
    undo = [],
    hit = new Set(),
    has = k => t.in.includes(k),
    set = (c, o, k, v) => {
      const w = o[k];
      o[k] = v;
      hit.add(c);
      undo.push(() => {
        if (same(o[k], v)) o[k] = w;
      });
    };
  t.t = neu;
  S.cards.forEach(c => {
    const eq = (l, k) =>
      l.forEach(x => {
        if (x[k] === alt) set(c, x, k, neu);
      });
    if (has('tasks')) eq(c.tasks, 'text');
    if (has('dates')) eq(c.dates, 'title');
    if (has('files')) eq(c.files, 'name');
    if (has('tags'))
      c.files.forEach(x => {
        if (x.tags.includes(alt))
          set(
            c,
            x,
            'tags',
            x.tags.map(y => (y === alt ? neu : y)),
          );
      });
    if (has('orgs')) eq(c.people, 'org');
    if (has('jobs'))
      c.people.forEach(p => {
        const l = list(p.job);
        if (l.includes(alt)) set(c, p, 'job', l.map(y => (y === alt ? neu : y)).join(', '));
      });
    S.fields.forEach(f => {
      if (has('f:' + f.name) && c.f[f.name] === alt) set(c, c.f, f.name, neu);
    });
  });
  toast(`„${alt}“ heißt jetzt „${neu}“${hit.size ? `, auch in ${hit.size} ${hit.size === 1 ? 'Karte' : 'Karten'}` : ''}`, () => {
    t.t = alt;
    undo.forEach(f => f());
    te = 0;
    drawSets();
  });
}
function saveTerm() {
  const t = S.terms.find(x => x.id === te);
  if (!t || !$('te-t')) return true;
  const v = $('te-t').value.trim(),
    bad = m => {
      $('h-te').textContent = m;
      $('h-te').classList.add('bad');
      return false;
    };
  if (!v) return bad('Ein Begriff braucht einen Namen.');
  if (S.terms.some(x => x !== t && x.t.toLowerCase() === v.toLowerCase())) return bad('Diesen Begriff gibt es schon.');
  const k = $('te-k')
      .value.split(',')
      .map(x => x.trim())
      .filter(Boolean),
    dup = k.find(q => S.terms.some(x => x !== t && kzs(x).includes(q.toLowerCase()) && x.in.some(p => t.in.includes(p))));
  if (dup) return bad(`Das Kürzel „${dup}“ ist schon vergeben.`);
  t.k = k.join(', ');
  if (v !== t.t) renameTerm(t, v);
  return true;
}

const SETS = {
  all: [
    'Allgemein',
    'Name, Sortierung, Bewegung',
    () =>
      `<label>Name der Organisation<input id="s-org" value="${esc(S.org)}"></label><div class="sf"><span>Sortierung beim Öffnen</span><span class="seg small" id="s-sort"><button data-s="recent" aria-pressed="${S.sort === 'recent'}">Zuletzt bearbeitet</button><button data-s="abc" aria-pressed="${S.sort === 'abc'}">Stadt A–Z</button></span></div>${tog('s-anim', 'Animationen', 'Nur auf diesem Gerät. Aus, wenn es dir zu viel ist oder das Gerät langsam ist', S.anim)}<p class="dim small" style="margin:18px 0 0">event.org ${esc(VERSION)}</p>`,
  ],
  cols: [
    'Spalten',
    'Name, Farbe, Reihenfolge',
    () =>
      COLS.map(
        ([n, c, o], i) =>
          `<div class="cs" style="--c:${c}" data-i="${i}"><input id="cs-n${i}" value="${esc(n)}" aria-label="Name der Spalte"><div class="pal" role="group" aria-label="Farbe">${PAL.map(p => `<button data-p="${p}" style="--c:${p}" aria-label="Farbe ${PAL.indexOf(p) + 1}" aria-pressed="${p === c}"></button>`).join('')}</div><span class="cc"><label class="mit"><input type="checkbox" data-cal ${o ? '' : 'checked'}>Termine aufs Handy, Vorstellungen im Kalender</label><label class="mit"><input type="checkbox" data-con ${COLS[i][4] ? '' : 'checked'}>Kontakte aufs Handy</label></span><span class="csb"><button class="flat" data-mv="-1" aria-label="Nach links" ${i ? '' : 'disabled'}>←</button><button class="flat" data-mv="1" aria-label="Nach rechts" ${i < COLS.length - 1 ? '' : 'disabled'}>→</button><button class="flat" data-dc aria-label="${esc(n)} löschen"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button></span></div>`,
      ).join('') + '<button id="cs-add">+ Spalte</button>',
  ],
  fields: [
    'Felder',
    'Miete, Strom, Wasser und eigene',
    () =>
      `<p class="dim">Welche Felder es gibt, ob sie immer da stehen, auf dem Board erscheinen oder zur Summe zählen.</p><div class="kc fl">${S.fields.map(f => bdg(esc(f.name) + ` <em>${TYPES[f.type]}</em>`)).join('')}</div><button id="s-fields2" style="margin-top:14px">Felder anpassen</button>`,
  ],
  cats: [
    'Kategorien',
    'Strom, Wasser, Plakatierung …',
    () => `<p class="dim">Kategorien sortieren Dateien, Aufgaben, Termine, Kontakte und Kosten. An den Wörtern erkennt die App von selbst, was wohin gehört.</p>${S.cats.map(k => `<div class="cs" style="--c:${k.c}" data-kid="${k.id}"><input id="kn${k.id}" data-kn value="${esc(k.n)}" aria-label="Name"><div class="pal" role="group" aria-label="Farbe">${PAL.map(p => `<button data-kp="${p}" style="--c:${p}" aria-label="Farbe" aria-pressed="${p === k.c}"></button>`).join('')}</div><span class="csb"><button class="flat" data-kd aria-label="${esc(k.n)} löschen"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button></span><label class="kw">Erkennt die App an<input data-kw value="${esc(k.w)}"></label></div>`).join('')}<button data-ka>+ Kategorie</button>
  <h3>Stand von Dateien</h3><p class="dim">Die Schildchen hinter dem Dateinamen. Antippen wechselt die Farbe.</p><div class="kc fl">${S.terms
    .filter(t => t.in.includes('tags'))
    .map(
      t =>
        `<span class="stg"><button class="stb ${t.c || 'dep'}" data-ktc="${t.id}">${esc(t.t)}</button><button class="flat" data-ktd="${t.id}" aria-label="${esc(t.t)} löschen">×</button></span>`,
    )
    .join(
      '',
    )}</div><form id="f-tg" class="add" style="margin-top:12px"><input id="tg-new" autocomplete="off" placeholder="Neuer Stand, z. B. eingereicht" aria-label="Neuer Stand"><button>Hinzufügen</button></form>`,
  ],
  terms: [
    'Vorschläge',
    'Begriffe, Kürzel und wo sie auftauchen',
    () => {
      const L = (tp ? terms(tp) : S.terms).slice().sort((a, b) => de(a.t, b.t)),
        P = PLACES(),
        nm = Object.fromEntries(P),
        ln = tp ? [...new Set(usedIn(tp))].filter(x => !terms(tp).some(t => t.t.toLowerCase() === x.toLowerCase())) : [],
        show = ln.filter(x => !hid(tp, x)),
        off_ = ln.filter(x => hid(tp, x));
      return `<p class="dim">Das schlägt dir die App beim Tippen vor. Tippe einen Begriff an, um ihn zu ändern.</p><div class="chf" role="group" aria-label="Wo">${[['', 'Alle'], ...P].map(([k, t]) => `<button class="tg zu" data-tp="${esc(k)}" aria-pressed="${tp === k}">${esc(t)}</button>`).join('')}</div>
   <form id="f-term" class="add"><input id="t-new" placeholder="Neuer Begriff${tp ? ' für ' + esc(nm[tp]) : ''}" aria-label="Neuer Begriff" autocomplete="off"><button>Hinzufügen</button></form>
   <ul class="rows tl">${
     L.map(t =>
       te === t.id
         ? `<li class="edit"><form id="f-te" autocomplete="off"><div class="g"><label>Begriff<input id="te-t" value="${esc(t.t)}"></label><label>Kürzel <span class="small">(mit Komma getrennt)</span><input id="te-k" value="${esc(t.k || '')}" placeholder="z. B. plg"></label></div><p class="tw">Taucht auf bei</p><div class="chf">${P.map(([k, n]) => `<button type="button" class="tg" data-in="${esc(k)}" aria-pressed="${t.in.includes(k)}">${esc(n)}</button>`).join('')}</div>${
             t.in.includes('tags')
               ? `<p class="tw">Farbe als Datei-Tag</p><div class="kc tc">${[
                   ['ok', 'Grün'],
                   ['dat', 'Blau'],
                   ['zu', 'Orange'],
                   ['dep', 'Grau'],
                   ['no2', 'Rot'],
                 ]
                   .map(([k, n]) => `<button type="button" class="tg ${k}" data-tc="${k}" aria-pressed="${(t.c || '') === k}">${n}</button>`)
                   .join('')}</div>`
               : ''
           }<p class="hint" id="h-te"></p><div class="act"><button type="button" class="flat" data-td style="color:var(--red);margin-right:auto">Löschen</button><button class="go">Fertig</button></div></form></li>`
         : `<li class="row"><button class="flat main" data-te="${t.id}">${esc(t.t)}${t.k ? ` <span class="dim small">${esc(t.k)}</span>` : ''}<span class="kc">${
             t.in
               .filter(k => k !== tp || k === 'tags')
               .map(k => (nm[k] ? bdg(esc(nm[k]), k === 'tags' ? t.c || '' : '') : ''))
               .join('') || (t.in.length ? '' : bdg('nirgends', 'no2'))
           }</span></button></li>`,
     ).join('') || '<li class="dim" style="padding:12px 10px">Noch keine Begriffe hier.</li>'
   }</ul>
   ${tog('t-learn', 'Aus euren Karten lernen', 'Was ihr oft benutzt, wird mit vorgeschlagen und rückt nach oben', S.learn)}
   ${S.learn && show.length ? `<p class="tw">Hier schon gelernt, antippen zum Ausblenden</p><div class="chf">${show.map(x => `<button class="tg" data-hi="${esc(x)}">${esc(x)} ×</button>`).join('')}</div>` : ''}${S.learn && off_.length ? `<p class="tw">Ausgeblendet, antippen zum Zurückholen</p><div class="chf">${off_.map(x => `<button class="tg" data-un="${esc(x)}" style="opacity:.6">${esc(x)}</button>`).join('')}</div>` : ''}`;
    },
  ],
  words: [
    'Eigene Wörter',
    'Für die Schönschrift',
    () =>
      `<p class="dim">Wörter, die immer genau so geschrieben werden sollen. Tippst du „monstertruck“, wird daraus „Monstertruck“.</p><form id="f-word" class="add"><input id="s-word" placeholder="Neues Wort, richtig geschrieben" aria-label="Neues Wort" autocomplete="off"><button>Hinzufügen</button></form><div class="chf" id="wl">${S.words.map(w => `<button class="tg" data-w="${esc(w)}" aria-label="${esc(w)} entfernen">${esc(w)} ×</button>`).join('')}</div>`,
  ],
  ...SERVER_SETS,
};
function drawSets() {
  const mine = Object.entries(SETS).filter(([, x]) => !x[3] || me?.role === 'admin');
  if (!mine.some(([k]) => k === sec)) sec = 'all';
  $('sn').innerHTML = mine
    .map(([k, [t, d]]) => `<button role="tab" data-k="${k}" aria-selected="${k === sec}"><b>${t}</b><small>${d}</small></button>`)
    .join('');
  $('sp').innerHTML = `<h3>${SETS[sec][0]}</h3>` + SETS[sec][2]();
  SETS[sec][4]?.();
}
const keepCols = () => save(300);
$('sn').onclick = e => {
  const b = e.target.closest('[data-k]');
  if (!b || !saveTerm()) return;
  te = 0;
  sec = b.dataset.k;
  drawSets();
  $('sn').querySelector(`[data-k="${sec}"]`).focus();
  rise($('sp'));
  if (innerWidth < 820) $('sp').scrollIntoView({ block: 'start' });
};
$('sp').addEventListener('input', e => {
  const t = e.target,
    cs = t.closest('.cs');
  if (t.id === 's-org') {
    S.org = t.value;
    $('org').textContent = t.value;
  } else if (cs && t.id && t.value.trim()) {
    COLS[cs.dataset.i][0] = t.value.trim();
    keepCols();
  }
});
$('sp').addEventListener('change', e => {
  const t = e.target,
    cs = t.closest('.cs');
  if (t.id === 't-learn') {
    S.learn = t.checked;
    drawSets();
    $('t-learn').focus();
  } else if (t.id === 's-anim') {
    S.anim = t.checked;
    LS.set('anim', S.anim);
    document.documentElement.classList.toggle('still', !S.anim);
  } else if ('con' in t.dataset) {
    COLS[cs.dataset.i][4] = t.checked ? 0 : 1;
    keepCols();
  } else if ('cal' in t.dataset) {
    COLS[cs.dataset.i][2] = t.checked ? 0 : 1;
    keepCols();
  } else if (cs && !t.value.trim()) t.value = COLS[cs.dataset.i][0];
});
$('sp').addEventListener('submit', e => {
  e.preventDefault();
  if (serverSubmit(e.target)) return;
  if (e.target.id === 'f-te') {
    const id = te;
    if (saveTerm()) {
      te = 0;
      drawSets();
      const b = $('sp').querySelector(`[data-te="${id}"]`);
      b?.focus();
      flash(b?.closest('li'));
    }
    return;
  }
  if (e.target.id === 'f-term') {
    const v = $('t-new').value.trim();
    if (!v) return;
    let t = S.terms.find(x => x.t.toLowerCase() === v.toLowerCase());
    if (!t) {
      t = { id: newId(), t: v === v.toLowerCase() && tp !== 'tags' ? tidy(v) : v, k: '', in: [] };
      S.terms.push(t);
    }
    if (tp && !t.in.includes(tp)) t.in.push(tp);
    if (!tp) te = t.id;
    drawSets();
    const l = $('sp').querySelector(`[data-te="${t.id}"]`)?.closest('li');
    if (tp) $('t-new').focus();
    else $('te-t').focus();
    l?.scrollIntoView({ block: 'nearest' });
    rise(l);
    flash(l);
    return;
  }
  const w = $('s-word').value.trim();
  if (!w) return;
  if (!S.words.some(x => x.toLowerCase() === w.toLowerCase())) S.words.push(w);
  drawSets();
  $('s-word').focus();
  rise($('wl').lastElementChild);
});
$('sp').addEventListener('click', e => {
  const q = x => e.target.closest(x),
    cs = q('.cs'),
    i = cs && +cs.dataset.i;
  let b;
  if ((b = q('[data-tp]'))) {
    if (!saveTerm()) return;
    te = 0;
    tp = b.dataset.tp;
    drawSets();
    [...$('sp').querySelectorAll('[data-tp]')].find(x => x.dataset.tp === tp).focus();
    return;
  }
  if ((b = q('[data-te]'))) {
    if (!saveTerm()) return;
    te = +b.dataset.te;
    drawSets();
    $('te-t').focus();
    $('te-t').select();
    return;
  }
  if ((b = q('[data-in]')) || q('[data-tc]')) {
    const t = S.terms.find(x => x.id === te),
      c = q('[data-tc]'),
      v = [$('te-t').value, $('te-k').value],
      k = b?.dataset.in;
    if (c) t.c = c.dataset.tc;
    else t.in = t.in.includes(k) ? t.in.filter(x => x !== k) : [...t.in, k];
    const keep = tp;
    if (tp && !t.in.includes(tp)) tp = '';
    drawSets();
    $('te-t').value = v[0];
    $('te-k').value = v[1];
    [...$('sp').querySelectorAll(c ? '[data-tc]' : '[data-in]')].find(x => (c ? x.dataset.tc === c.dataset.tc : x.dataset.in === k))?.focus();
    if (keep !== tp) $('f-te').scrollIntoView({ block: 'nearest' });
    return;
  }
  if (q('[data-td]')) {
    const i = S.terms.findIndex(x => x.id === te),
      [t] = S.terms.splice(i, 1);
    te = 0;
    drawSets();
    toast(`„${t.t}“ gelöscht`, () => {
      S.terms.splice(i, 0, t);
      drawSets();
    });
    return;
  }
  if ((b = q('[data-hi]'))) {
    S.hide.push(tp + '|' + b.dataset.hi.toLowerCase());
    drawSets();
    return;
  }
  if ((b = q('[data-un]'))) {
    const x = tp + '|' + b.dataset.un.toLowerCase();
    S.hide = S.hide.filter(h => h !== x);
    drawSets();
    return;
  }
  if ((b = q('[data-s]'))) {
    S.sort = b.dataset.s;
    drawSets();
  } else if (q('#s-fields2')) $('b-fields').click();
  else if (q('[data-act]')) serverAct(q('[data-act]'));
  else if ((b = q('[data-w]'))) {
    const w = b.dataset.w;
    S.words = S.words.filter(x => x !== w);
    drawSets();
    toast(`„${w}“ entfernt`, () => {
      S.words.push(w);
      drawSets();
    });
  } else if ((b = q('[data-p]'))) {
    COLS[i][1] = b.dataset.p;
    keepCols();
    drawSets();
    $('sp').querySelector(`.cs[data-i="${i}"] [data-p="${b.dataset.p}"]`).focus();
  } else if ((b = q('[data-mv]'))) {
    const k = i + +b.dataset.mv;
    [COLS[i], COLS[k]] = [COLS[k], COLS[i]];
    S.cards.forEach(c => (c.col = c.col === i ? k : c.col === k ? i : c.col));
    keepCols();
    drawSets();
    flash($('sp').querySelector(`.cs[data-i="${k}"]`));
  } else if (q('[data-dc]')) {
    const n = S.cards.filter(c => c.col === i).length;
    if (n) return toast(`Geht nicht: In „${COLS[i][0]}“ ${n === 1 ? 'liegt noch ein Platz' : `liegen noch ${n} Plätze`}`);
    if (COLS.length < 2) return;
    const [o] = COLS.splice(i, 1);
    S.cards.forEach(c => {
      if (c.col > i) c.col--;
    });
    keepCols();
    drawSets();
    toast(`Spalte „${o[0]}“ gelöscht`, () => {
      COLS.splice(i, 0, o);
      S.cards.forEach(c => {
        if (c.col >= i) c.col++;
      });
      keepCols();
      drawSets();
    });
  } else if (q('#cs-add')) {
    COLS.push(['Neue Spalte', PAL.find(p => !COLS.some(c => c[1] === p)) || PAL[9], 0]);
    keepCols();
    drawSets();
    const el = $('cs-n' + (COLS.length - 1));
    el.focus();
    el.select();
    rise(el.closest('.cs'));
  }
});
$('f-new').onsubmit = e => {
  e.preventDefault();
  saveNew();
};
$('n-name').addEventListener('paste', e => {
  const t = e.clipboardData.getData('text');
  if (/[\n@]|\d{5}/.test(t)) {
    e.preventDefault();
    fillPerson(t);
    $('n-hint').textContent = 'Signatur erkannt und verteilt.';
  }
});
$('a-people').addEventListener('paste', e => {
  const t = e.clipboardData.getData('text');
  if (t.includes('\n')) {
    e.preventDefault();
    $('a-people').value = t
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean)
      .join(', ');
    hint('people');
  }
});
document.querySelectorAll('.add').forEach(f => {
  const k = f.dataset.kind;
  f.onsubmit = e => {
    e.preventDefault();
    add(k);
  };
  $('a-' + k).addEventListener('input', () => hint(k));
  hint(k);
});
$('sort').onclick = e => {
  const b = e.target.closest('button');
  if (!b) return;
  S.sort = b.dataset.s;
  $('board').innerHTML = '';
  draw();
};
addEventListener('resize', () => {
  if (!open) draw();
});
$('board').onclick = $('cal').onclick = e => {
  const m = e.target.closest('[data-mon]'),
    c = e.target.closest('[data-card]'),
    w = e.target.closest('[data-city]'),
    n = e.target.closest('[data-new]');
  if (n) return openNew(n.dataset.new);
  if (w) return openTown(w.dataset.city, +w.dataset.col, idsOf(w));
  if (m) {
    const d = +m.dataset.mon || -Math.sign(month);
    month = +m.dataset.mon ? month + d : 0;
    draw();
    [...$('cal').children].slice(1).forEach(x =>
      mo(
        x,
        [
          { opacity: 0, transform: `translateX(${d * 22}px)` },
          { opacity: 1, transform: 'none' },
        ],
        240,
      ),
    );
    $('cal').querySelector(`[data-mon="${m.dataset.mon}"]`)?.focus();
  } else if (c) openCard(c.dataset.card);
};
$('c-stat').addEventListener('change', e => {
  card().col = +e.target.value;
  touch(card());
  draw();
});
$('card').addEventListener('click', e => {
  const src = e.target.closest('[data-src]');
  if (src) {
    editField(src.dataset.src);
    $('fe')?.closest('li').scrollIntoView({ block: 'center' });
    return;
  }
  if (e.target.closest('[data-past]')) {
    allPast = true;
    drawCard();
    return;
  }
  const r = e.target.closest('.row');
  if (e.target.id === 'c-loc') {
    $('l-city').value = card().city;
    $('l-place').value = card().place;
    $('f-loc').hidden = false;
    $('l-city').focus();
    $('l-city').select();
    return;
  }
  const cp = e.target.closest('[data-copy]');
  if (cp) copy(cp.dataset.copy);
  else if (e.target.dataset.rm) del('files', e.target.dataset.rm);
  else if (r?.dataset.k === 'fields') editField(r.dataset.id);
  else if (e.target.closest('.opn'));
  else if (e.target.closest('.chk')) toggle(r.dataset.k, r.dataset.id);
  else if (e.target.closest('.main')) startEdit(r.dataset.k, r.dataset.id);
  else if (e.target.id === 'e-esc') dropEdit();
  else if (e.target.id === 'e-del') del(edit.k, edit.id);
});
$('card').addEventListener('submit', e => {
  if (e.target.id === 'f-edit') {
    e.preventDefault();
    saveEdit();
  }
});
$('card').addEventListener('close', () => {
  if (fe) saveField(null);
  $('note').dispatchEvent(new Event('change'));
  const id = open,
    c = card();
  open = null;
  edit = null;
  if (c && isCity(c) && !c.note && ['tasks', 'dates', 'people', 'files'].every(k => !c[k].length)) S.cards.splice(S.cards.indexOf(c), 1); // nichts eingetragen: Stadtkarte wieder weg
  sendView();
  (document.querySelector(`#${view} [data-card="${id}"]`) || { focus: () => document.activeElement?.blur() }).focus();
  if (view === 'board') {
    show(id);
    flash(document.querySelector(`#board [data-card="${id}"]`));
  }
});
$('new').addEventListener('cancel', keep);
document.querySelectorAll('[data-close]').forEach(
  b =>
    (b.onclick = () => {
      const d = b.closest('dialog');
      if (d.id === 'new') keep();
      d.close();
    }),
);
let downOn = null;
document.addEventListener('pointerdown', e => (downOn = e.target));
document.querySelectorAll('dialog').forEach(d =>
  d.addEventListener('click', e => {
    if (e.target === d && downOn === d) {
      if (d.id === 'new') keep();
      d.close();
    }
  }),
);
$('q').addEventListener('input', search);
$('q').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    hi = (hi + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1);
    paintHits();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    pick(hi);
  }
});
$('hits').addEventListener('click', e => {
  const l = e.target.closest('[data-i]');
  if (l) pick(+l.dataset.i);
});
// Enter in Formularen: je nach Einstellung weiter oder speichern
document.addEventListener('keydown', e => {
  const el = e.target,
    form = el.form;
  if (e.key === 'Escape' && dr?.on) {
    e.preventDefault();
    dragEnd();
    swallow = true;
    return;
  }
  if (e.key === 'Escape' && form?.id === 'f-loc' && !e.defaultPrevented) {
    e.preventDefault();
    $('l-esc').click();
    return;
  }
  if (e.key === 'Escape' && fe) {
    e.preventDefault();
    const n = fe;
    fe = null;
    drawFields();
    rowBtn('fields', n)?.focus();
    home();
    return;
  }
  if (e.key === 'Escape' && edit) {
    e.preventDefault();
    endEdit();
    return;
  }
  if (e.key === 'Escape' && open && !e.defaultPrevented && !document.querySelector('dialog[open]:not(#card)') && (solo || !$('cpop').hidden)) {
    e.preventDefault();
    if ($('cpop').hidden) $('back').click();
    else $('cpop').hidden = true;
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !el.value && $('toast').matches(':popover-open') && !$('toast-u').hidden) {
    e.preventDefault();
    $('toast-u').click();
    return;
  }
  if (e.key === 'Enter' && el.tagName === 'INPUT' && form && ['f-new', 'f-edit', 'f-loc'].includes(form.id)) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey || !nextField(el)) form.requestSubmit();
    return;
  }
  const main = el.closest?.('.row') && el.classList.contains('main') ? el : null;
  if (main) {
    if (main.dataset.src && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; // steht im Kostenfeld, wird dort geaendert
    const r = main.closest('.row'),
      all = [...$('card').querySelectorAll('.main,.add input,.add textarea')],
      i = all.indexOf(main);
    if (e.key === ' ' && r.dataset.k === 'fields' && def(r.dataset.id).type === 'bool') {
      e.preventDefault();
      editField(r.dataset.id);
    } else if (e.key === 'Delete' && r.dataset.k === 'fields') {
      e.preventDefault();
      clearField(r.dataset.id);
    } else if (e.key === ' ' && /tasks|dates/.test(r.dataset.k)) {
      e.preventDefault();
      toggle(r.dataset.k, r.dataset.id);
    } else if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey && r.dataset.k === 'people') {
      const m = r.querySelector('[data-copy]');
      if (m) {
        e.preventDefault();
        copy(m.dataset.copy);
      }
    } else if (e.key === 'Delete') {
      e.preventDefault();
      del(r.dataset.k, r.dataset.id);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      all[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
    return;
  }
  if (
    !e.defaultPrevented &&
    el.closest?.('.add') &&
    /INPUT|TEXTAREA/.test(el.tagName) &&
    !el.value.includes('\n') &&
    (e.key === 'ArrowUp' || e.key === 'ArrowDown')
  ) {
    const all = [...$('card').querySelectorAll('.main,.add input,.add textarea')];
    e.preventDefault();
    all[all.indexOf(el) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    return;
  }
  if (document.querySelector('dialog[open]') || (/INPUT|TEXTAREA/.test(el.tagName) && el.checkVisibility()) || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'n') {
    e.preventDefault();
    openNew();
  } else if (k === '/' || k === 's') {
    e.preventDefault();
    openFind();
  } else if (k === 'k') setView(view === 'cal' ? 'board' : 'cal');
  else if (k === 'b') setView('board');
  else if (k === 'a') setView('people');
  else if (k === 'e') setView('settings');
  else if (k === '?') $('keys').showModal();
  else if (e.shiftKey && k.startsWith('arrow') && el.closest('#board .col')) {
    e.preventDefault();
    keyMove(el, k);
  } else if (k.startsWith('arrow')) {
    const all = [...document.querySelectorAll(`#${view} [data-card],#${view} [data-city]`)];
    if (!all.length) return;
    e.preventDefault();
    const i = all.indexOf(el);
    if (i < 0) return all[0].focus();
    if (k === 'arrowdown' || k === 'arrowup') all[i + (k === 'arrowdown' ? 1 : -1)]?.focus();
    else if (view === 'board') {
      let c = el.closest('.col');
      do c = k === 'arrowright' ? c.nextElementSibling : c.previousElementSibling;
      while (c && !c.querySelector('.card'));
      c?.querySelector('.card').focus();
    }
  }
});
