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
  const show = async () => {
    drawMe();
    setView('board');
    await document.fonts?.ready;
    if (!open) {
      draw();
      intro();
    }
  };
  // Liegt ein Stand auf dem Geraet, ist er sofort da; der Server wird im Hintergrund gefragt
  const cached = await fromDevice();
  if (cached) await show();
  for (let n = 0; ; n++) {
    try {
      const r = await fetch('me.php' + (me?.tag ? '?u=' + me.tag : ''), { cache: 'no-store', signal: AbortSignal.timeout(8000) }),
        j = await r.json();
      if (r.status >= 500) throw j;
      if (cached && ((r.ok && j.username !== me.username) || j.gone)) {
        await wipe();
        return location.reload();
      }
      if (r.ok) {
        me = j;
        if (me.mustChange) await newPassword();
      } else await askLogin(j.setup);
      await load();
      break;
    } catch {
      netState(1);
      await new Promise(r => {
        const t = setTimeout(r, Math.min(15000, 3000 + n * 1500));
        addEventListener('online', () => (clearTimeout(t), r()), { once: true });
      });
    }
  }
  if (cached) drawMe();
  else await show();
  connect();
  navigator.storage?.persist?.();
})();
