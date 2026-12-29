'use strict';
/* Start: anmelden, Stand laden, anzeigen, Live-Verbindung aufbauen. */
$('c-log').onclick = openLog;
$('c-del').onclick = () => {
  const c = card(),
    i = S.cards.indexOf(c),
    n = titleOf(c);
  $('card').close();
  S.cards.splice(i, 1);
  draw();
  toast(`${n} gelöscht`, () => {
    S.cards.splice(i, 0, c);
    draw();
    show(c.id);
  });
};
$('b-me').onclick = () => {
  setView('settings');
  sec = 'me';
  drawSets();
};
(async () => {
  document.documentElement.classList.toggle('still', !S.anim);
  for (;;) {
    try {
      const r = await fetch('me.php', { cache: 'no-store' }),
        j = await r.json();
      if (r.ok) me = j;
      else await askLogin(j.setup);
      await load();
      break;
    } catch (e) {
      netState(1);
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  $('b-me').textContent = (me.fullName || me.username)[0].toUpperCase();
  $('b-me').title = me.fullName || me.username;
  setView('board');
  await document.fonts?.ready;
  if (!open) {
    draw();
    intro();
  }
  connect();
})();
