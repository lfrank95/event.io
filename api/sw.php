<?php
declare(strict_types=1);

// Service Worker: haelt die Oberflaeche auf dem Geraet, damit die App auch ohne Server startet. Die Kennung haengt am Inhalt der
// Dateien: Nach einem Update holt sich jedes Geraet von selbst einmal alles neu, ganz oder gar nicht.
header('Content-Type: text/javascript; charset=utf-8');
header('Cache-Control: no-store');
$files = ['index.html', 'app.css', 'manifest.json'];
foreach (['js/*.js', 'fonts/*', '*.png'] as $g) foreach (glob(__DIR__ . "/$g") ?: [] as $f) $files[] = substr($f, strlen(__DIR__) + 1);
$hash = substr(md5(implode('', array_map(fn($f) => $f . md5_file(__DIR__ . "/$f"), $files)) . md5_file(__FILE__)), 0, 12);
echo "const V = 'shell-$hash', FILES = " . json_encode($files, JSON_UNESCAPED_SLASHES) . ";\n";
?>
const DOCS = 'files', at = p => new URL(p, registration.scope).href;
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(at(f), { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', e =>
  e.waitUntil(
    caches
      .keys()
      .then(l => Promise.all(l.filter(k => k.startsWith('shell-') && k !== V).map(k => caches.delete(k))))
      .then(() => clients.claim()),
  ),
);
const page = t => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Offline</title><body style="font:18px/1.5 system-ui;background:#14171c;color:#e9ecf1;display:grid;place-items:center;min-height:90vh;padding:24px;text-align:center">${t}`, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
// Dateien: frisch vom Server, sonst die Kopie vom Geraet
async function doc(req) {
  const hit = await (await caches.open(DOCS)).match(req.url),
    ac = new AbortController(),
    t = hit && setTimeout(() => ac.abort(), 4000);
  try {
    const r = await fetch(req.url, { credentials: 'same-origin', signal: ac.signal });
    if (r.status < 500 || !hit) return r.status < 500 ? r : page('Der Server ist gerade nicht erreichbar, und diese Datei liegt nicht auf dem Gerät.');
  } catch {
  } finally {
    clearTimeout(t);
  }
  return hit || page('Keine Verbindung, und diese Datei liegt nicht auf dem Gerät.');
}
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.endsWith('/api.php') && u.searchParams.get('action') === 'download_file') return e.respondWith(doc(e.request));
  const f = u.href.split(/[?#]/)[0] === registration.scope ? 'index.html' : u.pathname.slice(new URL(registration.scope).pathname.length);
  if (FILES.includes(f)) e.respondWith(caches.open(V).then(c => c.match(at(f))).then(r => r || fetch(e.request)));
});
