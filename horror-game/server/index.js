'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { attach } = require('./ws');
const { Room, MAX_PLAYERS } = require('./game');
const { C } = require('../public/shared.js');

const PORT = +process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.json': 'application/json', '.ogg': 'audio/ogg', '.ico': 'image/x-icon',
};

const rooms = new Map();
const getRoom = (code) => {
  let r = rooms.get(code);
  if (!r) { r = new Room(code); rooms.set(code, r); }
  return r;
};

const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url === '/healthz') { res.writeHead(200); res.end('ok'); return; }
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const clean = (s, n) => String(s == null ? '' : s).replace(/[^\p{L}\p{N} _\-]/gu, '').trim().slice(0, n);

attach(server, (ws) => {
  let player = null, room = null, lastMsg = 0, rate = 0;
  ws.on('message', (raw) => {
    const now = Date.now();
    if (now - lastMsg > 1000) { lastMsg = now; rate = 0; }
    if (++rate > 120) return;
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (!player) {
      if (m.t !== 'join') return;
      const code = clean(m.room, 12).toUpperCase() || 'LOBBY';
      const r = getRoom(code);
      if (r.players.size >= MAX_PLAYERS) { ws.send(JSON.stringify({ t: 'err', m: 'Phòng đã đầy (' + MAX_PLAYERS + ' người).' })); return; }
      room = r;
      player = r.addPlayer(ws, clean(m.name, 14) || 'Survivor' + ((Math.random() * 90 + 10) | 0), m.skin === 1 || m.skin === 2 ? m.skin : 0);
      ws.send(JSON.stringify({ t: 'welcome', id: player.id, room: code, hz: C.SIM_HZ, n: r.players.size }));
      ws.send(r.getMapMsg());
      ws.send(JSON.stringify({ t: 'roster', p: r.roster() }));
      r.events.push({ k: 'join', id: player.id, n: player.name, s: player.skin });
      r.say(player.name + ' đã bước vào cơn ác mộng.');
      return;
    }
    if (m.t === 'in') {
      const num = (v, lo, hi) => (typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0);
      const sk = [];
      if (Array.isArray(m.sk)) for (const x of m.sk.slice(0, 3)) {
        if (x && typeof x.k === 'string' && isFinite(+x.a)) sk.push({ k: x.k, a: +x.a, d: +x.d || 200 });
      }
      player.queue.push({ mx: num(m.mx, -1, 1), my: num(m.my, -1, 1), sprint: m.sp ? 1 : 0, f: m.f ? 1 : 0, seq: m.seq | 0, sk });
      if (typeof m.aim === 'number' && isFinite(m.aim)) player.aim = m.aim;
      if (player.queue.length > 24) player.queue.splice(0, player.queue.length - 24);
    } else if (m.t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', c: m.c }));
    } else if (m.t === 'chat') {
      const txt = clean(m.m, 80);
      if (txt) room.events.push({ k: 'chat', id: player.id, n: player.name, m: txt });
    }
  });
  ws.on('close', () => { if (player && room) room.removePlayer(player); });
});

// ---- simulation loop (fixed step, drift-corrected)
const STEP = 1000 / C.SIM_HZ;
let next = Date.now();
setInterval(() => {
  const now = Date.now();
  let guard = 0;
  while (next <= now && guard++ < 4) {
    next += STEP;
    for (const [code, room] of rooms) {
      if (!room.players.size) {
        if (Date.now() - room.lastEmpty > 60000) rooms.delete(code);
        continue;
      }
      room.step();
      // broadcast every 2nd tick (15 Hz) with all events produced in the last 2 ticks
      if (room.tick % 2 === 0) {
        const snap = room.snapshot();
        snap.ev = room.events; room.events = [];
        for (const p of room.players.values()) {
          snap.me = room.meOf(p);
          p.ws.send(JSON.stringify(snap));
        }
      }
    }
  }
  if (next < now - 500) next = now;
}, 8);

server.listen(PORT, '0.0.0.0', () => {
  console.log('Thiên Tông Honor server listening on http://localhost:' + PORT);
});
