'use strict';
/* Alles, was mit Konto und Server zu tun hat: Anmeldung, wer gerade da ist, Zugangsdaten, Benutzer, Verlauf. */

/* ---------- Anmeldung ---------- */
let loginWait = null;
function askLogin(setup) {
  if (loginWait) return loginWait;
  const d = $('login'),
    again = !!me;
  $('li-h').textContent = setup ? 'Willkommen bei event.org' : 'Anmelden';
  $('li-sub').textContent = setup
    ? 'Lege deinen Zugang an. Er darf alles, weitere Benutzer legst du später in den Einstellungen an.'
    : again
      ? 'Deine Sitzung ist abgelaufen. Was du eingegeben hast, ist noch da und wird gleich gespeichert.'
      : '';
  $('li-go').textContent = setup ? 'Zugang anlegen' : 'Anmelden';
  $('li-keep').hidden = !!setup;
  $('li-named').hidden = !setup;
  $('li-err').textContent = '';
  $('li-pass').autocomplete = setup ? 'new-password' : 'current-password';
  if (again) $('li-user').value = me.username;
  d.classList.toggle('over', again);
  d.oncancel = e => e.preventDefault();
  d.showModal();
  $(again ? 'li-pass' : setup ? 'li-name' : 'li-user').focus();
  return (loginWait = new Promise(done => {
    $('f-login').onsubmit = async e => {
      e.preventDefault();
      $('li-go').disabled = true;
      $('li-err').textContent = '';
      try {
        const r = await fetch(setup ? 'setup.php' : 'login.php', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: $('li-user').value.trim(),
            password: $('li-pass').value,
            fullName: $('li-name').value.trim(),
            rememberMe: $('li-rem').checked,
          }),
        });
        const j = await r.json().catch(() => ({ error: 'Der Server antwortet gerade nicht richtig.' }));
        if (!r.ok) {
          $('li-err').textContent = j.error;
          $('li-pass').select();
          return;
        }
        if (again && j.username !== me.username) return location.reload();
        me = j;
        $('li-pass').value = '';
        loginWait = null;
        d.close();
        done();
      } catch {
        $('li-err').textContent = 'Keine Verbindung zum Server.';
      } finally {
        $('li-go').disabled = false;
      }
    };
  }));
}

function drawMe() {
  $('b-me').textContent = (me.fullName || me.username)[0].toUpperCase();
  $('b-me').title = me.fullName || me.username;
}

/* ---------- Wer schaut sich gerade was an ---------- */
function drawViewers() {
  const at = id => [...new Set([...VIEWERS.values()].filter(v => v.place === id && v.user !== me?.username).map(v => v.name || cap(v.user)))],
    html = l => l.map(n => `<i>${esc(n)}</i>`).join('');
  document.querySelectorAll('#board .card .who').forEach(e => e.remove());
  new Set([...VIEWERS.values()].map(v => v.place)).forEach(id => {
    const l = at(id);
    if (l.length)
      document
        .querySelector(`#board [data-card="${id}"]`)
        ?.insertAdjacentHTML('beforeend', `<span class="who" title="schaut sich das gerade an">${html(l)}</span>`);
  });
  $('c-who').innerHTML = open ? html(at(open)) : '';
}

/* ---------- Verlauf ---------- */
const clock = ts => {
  const d = new Date(ts * 1000);
  return `${nice(ymd(d))}, ${p2(d.getHours())}:${p2(d.getMinutes())} Uhr`;
};
const logRow = (e, where) =>
  `<li><b>${esc(e.who)}</b>${where ? ` <span class="dim">bei ${esc(e.label)}</span>` : ''}<br>${esc(e.text)}<small>${clock(e.ts)}</small></li>`;
