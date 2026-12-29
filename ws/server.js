// Kleiner, bewusst simpler WebSocket-Relay-Dienst: nimmt Aenderungsmeldungen vom PHP-Backend
// per HTTP entgegen (POST /notify) und verteilt sie sofort an alle verbundenen Browser per
// WebSocket. Kein Redis/Message-Queue noetig fuer diese Groessenordnung - ein einzelner
// Node-Prozess haelt alle Verbindungen im Speicher.
//
// Bewusst OHNE das "ws"-Paket umgesetzt, nur mit Node-Bordmitteln (http/crypto) - eine
// Abhaengigkeit weniger im Docker-Image, und das WebSocket-Protokoll (RFC 6455) ist fuer den
// hier gebrauchten einfachen Fall (Text-Nachrichten, kein grosses Datenaufkommen) ueberschaubar
// genug, um es direkt selbst zu implementieren.
const http = require('http');
const crypto = require('crypto');

const PORT = process.env.WS_PORT || 3001;
// Gemeinsames Geheimnis fuer /notify (nur die App darf Aenderungen einspeisen). Leer = Pruefung aus (nicht empfohlen).
const NOTIFY_TOKEN = process.env.NOTIFY_TOKEN || '';
// Oeffentlicher Hostname (z.B. kanban.example.com). Gesetzt: WebSocket-Verbindungen von Browsern, deren Origin weder
// dieser Host noch ein lokaler/privater Host ist, werden abgelehnt (Schutz vor fremden Webseiten). Leer = keine Pruefung.
const PUBLIC_HOSTNAME = (process.env.PUBLIC_HOSTNAME || '').trim().toLowerCase();
function originAllowed(origin) {
  if (!PUBLIC_HOSTNAME) return true;
  if (!origin) return true; // Nicht-Browser-Clients senden keinen Origin
  let host;
  try { host = new URL(origin).hostname.toLowerCase(); } catch (e) { return false; }
  if (host === PUBLIC_HOSTNAME || host === 'localhost' || host === '127.0.0.1') return true;
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
}
const WS_MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const clients = new Set();
// Adresse der App (fuer die Pruefung der Anmelde-Tokens) - im Docker-Netz der Servicename "app".
const APP_URL = process.env.APP_INTERNAL_URL || 'http://app';
const LOCK_TTL_MS = 90 * 1000;      // Sperre verfaellt, wenn 90s kein Herzschlag kommt
const AUTH_TIMEOUT_MS = 8 * 1000;   // wer sich nicht anmeldet, wird getrennt
let nextConnId = 1;
// Eintrags-Sperren: key (z.B. "contacts:12") -> { conn, user, ts }
const locks = new Map();

function acceptKeyFor(clientKey) {
  return crypto.createHash('sha1').update(clientKey + WS_MAGIC).digest('base64');
}

// Baut einen einzelnen WebSocket-Text-Frame (unmaskiert, wie es fuer Server->Client
// vorgesehen ist). Nur die Rahmengroessen behandelt, die hier tatsaechlich vorkommen
// (Nachrichten deutlich unter 64KB - fuer diese Anwendung ausreichend).
function encodeTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

// Dekodiert einen einzelnen, vom Client gesendeten (immer maskierten) Frame. Gibt
// { opcode, payload, rest } zurueck oder null, wenn der Puffer noch nicht genug Daten fuer
// einen kompletten Frame enthaelt (dann wird spaeter mit mehr Daten erneut versucht).
function decodeFrame(buf) {
  if (buf.length < 2) return null;
  const opcode = buf[0] & 0x0f;
  const masked = (buf[1] & 0x80) !== 0;
  let len = buf[1] & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return null;
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return null;
    len = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }
  const maskLen = masked ? 4 : 0;
  if (buf.length < offset + maskLen + len) return null; // noch nicht vollstaendig angekommen
  let payload = buf.subarray(offset + maskLen, offset + maskLen + len);
  if (masked) {
    const mask = buf.subarray(offset, offset + 4);
    const unmasked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i % 4];
    payload = unmasked;
  }
  return { opcode, payload, rest: buf.subarray(offset + maskLen + len) };
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/notify') {
    if (NOTIFY_TOKEN) {
      const given = String(req.headers['x-notify-token'] || '');
      const a = Buffer.from(given), b = Buffer.from(NOTIFY_TOKEN);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        console.warn('/notify abgelehnt: falsches oder fehlendes X-Notify-Token');
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'forbidden' }));
        req.resume();
        return;
      }
    }
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      broadcast(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, delivered: clients.size }));
    });
    return;
  }
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, connections: clients.size }));
    return;
  }
  const { cookie: _c, authorization: _a, ...safeH } = req.headers;
  console.warn('HTTP-Anfrage ohne Upgrade: ' + req.method + ' ' + req.url + ' headers=' + JSON.stringify(safeH));
  res.writeHead(404);
  res.end();
});

