'use strict';
/* Überblick auf der Karte: nachsehen statt ausfuellen. Ein Klick auf eine Zeile oeffnet nur diesen Teil des Formulars und fuehrt danach
   zurueck. Dazu Kategorien (Strom, Wasser ...), Haken fuer Bezahltes und die Zeile "Schnell eintragen". */
const catHit = t => {
    t = (t || '').toLowerCase();
    let b = null;
    S.cats.forEach(k =>
      [k.n, ...k.w.split(',')]
        .map(w => w.trim().toLowerCase())
        .filter(w => w.length > 2)
        .forEach(w => {
          const i = t.indexOf(w);
          if (i >= 0 && (!b || w.length > b.l)) b = { k, l: w.length };
        }),
    );
    return b?.k;
  },
  catOf = (o, t) => (o?.cat === 0 ? undefined : (o?.cat && S.cats.find(k => k.id === o.cat)) || catHit(t)),
  catB = (k, ref) =>
    k
      ? `<button class="cat" style="--k:${k.c}" data-cat="${ref}" title="Kategorie ändern">${esc(k.n)}</button>`
      : `<button class="cat no" data-cat="${ref}" title="Kategorie wählen">+ Kategorie</button>`;
let flt = 0;
let look = true,
  solo = '',
  allDone = false;
// Haken, die nicht an einer Aufgabe haengen: bezahlt (k 'pay', f = Feld) und Plakate aufgestellt/eingesammelt (k 'plak:...')
const markOf = (c, k, f = null) => c.marks.find(m => m.k === k && (f === null || m.f === f)),
  toggleMark = (c, k, f = null) => {
    const old = c.marks.filter(m => m.k === k && (f === null || m.f === f));
    if (old.length) {
      c.marks = c.marks.filter(m => !old.includes(m));
      return () => c.marks.push(...old);
    }
    const m = { id: newId(), k, f, date: off(0), back: '' };
    c.marks.push(m);
    return () => (c.marks = c.marks.filter(x => x !== m));
  };
const rel = d => {
    const n = Math.round((day(d) - day(off(0))) / 864e5);
    return n === 0
      ? 'heute'
      : n === 1
        ? 'morgen'
        : n === -1
          ? 'gestern'
          : n < 0
            ? `seit ${-n} Tagen`
            : n < 21
              ? `in ${n} Tagen`
              : `in ${Math.round(n / 7)} Wochen`;
  },
  dsh = d => `${WD[day(d).getDay()]} ${dmy(d).slice(0, 6)}`,
  e0 = n => eur(n).replace(/,00(?=\s)/, '');