async function openLog() {
  $('lg').innerHTML = '<li>Lädt …</li>';
  $('log').showModal();
  try {
    const r = await call('journal&place=' + open);
    $('lg').innerHTML = r.entries.map(e => logRow(e)).join('') || '<li>Noch nichts passiert.</li>';
  } catch (e) {
    $('lg').innerHTML = `<li>${esc(e.message)}</li>`;
  }
}
async function moreLog(fresh) {
  const box = $('jl'),
    find = $('j-find').value.trim();
  if (!box) return;
  const last = fresh ? 0 : +box.lastElementChild?.dataset.id || 0;
  try {
    const r = await call(`journal&limit=50&before=${last}&find=${encodeURIComponent(find)}`);
    if (!$('jl') || $('j-find').value.trim() !== find) return;
    const html = r.entries.map(e => logRow(e, true).replace('<li>', `<li data-id="${e.id}">`)).join('');
    if (fresh) box.innerHTML = html || '<li>Nichts gefunden.</li>';
    else box.insertAdjacentHTML('beforeend', html);
    $('j-more').hidden = r.entries.length < 50;
  } catch (e) {
    toast(e.message);
  }
}

/* ---------- Einstellungen, die der Server braucht ---------- */
const inp = (id, l, v, x = '') => `<label>${l}<input id="${id}" value="${esc(v ?? '')}" autocomplete="off" ${x}></label>`;
const status = (id, ok, t) => {
  const e = $(id);
  if (e) {
    e.className = 'st ' + (ok === null ? '' : ok ? 'ok' : 'no');
    e.textContent = t;
  }
};
const davForm = (k, t, hint) => {
  const c = SYNC?.[k] || {};
  return `<form class="vs" data-f="${k}"><h3 style="margin:18px 0 0">${t}</h3><div class="g">${inp(k + '-url', hint, c.url, 'class="w" placeholder="https://dav.example.org/…" inputmode="url"').replace('<label>', '<label class="w">')}${inp(k + '-username', 'Benutzername', c.username)}${inp(k + '-password', 'Passwort', c.password, 'type="password" autocomplete="new-password"')}</div>
  <label class="tgl"><span><b>Automatisch übertragen</b><small>Jede Änderung ist nach wenigen Sekunden auf dem Handy</small></span><input type="checkbox" role="switch" id="${k}-auto" ${(c.interval || 'manual') !== 'manual' ? 'checked' : ''}></label>
  <p class="st" id="${k}-st"></p><div class="act"><button type="button" data-act="test:${k}">Verbindung testen</button><button type="button" data-act="sync:${k}">Jetzt abgleichen</button><button class="go">Speichern</button></div></form>`;
};
let USERS = [];
const SERVER_SETS = {
  dav: [
    'Kalender und Kontakte aufs Handy',
    'CalDAV und CardDAV',
    () =>
      `<p class="dim">Übertragen wird nur von der App zum Handy. Nimm einen eigenen, leeren Kalender und ein eigenes Adressbuch: Alles andere darin wird gelöscht. Welche Spalten mitkommen, stellst du bei den Spalten ein.</p>${davForm('caldav', 'Kalender', 'Adresse des Kalenders')}${davForm('carddav', 'Kontakte', 'Adresse des Adressbuchs')}`,
    true,
    () => davStatus(),
  ],
  mail: [
    'Serienmail',
    'Versand und Vorlage',
    () => {
      const c = SYNC?.smtp || {};
      return `${me.role === 'admin' ? `<form class="vs" data-f="smtp"><div class="g">${inp('smtp-server', 'Mailserver', c.server, 'placeholder="smtp.example.org"')}${inp('smtp-port', 'Port', c.port || '587', 'inputmode="numeric"')}${inp('smtp-username', 'Benutzername', c.username)}${inp('smtp-password', 'Passwort', c.password, 'type="password" autocomplete="new-password"')}${inp('smtp-senderName', 'Name des Absenders', c.senderName || S.org)}${inp('smtp-senderEmail', 'E-Mail des Absenders', c.senderEmail, 'inputmode="email"')}</div><p class="st" id="smtp-st"></p><div class="act"><button type="button" data-act="test:smtp">Verbindung testen</button><button class="go">Speichern</button></div></form>` : ''}
    <form class="vs" data-f="tpl"><h3 style="margin:18px 0 0">Vorlage</h3>${inp('tpl-link', 'Link für Geschäftspartner', MAIL.link, 'placeholder="https://…" inputmode="url"')}<label>Text (HTML)<textarea id="tpl-text" rows="12" style="font:14px/1.5 ui-monospace,monospace">${esc(MAIL.template || MAIL_DEFAULT)}</textarea></label><p class="dim small" style="margin:0">Platzhalter: ${Object.keys(
      MERGE,
    )
      .map(k => `{{${k}}}`)
      .join(', ')}</p><p class="st" id="tpl-st"></p><div class="act"><button class="go">Speichern</button></div></form>`;
    },
  ],
  users: ['Benutzer', 'Zugänge und Rollen', () => `<div id="ul"><p class="dim">Lädt …</p></div>`, true, () => loadUsers()],
  me: [
    'Mein Zugang',
    'Name, Passwort, Abmelden',
    () =>
      `<p class="dim">Angemeldet mit dem Benutzernamen <b style="color:var(--ink)">${esc(me.username)}</b>${me.role === 'admin' ? ' (Admin)' : ''}.</p><form class="vs" data-f="name">${inp('me-name', 'Dein Name', me.fullName || me.username, 'autocomplete="name" maxlength="100"')}<p class="dim small" style="margin:0">So sehen dich die anderen, auch im Verlauf.</p><p class="st" id="name-st"></p><div class="act"><button class="go">Name speichern</button></div></form><form class="vs" data-f="pw"><h3 style="margin:18px 0 0">Passwort</h3><div class="g">${inp('pw-old', 'Bisheriges Passwort', '', 'type="password" autocomplete="current-password"')}${inp('pw-new', 'Neues Passwort', '', 'type="password" autocomplete="new-password" minlength="8"')}</div><p class="st" id="pw-st"></p><div class="act"><button type="button" data-act="logout" style="margin-right:auto">Abmelden</button><button class="go">Passwort ändern</button></div></form>`,
  ],
  log: [
    'Änderungsprotokoll',
    'Wer hat wann was geändert',
    () =>
      `<input id="j-find" type="search" placeholder="Name, Platz oder Text" aria-label="Protokoll durchsuchen"><ul class="lg2" id="jl" style="margin-top:10px"></ul><button data-act="more" id="j-more" hidden>Mehr laden</button>`,
    true,
    () => {
      let t;
      $('j-find').oninput = () => {
        clearTimeout(t);
        t = setTimeout(() => moreLog(true), 250);
      };
      moreLog(true);
    },
  ],
};
async function saveSync(k, vals, st) {
  const next = { ...SYNC };
  next[k] = { ...next[k], ...vals };
  try {
    await call('patch_settings', { field: 'syncConfig', value: next, expected_old: SYNC || {} });
    SYNC = next;
    status(st, true, 'Gespeichert.');
  } catch (e) {
    if (e.status === 409) {
      SYNC = e.body.current_value;
      drawSets();
    }
    status(st, false, e.message);
  }
}
const davVals = k => ({
  url: $(k + '-url').value.trim(),
  username: $(k + '-username').value.trim(),
  password: $(k + '-password').value,
  interval: $(k + '-auto').checked ? 'instant' : 'manual',
});
const smtpVals = () => Object.fromEntries(['server', 'port', 'username', 'password', 'senderName', 'senderEmail'].map(f => [f, $('smtp-' + f).value.trim()]));
async function davStatus() {
  if (sec !== 'dav' || view !== 'settings' || !$('caldav-st')) return;
  try {
    const r = await call('sync_status');
    for (const k of ['caldav', 'carddav']) {
      const s = r[k],
        c = SYNC?.[k];
      if (!$(k + '-st')) return;
      if (!c?.url) status(k + '-st', null, 'Noch nicht eingerichtet.');
      else if (!s.alive) status(k + '-st', false, 'Der Sync-Dienst meldet sich nicht.');
      else if (s.pending) status(k + '-st', null, 'Gleicht ab …');
      else if (s.error) status(k + '-st', false, s.error);
      else
        status(
          k + '-st',
          true,
          `${s.objects} ${k === 'caldav' ? 'Termine' : 'Kontakte'} auf dem Server${s.last_ok ? `, zuletzt geprüft ${clock(s.last_ok)}` : ''}.`,
        );
    }
    setTimeout(davStatus, r.caldav.pending || r.carddav.pending ? 1500 : 10000);
  } catch {
    setTimeout(davStatus, 10000);
  }
}
async function loadUsers() {
  try {
    USERS = (await call('users_list')).users;
    if (!$('ul')) return;
    $('ul').innerHTML =
      `<ul class="rows">${USERS.map(u => `<li class="row ur"><span class="av" style="--c:#5a6475">${esc((u.full_name || u.username)[0].toUpperCase())}</span><span class="main">${esc(u.full_name || u.username)} <span class="dim small">${esc(u.username)}</span><span class="kc">${bdg(u.role === 'admin' ? 'Admin' : 'Bearbeiten', u.role === 'admin' ? 'zu' : '')}</span></span>${u.username === me.username ? '<span class="dim small" style="padding-right:12px">das bist du</span>' : `<button class="flat small" data-act="role:${u.id}">${u.role === 'admin' ? 'Admin entziehen' : 'Zum Admin machen'}</button><button class="flat small" data-act="uname:${u.id}">Name ändern</button><button class="flat small" data-act="upw:${u.id}">Passwort setzen</button><button class="flat small" data-act="udel:${u.id}" style="color:var(--red)">Entfernen</button>`}</li>`).join('')}</ul>
      <form class="vs" data-f="user" style="margin-top:18px"><h3 style="margin:0">Neuer Benutzer</h3><div class="g">${inp('u-full', 'Name', '', 'placeholder="Stefanie"')}${inp('u-name', 'Benutzername zum Anmelden', '', 'autocapitalize="none"')}${inp('u-pass', 'Passwort (mindestens 8 Zeichen)', '', 'type="password" autocomplete="new-password"')}<label>Darf<select id="u-role"><option value="user">Bearbeiten</option><option value="admin">Alles (Admin)</option></select></label></div><p class="st" id="user-st"></p><div class="act"><button type="button" data-act="kick" style="margin-right:auto">Alle Geräte abmelden</button><button class="go">Anlegen</button></div></form>`;
  } catch (e) {
    if ($('ul')) $('ul').textContent = e.message;
  }
}
function serverSubmit(f) {
  const k = f.dataset.f;
  if (!k) return false;
  (async () => {
    if (k === 'caldav' || k === 'carddav') {
      await saveSync(k, davVals(k), k + '-st');
      setTimeout(davStatus, 1500);
    } else if (k === 'smtp') await saveSync('smtp', smtpVals(), 'smtp-st');
    else if (k === 'tpl') {
      try {
        for (const [field, key, v] of [
          ['mailLink', 'link', $('tpl-link').value.trim()],
          ['mailTemplate', 'template', $('tpl-text').value],
        ])
          if (v !== (MAIL[key] || (key === 'template' ? MAIL_DEFAULT : ''))) {
            await call('patch_settings', { field, value: v, expected_old: MAIL[key] });
            MAIL[key] = v;
          }
        status('tpl-st', true, 'Gespeichert.');
      } catch (e) {
        status('tpl-st', false, e.message);
      }
    } else if (k === 'name') {
      try {
        const fullName = $('me-name').value.trim();
        await call('users_set_fullname', { fullName });
        me.fullName = fullName;
        drawMe();
        status('name-st', true, 'Gespeichert.');
      } catch (e) {
        status('name-st', false, e.message);
      }
    } else if (k === 'pw') {
      try {
        await call('password', { old: $('pw-old').value, new: $('pw-new').value });
        $('pw-old').value = $('pw-new').value = '';
        status('pw-st', true, 'Geändert. Andere Geräte müssen sich neu anmelden.');
      } catch (e) {
        status('pw-st', false, e.message);
      }
    } else if (k === 'user') {
      try {
        await call('users_create', {
          username: $('u-name').value.trim(),
          password: $('u-pass').value,
          fullName: $('u-full').value.trim(),
          role: $('u-role').value,
        });
        await loadUsers();
        toast('Benutzer angelegt');
      } catch (e) {
        status('user-st', false, e.message);
      }
    }
  })();
  return true;
}
// Schritte, die sich nicht zuruecknehmen lassen, brauchen einen zweiten Klick auf denselben Knopf
function sure(b, text) {
  if (b.dataset.sure) return true;
  const old = b.textContent;
  b.dataset.sure = 1;
  b.textContent = text;
  setTimeout(() => {
    delete b.dataset.sure;
    b.textContent = old;
  }, 3500);
  return false;
}
async function serverAct(b) {
  const [a, k] = b.dataset.act.split(':'),
    u = USERS.find(x => String(x.id) === k);
  try {
    if (a === 'test') {
      const id = k + '-st';
      status(id, null, 'Teste …');
      const r = await call('test_connection', { type: k, config: k === 'smtp' ? smtpVals() : davVals(k) }, { timeout: 60000 });
      status(id, r.success, r.message);
    } else if (a === 'sync') {
      await call('sync_request', { type: k });
      status(k + '-st', null, 'Gleicht ab …');
      setTimeout(davStatus, 1500);
    } else if (a === 'more') moreLog(false);
    else if (a === 'logout') {
      await call('logout', {});
      ready = false;
      location.reload();
    } else if (a === 'role') {
      await call('users_set_role', { id: u.id, role: u.role === 'admin' ? 'user' : 'admin' });
      loadUsers();
    } else if (a === 'udel') {
      if (!sure(b, 'Wirklich entfernen?')) return;
      await call('users_delete', { id: u.id });
      loadUsers();
    } else if (a === 'kick') {
      if (!sure(b, 'Wirklich alle abmelden?')) return;
      await call('invalidate_all_remember_tokens', {});
      toast('Alle Geräte müssen sich beim nächsten Mal neu anmelden');
    } else if (a === 'upw' || a === 'uname') {
      const li = b.closest('li'),
        was = li.querySelector('form'),
        pw = a === 'upw';
      was?.remove();
      if (was?.dataset.a === a) return;
      li.insertAdjacentHTML(
        'beforeend',
        `<form class="add" data-a="${a}" style="width:100%;padding:0 10px 10px"><input ${pw ? `type="password" autocomplete="new-password" minlength="8" placeholder="Neues Passwort für ${esc(u.full_name || u.username)}" aria-label="Neues Passwort"` : `value="${esc(u.full_name || '')}" maxlength="100" aria-label="Name"`}><button class="go">${pw ? 'Setzen' : 'Speichern'}</button></form>`,
      );
      const f = li.querySelector('form');
      f.querySelector('input').focus();
      f.onsubmit = async e => {
        e.preventDefault();
        e.stopPropagation();
        try {
          const v = f.querySelector('input').value;
          await call(pw ? 'users_set_password' : 'users_set_fullname', { id: u.id, ...(pw ? { password: v } : { fullName: v }) });
          f.remove();
          if (pw) toast('Passwort gesetzt');
          else loadUsers();
        } catch (x) {
          toast(x.message);
        }
      };
    }
  } catch (e) {
    toast(e.message);
  }
}