server.on('upgrade', (req, socket) => {
  const reject = (reason) => {
    const { cookie, authorization, ...safeHeaders } = req.headers; // nie Cookies/Tokens ins Log schreiben
    console.warn('WS-Upgrade abgelehnt (' + reason + '): url=' + req.url + ' headers=' + JSON.stringify(safeHeaders));
    socket.destroy();
  };
  // Apache haengt je nach Weiterleitungs-Schreibweise den Pfad evtl. doppelt an (/ws/ws) - beides akzeptieren.
  if (!/^\/ws(\/ws)?$/.test(req.url.split('?')[0])) return reject('url');
  if ((req.headers['upgrade'] || '').toLowerCase() !== 'websocket') return reject('upgrade-header');
  if (!originAllowed(req.headers['origin'])) return reject('origin');
  const clientKey = req.headers['sec-websocket-key'];
  if (!clientKey) return reject('sec-websocket-key fehlt');
  const acceptKey = acceptKeyFor(clientKey);
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${acceptKey}\r\n\r\n`
  );

  socket.isAlive = true;
  socket.authed = false;
  socket.connId = nextConnId++;
  clients.add(socket);
  setTimeout(() => { if (!socket.authed) { try { socket.destroy(); } catch (e) {} } }, AUTH_TIMEOUT_MS);
  let buffer = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    if (buffer.length > 256 * 1024) { socket.destroy(); return; } // so grosse Nachrichten schickt die App nie
    let frame;
    while ((frame = decodeFrame(buffer)) !== null) {
      buffer = frame.rest;
      if (frame.opcode === 0x8) { socket.end(); return; } // Close-Frame
      if (frame.opcode === 0xA) { socket.isAlive = true; } // Pong
      if (frame.opcode === 0x1) handleClientMessage(socket, frame.payload.toString('utf8'));
    }
  });
  const cleanup = () => { clients.delete(socket); releaseAllOf(socket); };
  socket.on('close', cleanup);
  socket.on('error', cleanup);
});

// Alle 30s pruefen, ob Verbindungen noch leben (z.B. Laptop zugeklappt, ohne sauberes
// Schliessen) - ein einfacher Ping-Frame, wer nicht mehr reagiert, wird beim naechsten
// Durchlauf entfernt.
const PING_FRAME = Buffer.from([0x89, 0x00]);
setInterval(() => {
  for (const socket of clients) {
    if (socket.isAlive === false) { socket.destroy(); clients.delete(socket); releaseAllOf(socket); continue; }
    socket.isAlive = false;
    try { socket.write(PING_FRAME); } catch (e) { clients.delete(socket); }
  }
}, 30000);

// Verteilt nur an angemeldete Verbindungen (optional ohne eine bestimmte).
function broadcast(messageJson, exceptSocket) {
  const frame = encodeTextFrame(messageJson);
  for (const socket of clients) {
    if (!socket.authed || socket === exceptSocket) continue;
    try { socket.write(frame); } catch (e) { clients.delete(socket); }
  }
}
function sendTo(socket, obj) {
  try { socket.write(encodeTextFrame(JSON.stringify(obj))); } catch (e) { /* Verbindung weg */ }
}
function verifyToken(token) {
  return new Promise((resolve) => {
    const url = APP_URL + '/ws_verify.php?token=' + encodeURIComponent(token);
    const req = http.get(url, { timeout: 4000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => { try { const j = JSON.parse(body); resolve(j.ok ? j.username : null); } catch (e) { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
function releaseLock(key) {
  if (!locks.has(key)) return;
  locks.delete(key);
  broadcast(JSON.stringify({ type: 'unlock', key }));
}
function releaseAllOf(socket) {
  for (const [key, l] of [...locks]) if (l.conn === socket.connId) releaseLock(key);
}
function handleClientMessage(socket, text) {
  let msg;
  try { msg = JSON.parse(text); } catch (e) { return; }
  if (!msg || typeof msg.type !== 'string') return;
  if (msg.type === 'hello') {
    if (socket.authed || socket.authing) return;
    socket.authing = true;
    verifyToken(String(msg.token || '')).then((user) => {
      socket.authing = false;
      if (!user) { sendTo(socket, { type: 'auth_failed' }); socket.end(); return; }
      socket.authed = true; socket.user = user;
      sendTo(socket, { type: 'hello_ok', conn: socket.connId, user,
        locks: [...locks].map(([key, l]) => ({ key, user: l.user, conn: l.conn })) });
    });
    return;
  }
  if (!socket.authed) return; // alles Weitere nur nach erfolgreicher Anmeldung
  const key = typeof msg.key === 'string' ? msg.key.slice(0, 120) : '';
  if (msg.type === 'lock' && key) {
    const cur = locks.get(key);
    if (!cur || cur.conn === socket.connId) {
      locks.set(key, { conn: socket.connId, user: socket.user, ts: Date.now() });
      if (!cur) broadcast(JSON.stringify({ type: 'lock', key, user: socket.user, conn: socket.connId }));
    } else {
      sendTo(socket, { type: 'lock_denied', key, user: cur.user, conn: cur.conn });
    }
  } else if (msg.type === 'unlock' && key) {
    const cur = locks.get(key);
    if (cur && cur.conn === socket.connId) releaseLock(key);
  } else if (msg.type === 'beat') {
    for (const l of locks.values()) if (l.conn === socket.connId) l.ts = Date.now();
  } else if (msg.type === 'draft' && key) {
    const cur = locks.get(key);
    if (cur && cur.conn === socket.connId) {
      broadcast(JSON.stringify({ type: 'draft', key, user: socket.user,
        label: String(msg.label || '').slice(0, 60), value: String(msg.value ?? '').slice(0, 200) }), socket);
    }
  }
}
// Verwaiste Sperren (kein Herzschlag) regelmaessig aufraeumen
setInterval(() => {
  const now = Date.now();
  for (const [key, l] of [...locks]) if (now - l.ts > LOCK_TTL_MS) releaseLock(key);
}, 15000);

server.listen(PORT, process.env.WS_HOST || undefined, () => {
  console.log(`WebSocket-Relay laeuft auf Port ${PORT}`);
});

module.exports = { broadcast, clients };