// Details, Termine und Preis eines Kostenfelds: dieselbe Erkennung wie im Formular, nur knapper gezeigt
function parts(f, v) {
  const d = document.createElement('div');
  d.innerHTML = badges(v, f.name);
  const g = {};
  d.querySelectorAll('.cl').forEach(
    c =>
      (g[c.textContent] = [...c.nextElementSibling.querySelectorAll('i')]
        .map(i => i.textContent.trim())
        .concat(c.textContent === 'Text' ? [c.nextElementSibling.textContent] : [])),
  );
  const k = costs(v, f.name);
  return {
    txt: [...(g.Details || []), ...(g.Text || []), ...(g.Kaution || []).map(x => x.replace(/^[\d.,]+\s€(?:\s=.*)?\s*/, ''))]
      .filter(Boolean)
      .map((x, i) => (i ? x.replace(/^(?:Ab|Am|Bis|Vom|Ohne|Mit|Nur)\s/, m => m.toLowerCase()) : x))
      .join(', '),
    when: (g.Wann || []).map(x => x.replace(/\s\d+\s?Tage.*$/, '').replace(/^Vorstellung am /, '')).join(', '),
    sum: k.filter(x => x.total !== null && !x.dep).reduce((a, x) => a + x.total, 0),
    dep: k.filter(x => x.dep).reduce((a, x) => a + (x.total || 0), 0),
    run: k
      .filter(x => x.total === null)
      .map(x => x.run)
      .join(', '),
  };
}
function drawOv() {
  const c = card();
  if (!c) return;
  const ae = document.activeElement,
    keep =
      ae?.closest('#ov') &&
      ['tick', 'pay', 'back', 'flt', 'cat', 'ftag'].map(k => ae.dataset[k] !== undefined && `#ov [data-${k}="${CSS.escape(ae.dataset[k])}"]`).find(Boolean);
  LAST = plan(c).last;
  const t0 = off(0),
    pl = plan(c);
  const shows = [...c.shows.filter(d => !fuzzy(d)).map(d => ({ ...d, sid: d.id })), ...pl.events.filter(e => e.kind === 'show')].sort((a, b) =>
      (a.date + a.from).localeCompare(b.date + b.from),
    ),
    next = shows.filter(d => (d.end || d.date) >= t0),
    past = [...c.shows].filter(d => (d.end || d.date) < t0).sort((a, b) => b.date.localeCompare(a.date));
  const byDay = {};
  next.forEach(d => (byDay[d.date] ??= []).push(d));
  const items = [
    ...Object.entries(byDay).map(([d, l]) => ({
      d,
      from: l[0].from,
      k: 'show',
      t: 'Vorstellung' + (l.length > 1 ? 'en' : ''),
      s: [
        l
          .map(x => x.from)
          .filter(Boolean)
          .join(' + ') &&
          l
            .map(x => x.from)
            .filter(Boolean)
            .join(' und ') + ' Uhr',
        l
          .map(x => x.note)
          .filter(Boolean)
          .join(', '),
      ]
        .filter(Boolean)
        .join(', '),
      go: 'shows',
      id: l[0].sid,
    })),
    ...c.dates
      .filter(x => !x.done)
      .map(x => ({
        d: x.date,
        end: x.end,
        from: x.from,
        k: 'dt',
        t: x.title,
        s: x.from ? x.from + (x.to ? ' bis ' + x.to : '') + ' Uhr' : '',
        go: 'dates',
        id: x.id,
        o: x,
        tick: 'dates:' + x.id,
      })),
    ...pl.events
      .filter(e => e.kind === 'plak' && !markOf(c, 'plak:' + e.title))
      .map(e => ({
        d: e.date,
        from: '',
        k: 'plak',
        t: e.title.replace('Plakate ', '').replace(/^\p{L}/u, x => x.toUpperCase()),
        s: '',
        go: 'fields',
        id: S.fields.find(f => PLAK(f.name))?.name,
        tick: 'plak:' + e.title,
      })),
    ...c.tasks
      .filter(t => !t.done && t.date)
      .map(t => ({
        d: t.date,
        from: t.from,
        k: t.bis ? 'fr' : 'todo',
        t: t.text,
        s: t.from ? t.from + ' Uhr' : '',
        go: 'tasks',
        id: t.id,
        o: t,
        tick: 'tasks:' + t.id,
      })),
  ].sort((a, b) => (a.d + a.from).localeCompare(b.d + b.from));
  const open_ = c.tasks.filter(t => !t.done),
    lateN = items.filter(x => x.d < t0 && x.k !== 'dt').length,
    openN = items.filter(x => x.tick).length + open_.filter(t => !t.date).length,
    undated = open_.filter(t => !t.date),
    doneL = [
      ...c.tasks.filter(t => t.done).map(t => ({ t: t.text, d: t.date, k: t.bis ? 'fr' : 'todo', tick: 'tasks:' + t.id })),
      ...c.dates.filter(t => t.done).map(t => ({ t: t.title, d: t.date, k: 'dt', tick: 'dates:' + t.id })),
      ...c.marks.filter(m => m.k.startsWith('plak:')).map(m => ({ t: m.k.slice(5), d: '', k: 'plak', tick: m.k })),
    ],
    done = doneL.length;
  const BD = { show: 'Vorstellung', dt: 'Termin', todo: 'Aufgabe', fr: 'Frist', plak: 'Plakate' },
    tb = k => `<i class="bd ${k}">${BD[k]}</i>`,
    box = (x, on) =>
      `<button class="flat chk ${on ? 'on' : ''}" data-tick="${esc(x.tick)}" aria-pressed="${!!on}" aria-label="${on ? 'Wieder öffnen' : 'Abhaken'}: ${esc(x.t)}">${on ? IC.on : IC.box}</button>`;
  const info = S.fields
      .filter(f => !f.head && fmt(f.type, c.f[f.name]) !== '')
      .map(f => ({ f, p: f.type === 'info' ? parts(f, c.f[f.name]) : { txt: fmt(f.type, c.f[f.name]), when: '', sum: 0, dep: 0, run: '' } })),
    sum = info.reduce((a, x) => a + x.p.sum, 0),
    dep = info.reduce((a, x) => a + x.p.dep, 0),
    isP = n => markOf(c, 'pay', def(n).id),
    openS = info.filter(x => !isP(x.f.name)).reduce((a, x) => a + x.p.sum, 0),
    openD = info.filter(x => !isP(x.f.name)).reduce((a, x) => a + x.p.dep, 0),
    out = info.filter(x => isP(x.f.name) && !isP(x.f.name).back).reduce((a, x) => a + x.p.dep, 0);
  const kOf = x => (x.k === 'plak' ? catHit('plakat') : x.k === 'show' ? null : catOf(x.o, x.t));
  const cB = x =>
    x.k === 'plak' ? '' : x.o ? catB(kOf(x), x.go + ':' + x.id) : kOf(x) ? `<span class="cat" style="--k:${kOf(x).c}">${esc(kOf(x).n)}</span>` : '';
  const F = k => !flt || k?.id === flt,
    used = new Set(
      [
        ...items.map(kOf),
        ...undated.map(t => catOf(t, t.text)),
        ...c.files.map(f => catOf(f, f.name)),
        ...c.people.flatMap(p => list(p.job).map(catHit)),
        ...info.map(x => catHit(x.f.name)),
      ].filter(Boolean),
    );
  if (flt && ![...used].some(k => k.id === flt)) flt = 0;
  const pF = p => !flt || list(p.job).some(j => catHit(j)?.id === flt),
    infoF = info.filter(x => F(catHit(x.f.name))),
    filesF = c.files.filter(f => F(catOf(f, f.name)));
  const row = x =>
    `<li class="${x.d < t0 && x.k !== 'dt' ? 'r' : ''}" data-go="${x.go}" data-gid="${x.id ?? ''}"><time>${dsh(x.d)}<small>${rel(x.d)}</small></time>${tb(x.k)}<span class="t">${x.k === 'show' ? esc(x.s || 'Uhrzeit offen') : esc(x.t) + (x.s ? `<small>${esc(x.s)}</small>` : '')}</span><span class="cc2">${x.k === 'show' ? '' : cB(x)}</span>${x.tick ? box(x) : '<span></span>'}</li>`;
  const grp = (n, l, r) => ((l = l.filter(x => F(kOf(x)))).length ? `<h4 class="${r ? 'r' : ''}">${n}</h4><ul class="ovl">${l.map(row).join('')}</ul>` : '');
  const pn = p => [p.anrede, p.name].filter(Boolean).join(' ') || p.org || p.role,
    heads = S.fields.filter(f => f.head && fmt(f.type, c.f[f.name])),
    adrF = heads.find(f => /adresse|anschrift/i.test(f.name)),
    adr = adrF && c.f[adrF.name],
    town = isCity(c);
  const miss = [
    !town && !c.shows.length && !shows.length && ['shows', 'Vorstellung'],
    !c.people.length && ['people', 'Ansprechpartner'],
    ...S.fields.filter(f => !town && (f.always || f.head) && fmt(f.type, c.f[f.name]) === '').map(f => ['fields', f.name]),
    // ein Kostenfeld ist ausgefuellt, aber niemand ist dafuer als zustaendig eingetragen
    ...S.cats
      .filter(
        k =>
          S.fields.some(f => f.type === 'info' && !RENT.test(f.name) && !DEP.test(f.name) && c.f[f.name] && catHit(f.name) === k) &&
          !c.people.some(p => list(p.job).some(j => catHit(j) === k)),
      )
      .map(k => ['people', 'Kontakt für ' + k.n]),
    /zugesagt/i.test(COLS[c.col]?.[0]) && !c.files.some(f => /vertrag/i.test(f.name)) && ['files', 'Vertrag'],
  ].filter(Boolean);
  const firstK = Object.keys(byDay)[0],
    f0 = firstK && byDay[firstK],
    nx = items.find(x => x.d >= t0 && x.k !== 'show');
  $('ov').innerHTML =
    `<div class="oh">${town ? '<span>Gilt für alle Plätze der Stadt</span>' : ''}<button class="stp" ${town ? 'hidden' : ''} id="stp" aria-label="Status ändern">${esc(COLS[c.col]?.[0] || '')} <svg viewBox="0 0 24 24" style="width:16px"><path d="m6 9 6 6 6-6"/></svg></button>${adr ? `<a class="ad" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(adr)}">${IC.pin}${esc(adr)}</a>` : ''}${heads
      .filter(f => f !== adrF)
      .map(f => `<span>${esc(fmt(f.type, c.f[f.name]))}</span>`)
      .join('')}</div>
  <div class="trio ${town ? 'solo1' : ''}"><button data-go="shows" ${town ? 'hidden' : ''} class="${f0 ? '' : 'none'}"><small>${f0 ? 'Nächste Vorstellung ' + rel(firstK) : past.length ? 'Zuletzt gespielt' : 'Vorstellung'}</small><b>${
    f0
      ? nice(firstK).slice(0, firstK.slice(0, 4) === t0.slice(0, 4) ? 9 : 14) +
        (f0[0].from
          ? ', ' +
            f0
              .map(x => x.from)
              .filter(Boolean)
              .join(' + ')
          : '')
      : past[0]
        ? showDay(past[0])
        : 'noch keine'
  }</b><small>${next.length > 1 ? `${Object.keys(byDay).length} ${Object.keys(byDay).length === 1 ? 'Tag' : 'Tage'}, ${next.length} Vorstellungen` : past[0] && !f0 ? esc(past[0].note) : ''}</small></button>
   <button data-go="tasks" class="${lateN ? 'warn' : openN ? '' : 'none'}"><small>Zu tun</small><b>${lateN ? `${lateN} überfällig` : openN ? `${openN} offen` : done ? 'alles erledigt' : 'nichts'}</b><small>${lateN ? `${openN} offen insgesamt` : nx ? `als Nächstes ${rel(nx.d)}` : ''}</small></button>
   <button data-scroll="pay" ${town ? 'hidden' : ''} class="${sum || dep ? '' : 'none'}"><small>${sum && !openS ? 'Kosten' : 'Noch zu zahlen'}</small><b class="${sum && !openS ? 'okc' : ''}">${!sum && !dep ? 'nichts eingetragen' : sum && !openS ? 'alles bezahlt' : sum ? e0(openS) : openD ? e0(openD) + ' Kaution' : 'nichts'}</b><small>${[sum && openS !== sum && `von ${e0(sum)}`, openD && sum && `plus ${e0(openD)} Kaution`, out && `${e0(out)} Kaution kommt zurück`].filter(Boolean).join(', ')}</small></button></div>
  <div class="cf1" role="group" aria-label="Nur eine Kategorie zeigen"><button data-flt="0" aria-pressed="${!flt}">Alles</button>${S.cats
    .filter(k => used.has(k))
    .map(k => `<button data-flt="${k.id}" style="--k:${k.c}" aria-pressed="${flt === k.id}">${esc(k.n)}</button>`)
    .join('')}</div>
  <div class="og"><div><div class="os"><h3>Was ansteht</h3>${grp(
    'Überfällig',
    items.filter(x => x.d < t0 && x.k !== 'dt'),
    1,
  )}${grp(
    'Vorbei, noch nicht abgehakt',
    items.filter(x => x.k === 'dt' && (x.end || x.d) < t0),
  )}${grp(
    'Nächste 7 Tage',
    items.filter(x => (x.end || x.d) >= t0 && x.d <= off(7)),
  )}${grp(
    'Danach',
    items.filter(x => x.d > off(7)),
  )}${
    undated.filter(t => F(catOf(t, t.text))).length
      ? `<h4>Ohne Termin</h4><ul class="ovl">${undated
          .filter(t => F(catOf(t, t.text)))
          .map(
            t =>
              `<li data-go="tasks" data-gid="${t.id}"><time></time>${tb('todo')}<span class="t">${esc(t.text)}</span><span class="cc2">${catB(catOf(t, t.text), 'tasks:' + t.id)}</span>${box({ t: t.text, tick: 'tasks:' + t.id })}</li>`,
          )
          .join('')}</ul>`
      : ''
  }${!items.some(x => F(kOf(x))) && !undated.some(t => F(catOf(t, t.text))) ? '<p class="mut">Nichts offen.</p>' : ''}${done && !flt ? `<button class="flat small dnb" data-dn>${allDone ? 'Erledigtes ausblenden' : done + ' erledigt, anzeigen'}</button>${allDone ? `<ul class="ovl don">${doneL.map(x => `<li><time>${x.d ? dsh(x.d) : ''}</time>${tb(x.k)}<span class="t">${esc(x.t)}</span><span class="cc2"></span>${box(x, 1)}</li>`).join('')}</ul>` : ''}` : ''}
   ${
     past.length && f0 && !flt
       ? `<h3>Schon mal hier</h3><ul class="ovl">${past
           .slice(0, 3)
           .map(
             d =>
               `<li class="nt show" data-go="shows" data-gid="${d.id}"><span class="t">${esc(showDay(d))}${d.note ? `<small>${esc(d.note)}</small>` : ''}</span></li>`,
           )
           .join('')}</ul>`
       : ''
   }</div></div>
   <div>${
     c.people.some(pF)
       ? `<div class="os o0"><h3>Wen anrufen</h3><ul class="pp1">${[...c.people]
           .filter(pF)
           .sort((a, b) => !!b.main - !!a.main)
           .map(
             p =>
               `<li><button class="nm" data-go="people" data-gid="${p.id}"><b>${esc(pn(p))}</b>${list(p.job)
                 .map(j => {
                   const k = catHit(j);
                   return `<span class="cat" style="--k:${k ? k.c : '#5a6475'}">${esc(j)}</span>`;
                 })
                 .join(
                   '',
                 )}<small>${esc([p.name && p.org, p.role].filter(Boolean).join(', ') || list(p.tel)[0] || '')}</small></button><span class="ac">${list(p.tel)[0] ? `<a href="tel:${esc(list(p.tel)[0].replace(/[^\d+]/g, ''))}" title="${esc(p.tel)}" aria-label="Anrufen ${esc(p.tel)}">${IC.tel}</a>` : ''}${list(p.mail)[0] ? `<button data-copy="${esc(list(p.mail)[0])}" title="${esc(p.mail)} kopieren" aria-label="${esc(p.mail)} kopieren"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg></button>` : ''}</span></li>`,
           )
           .join('')}</ul></div>`
       : ''
   }
   <div class="os">${infoF.length ? `<h3 id="pay">Platz und Kosten <span>Haken heißt bezahlt</span></h3><ul class="kv">${infoF.map(({ f, p }) => `<li class="${isP(f.name) ? 'pd' : ''}" data-go="fields" data-gid="${esc(f.name)}"><span class="k">${esc(f.name)}</span><span class="v">${esc(p.txt || (p.when && !RENT.test(f.name) ? '' : p.when)) || ''}${p.when && !RENT.test(f.name) ? `<small>${esc(p.when)}</small>` : ''}${isP(f.name) ? `<span class="kc">${bdg((p.sum ? 'bezahlt' : 'hinterlegt') + ' ' + dsh(isP(f.name).date).slice(3), 'ok')}${p.dep ? `<button data-back="${esc(f.name)}" class="bk ${isP(f.name).back ? 'on' : ''}">${isP(f.name).back ? '✓ Kaution zurück ' + dsh(isP(f.name).back).slice(3) : 'Kaution zurück?'}</button>` : ''}</span>` : ''}</span><span class="p">${p.sum ? e0(p.sum) : p.dep ? e0(p.dep) : ''}${p.sum && p.dep ? `<small>+ ${e0(p.dep)} Kaution</small>` : !p.sum && p.dep && !/kaution/i.test(f.name) ? '<small>Kaution</small>' : ''}${p.run ? `<small>${esc(p.run)}</small>` : ''}</span>${p.sum || p.dep || p.run ? `<button class="flat chk ${isP(f.name) ? 'on' : ''}" data-pay="${esc(f.name)}" aria-pressed="${!!isP(f.name)}" aria-label="${esc(f.name)} bezahlt" title="Bezahlt">${isP(f.name) ? IC.on : IC.box}</button>` : '<span></span>'}</li>`).join('')}${sum && !flt ? `<li class="sum"><span class="k">Zusammen</span><span class="v"></span><span class="p">${e0(sum)}<small>${openS && openS < sum ? `noch ${e0(openS)} offen` : openS ? 'noch nichts bezahlt' : 'alles bezahlt'}</small>${dep ? `<small>+ ${e0(dep)} Kaution</small>` : ''}</span><span></span></li>` : ''}</ul>` : ''}
   ${c.note && !flt ? `<h3>Notiz</h3><div class="nt1" data-go="note">${esc(c.note)}</div>` : ''}
   <h3>Dateien ${pinBtn(c)}<button class="flat small" data-up1>+ Datei</button></h3>${filesF.length ? `<ul class="fl2">${filesF.map(f => `<li><a class="fn" ${f.up ? '' : `target="_blank" rel="noopener" href="api.php?action=download_file&inline=1&id=${f.id}"`}><i class="${/pdf/.test(f.ext) ? 'pdf' : ''}">${esc(f.ext)}</i><b>${esc(f.name)}${f.no ? ' ' + f.no : ''}</b>${f.up ? `<span class="upb"><i data-up="${f.id}" style="width:${f.up}%"></i></span>` : ''}</a><span class="fb">${f.tags.map(t => `<button class="stb ${tagKind(t)}" data-ftag="${f.id}">${esc(t)}</button>`).join('') || `<button class="stb leer" data-ftag="${f.id}">Stand?</button>`}</span><span class="cc2">${catB(catOf(f, f.name), 'files:' + f.id)}</span></li>`).join('')}</ul>` : '<p class="mut">' + (flt ? 'Keine in dieser Kategorie.' : 'Noch keine.') + '</p>'}
   ${miss.length && !flt ? `<h3>Fehlt noch</h3><div class="miss">${miss.map(([k, t]) => `<button data-go="${k}" data-gid="${k === 'fields' ? esc(t) : ''}">+ ${esc(t)}</button>`).join('')}</div>` : ''}</div></div></div>`;
  if (keep) document.querySelector(keep)?.focus({ preventScroll: true });
}
/* ---- Umschalten; ein Klick auf eine Zeile oeffnet nur diesen Teil und fuehrt danach zurueck ---- */
function setLook(on, only = '') {
  look = on;
  solo = only;
  const C = $('card');
  C.classList.toggle('look', on);
  C.classList.remove('pickst');
  only ? (C.dataset.solo = only) : delete C.dataset.solo;
  [...$('mode').children].forEach(b => b.setAttribute('aria-pressed', (b.dataset.m === '1') === on));
  $('qk').hidden = !on;
  if (on) {
    drawOv();
    C.scrollTop = 0;
  }
}
// Mit Bewegung: der Inhalt gleitet herein, das Fenster waechst oder schrumpft weich mit
function slide(f) {
  const C = $('card'),
    h = C.offsetHeight;
  f();
  const h2 = C.offsetHeight,
    d = look ? -30 : 30;
  if (Math.abs(h - h2) > 2) mo(C, [{ height: h + 'px' }, { height: h2 + 'px' }], 300);
  mo(
    look ? $('ov') : C.querySelector('.cols'),
    [
      { opacity: 0, transform: `translateX(${d}px)` },
      { opacity: 1, transform: 'none' },
    ],
    300,
  );
}
const empty = c => !['shows', 'people', 'tasks', 'dates', 'files'].some(k => c[k].length) && !c.note && !Object.values(c.f).some(Boolean);
const home = () => {
  if (solo && !edit && !fe) {
    const y = setLook.y || 0;
    slide(() => {
      setLook(true);
      $('card').scrollTop = y;
    });
  }
};
$('back').onclick = () => {
  if (edit) applyEdit();
  edit = null;
  fe = null;
  if (solo === 'note') $('note').blur();
  draw();
  home();
};
$('mode').onclick = e => {
  const b = e.target.closest('[data-m]');
  if (!b) return;
  if (edit) applyEdit();
  if (fe) saveField(null);
  edit = null;
  draw();
  if ((b.dataset.m === '1') !== look || solo) slide(() => setLook(b.dataset.m === '1'));
};
$('ov').addEventListener('click', e => {
  const q = s => e.target.closest(s);
  if (q('a')) return;
  e.stopPropagation();
  if (q('#stp')) return $('card').classList.toggle('pickst');
  if (q('[data-copy]')) return copy(q('[data-copy]').dataset.copy);
  const c = card(),
    re = (t, f) => {
      touch(c);
      draw();
      toast(t, () => {
        f();
        draw();
      });
    };
  if (q('[data-tick]')) {
    const [k, ...x] = q('[data-tick]').dataset.tick.split(':'),
      id = x.join(':');
    if (k === 'plak') {
      const w = markOf(c, 'plak:' + id);
      return re(w ? 'Wieder offen' : `„${id}“ erledigt`, toggleMark(c, 'plak:' + id));
    }
    const o = c[k].find(o => o.id === +id),
      w = !!o.done;
    o.done = !w;
    return re(w ? 'Wieder offen' : `„${o.text || o.title}“ erledigt`, () => (o.done = w));
  }
  if (q('[data-pay]')) {
    const n = q('[data-pay]').dataset.pay,
      w = markOf(c, 'pay', def(n).id);
    return re(w ? `${n}: wieder offen` : `${n} bezahlt`, toggleMark(c, 'pay', def(n).id));
  }
  if (q('[data-back]')) {
    const n = q('[data-back]').dataset.back,
      o = markOf(c, 'pay', def(n).id),
      w = o.back;
    o.back = w ? '' : off(0);
    return re(w ? 'Kaution steht noch aus' : 'Kaution ist zurück', () => (o.back = w));
  }
  if (q('[data-flt]')) {
    flt = +q('[data-flt]').dataset.flt;
    return drawOv();
  }
  if (q('button.cat')) return pop(q('button.cat'), 'cat');
  if (q('[data-ftag]')) return pop(q('[data-ftag]'), 'tag');
  if (q('[data-up1]')) {
    setLook.y = $('card').scrollTop;
    return $('file').click();
  }
  if (q('[data-pin]')) {
    togglePin(c);
    return drawOv();
  }
  if (q('[data-dn]')) {
    allDone = !allDone;
    return drawOv();
  }
  if (q('[data-scroll]')) return void ($('pay') ? $('pay').scrollIntoView({ block: 'start', behavior: 'smooth' }) : setLook(false, 'fields'));
  const g = q('[data-go]');
  if (!g) return;
  const k = g.dataset.go,
    id = g.dataset.gid;
  setLook.y = $('card').scrollTop;
  slide(() => setLook(false, k === 'dates' ? 'tasks' : k));
  $('card').scrollTop = 0;
  if (k === 'fields' && id && def(id)) editField(def(id).name);
  else if (k === 'note') $('note').focus();
  else if (id && card()[k]?.some(x => x.id === +id)) startEdit(k, id);
  else $('a-' + k)?.focus();
});
$('c-stat').addEventListener('change', () => {
  if (look) {
    $('card').classList.remove('pickst');
    drawOv();
  }
});
/* ---- Schildchen antippen: Kategorie oder Stand waehlen ---- */
function pop(el, art) {
  const P = $('cpop'),
    c = card();
  let o, txt;
  if (art === 'cat') {
    const [k, id] = el.dataset.cat.split(':');
    o = c[k].find(x => x.id === +id);
    txt = o.text || o.title || o.name;
  } else o = c.files.find(f => f.id === +el.dataset.ftag);
  const paint = () => {
    if (art === 'cat') {
      const k = catOf(o, txt),
        a = catHit(txt);
      P.innerHTML = `<b>Kategorie</b><p>${o.cat == null ? (a ? 'von selbst erkannt' : 'nichts erkannt') : 'von dir gewählt'}</p><div>${S.cats.map(x => `<button class="cat" style="--k:${x.c}" data-c="${x.id}" aria-pressed="${k === x}">${esc(x.n)}</button>`).join('')}<button class="cat no" data-c="0" aria-pressed="${!k}">Keine</button></div><button class="flat small" data-set>Kategorien verwalten</button>`;
    } else
      P.innerHTML = `<b>Stand von „${esc(o.name)}“</b><p>mehrere sind möglich</p><div>${[...new Set([...tags().map(t => t[0]), ...o.tags])]
        .map(t => `<button class="stb ${tagKind(t)}" data-t="${esc(t)}" aria-pressed="${o.tags.includes(t)}">${esc(t)}</button>`)
        .join('')}</div><form><input placeholder="Eigener Stand oder Datum" aria-label="Eigener Stand"><button>OK</button></form>`;
  };
  paint();
  P.hidden = false;
  const b = el.getBoundingClientRect(),
    d = $('card').getBoundingClientRect();
  P.style.left = Math.max(10, Math.min(b.left - d.left, d.width - P.offsetWidth - 14)) + 'px';
  P.style.top = b.bottom - d.top + $('card').scrollTop + 6 + 'px';
  if (b.bottom + P.offsetHeight > d.bottom - 80) P.style.top = b.top - d.top + $('card').scrollTop - P.offsetHeight - 6 + 'px';
  P.onclick = e => {
    e.stopPropagation();
    const x = e.target.closest('button');
    if (!x) return;
    if ('c' in x.dataset) {
      o.cat = +x.dataset.c || 0;
      if (catHit(txt)?.id === o.cat) o.cat = null;
      P.hidden = true;
      touch(c);
      draw();
    } else if ('t' in x.dataset) {
      const t = x.dataset.t;
      o.tags = o.tags.includes(t) ? o.tags.filter(y => y !== t) : join(o.tags, [t]);
      touch(c);
      draw();
      paint();
      P.querySelector(`[data-t="${CSS.escape(t)}"]`)?.focus();
    } else if ('set' in x.dataset) {
      P.hidden = true;
      $('card').close();
      setView('settings');
      sec = 'cats';
      drawSets();
    }
  };
  P.onsubmit = e => {
    e.preventDefault();
    e.stopPropagation();
    const v = P.querySelector('input').value.trim();
    if (!v) return;
    const d = parseDate(v);
    o.tags = join(o.tags, [d.own ? dmy(d.items[0].from) : v.toLowerCase()]);
    if (!d.own && !tags().some(t => t[0] === v.toLowerCase())) S.terms.push({ id: newId(), t: v.toLowerCase(), k: '', in: ['tags'], o: '', c: 'zu' });
    draw();
    paint();
  };
}
document.addEventListener('pointerdown', e => {
  if (!e.target.closest('#cpop,.cat,.stb')) $('cpop').hidden = true;
});
/* ---- Einstellungen: Kategorien und Stand von Dateien. Diese Seite hat eigene Zeilen; "capture" haelt sie aus der Spalten-Bedienung heraus ---- */
const KC = [
  ['ok', 'Grün'],
  ['dat', 'Blau'],
  ['zu', 'Gelb'],
  ['no2', 'Rot'],
  ['dep', 'Grau'],
];
$('sp').addEventListener(
  'click',
  e => {
    const q = s => e.target.closest(s),
      row = q('[data-kid]'),
      k = row && S.cats.find(k => k.id === +row.dataset.kid);
    if (q('[data-kp]')) k.c = q('[data-kp]').dataset.kp;
    else if (q('[data-kd]')) {
      const i = S.cats.indexOf(k);
      S.cats.splice(i, 1);
      toast(`${k.n} gelöscht`, () => {
        S.cats.splice(i, 0, k);
        drawSets();
        save();
      });
    } else if (q('[data-ka]')) {
      S.cats.push({ id: newId(), n: 'Neue Kategorie', c: PAL[S.cats.length % PAL.length], w: '' });
    } else if (q('[data-ktc]')) {
      const t = S.terms.find(t => t.id === +q('[data-ktc]').dataset.ktc);
      t.c = KC[(KC.findIndex(x => x[0] === (t.c || 'dep')) + 1) % KC.length][0];
    } else if (q('[data-ktd]')) S.terms = S.terms.filter(t => t.id !== +q('[data-ktd]').dataset.ktd);
    else return;
    e.stopImmediatePropagation();
    drawSets();
    save();
    if (q('[data-ka]')) $('kn' + S.cats.at(-1).id).select();
  },
  true,
);
$('sp').addEventListener(
  'input',
  e => {
    const row = e.target.closest('[data-kid]');
    if (!row) return;
    e.stopImmediatePropagation();
    const k = S.cats.find(k => k.id === +row.dataset.kid);
    if ('kn' in e.target.dataset) k.n = e.target.value;
    else k.w = e.target.value;
  },
  true,
);
$('sp').addEventListener(
  'change',
  e => {
    const k = e.target.closest('[data-kid]') && S.cats.find(k => k.id === +e.target.closest('[data-kid]').dataset.kid);
    if (!k) return;
    e.stopImmediatePropagation();
    k.n = k.n.trim() || 'Kategorie';
    k.w = k.w.trim();
    if ('kn' in e.target.dataset) e.target.value = k.n;
    save();
  },
  true,
);
$('sp').addEventListener(
  'submit',
  e => {
    if (e.target.id !== 'f-tg') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const v = $('tg-new').value.trim();
    if (v) S.terms.push({ id: newId(), t: v, k: '', in: ['tags'], o: '', c: 'zu' });
    drawSets();
    save();
    $('tg-new').focus();
  },
  true,
);
/* ---- Eine Zeile fuer alles: erkennt selbst, wohin es gehoert ---- */
let qk = '';
const KN = { tasks: 'Aufgabe', dates: 'Termin', shows: 'Vorstellung', people: 'Kontakt', fields: 'Platz und Kosten', note: 'Notiz', pay: 'Bezahlt' };
const payF = v =>
  /(?<!\p{L})(?:bezahlt|überwiesen|hinterlegt)(?!\p{L})/iu.test(v) &&
  S.fields.find(f => [f.name, ...kzs(f)].some(n => v.toLowerCase().includes(n.toLowerCase())) && card().f[f.name]);
function guess(v) {
  const l = v.trim();
  if (!l) return '';
  if (payF(l)) return 'pay';
  if (!isCity(card()) && SHOW.test(parseDate(l).title) && parseShows(l).items.length) return 'shows';
  if (/@|^(?:herr|frau)\s|(?:\+49|\b0\d)[\d\s\/-]{6,}/i.test(l)) return 'people';
  if (/^notiz\b/i.test(l)) return 'note';
  const w = l.toLowerCase();
  if (
    !isCity(card()) &&
    (S.fields.some(f => w.startsWith(f.name.toLowerCase() + ' ') || w.startsWith(f.name.toLowerCase() + ':')) ||
      (/€|euro|netto|brutto/i.test(l) && parseFields(l).length))
  )
    return 'fields';
  const p = parsePerson(l);
  if (p.org && !parseDate(l).own) return 'people';
  const d = parseDate(l);
  if (d.own && !d.bis && (d.from || d.items[0]?.to || /begehung|abnahme|übergabe|treffen|aufbau|abbau|besichtigung/i.test(l))) return 'dates';
  return 'tasks';
}
function qHint() {
  const v = $('q-in').value,
    k = qk || guess(v);
  if (!v.trim()) {
    qk = '';
    return void ($('q-h').innerHTML = '');
  }
  let t = '';
  if (k === 'pay') t = esc(payF(v).name) + ' wird abgehakt';
  else if (k === 'tasks') {
    const d = parseTask(v);
    t = esc(d.text) + (d.date ? ', ' + taskWhen(d) : '');
  } else if (k === 'dates') {
    const d = parseDate(v);
    t = d.date ? esc(d.title) + ', ' + when({ ...d, date: d.items[0].from, end: d.items[0].to }) : 'Datum fehlt noch';
  } else if (k === 'shows') {
    const d = parseShows(v);
    t = d.items.map(o => showDay(o) + (o.from ? ', ' + o.from + ' Uhr' : '')).join(' und ') || 'Datum fehlt noch';
  } else if (k === 'people') {
    const p = parsePerson(v);
    t = [[p.anrede, p.name].filter(Boolean).join(' '), p.org, p.role, p.job, p.tel, p.mail].filter(Boolean).map(esc).join(' · ');
  } else if (k === 'fields')
    t = parseFields(v)
      .map(d => esc(d.name) + ': ' + esc(d.type === 'info' ? pretty(d.v, d.name) : d.text))
      .join(' · ');
  else t = esc(tidy(v.replace(/^notiz:?\s*/i, '')));
  $('q-h').innerHTML = `<b>${KN[k]}</b>: ${t}<br>${Object.entries(KN)
    .filter(([x]) => (x !== 'pay' || k === 'pay') && !(isCity(card()) && /shows|fields/.test(x)))
    .map(([x, n]) => `<button type="button" data-qk="${x}" aria-pressed="${x === k}">${n}</button>`)
    .join('')}`;
}
$('q-in').oninput = qHint;
$('q-h').onclick = e => {
  const b = e.target.closest('[data-qk]');
  if (b) {
    qk = b.dataset.qk;
    qHint();
    $('q-in').focus();
  }
};
$('f-qk').onsubmit = e => {
  e.preventDefault();
  e.stopPropagation();
  const v = $('q-in').value.trim(),
    k = qk || guess(v);
  if (!v) return;
  const c = card();
  if (k === 'pay') {
    if (!markOf(c, 'pay', payF(v).id)) toggleMark(c, 'pay', payF(v).id);
    touch(c);
    draw();
  } else if (k === 'note') {
    c.note = [c.note, tidy(v.replace(/^notiz:?\s*/i, ''))].filter(Boolean).join('\n');
    touch(c);
    draw();
  } else {
    const i = inputOf(k),
      box = i.id.slice(2);
    i.value = v;
    add(box, k);
    if (i.value) {
      i.value = '';
      hint(box);
      return $('q-in').focus(); // Datum fehlt: der Hinweis unter der Zeile sagt es
    }
    if (fe) {
      $('q-in').value = qk = '';
      return qHint(); // nur der Name eines Feldes: es ist jetzt zum Ausfuellen offen
    }
  }
  $('q-in').value = '';
  qk = '';
  qHint();
  setLook(true);
  $('q-in').focus();
  toast(k === 'pay' ? 'Als bezahlt abgehakt' : KN[k] + ' eingetragen');
};
$('card').addEventListener('keydown', e => {
  if (look && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) $('q-in').focus();
});
