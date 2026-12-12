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
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
};

// Skin độc quyền: mã -> skin. Mã chỉ nằm ở server, client không biết trước.
// Đổi mã bằng biến môi trường, vd: SKIN_CODE_KIMTIEN=ABC123
const SKIN_CODES = { [(process.env.SKIN_CODE_KIMTIEN || 'KIMTIEN11').toUpperCase()]: 2 };
const LOCKED_SKINS = new Set(Object.values(SKIN_CODES));
const codeSkin = (c) => SKIN_CODES[String(c == null ? '' : c).trim().toUpperCase()];
const redeemHits = new Map(); // ip -> [count, resetAt] (chống dò mã)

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
  if (url === '/api/redeem') {
    const ip = req.socket.remoteAddress || '?', now = Date.now();
    let h = redeemHits.get(ip); if (!h || now > h[1]) { h = [0, now + 60000]; redeemHits.set(ip, h); }
    const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
    if (++h[0] > 15) return json({ ok: false, m: 'Thử quá nhiều lần, đợi 1 phút.' }, 429);
    const c = new URL(req.url, 'http://x').searchParams.get('c');
    const s = codeSkin(c);
    return json(s ? { ok: true, skin: s } : { ok: false, m: 'Mã không đúng.' });
  }
  const file = path.normalize(path.join(PUBLIC, url));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); res.end(); return; }
  if (path.extname(file) === '.mp3') { // nhạc nền: hỗ trợ Range (Safari/iOS bắt buộc) + cache
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404); res.end('Not found'); return; }
      const base = { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' };
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (m && (m[1] || m[2])) {
        let a = m[1] ? +m[1] : Math.max(0, st.size - +m[2]), b = m[1] && m[2] ? +m[2] : st.size - 1;
        b = Math.min(b, st.size - 1);
        if (a > b || a >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); res.end(); return; }
        res.writeHead(206, { ...base, 'Content-Range': 'bytes ' + a + '-' + b + '/' + st.size, 'Content-Length': b - a + 1 });
        fs.createReadStream(file, { start: a, end: b }).pipe(res);
      } else {
        res.writeHead(200, { ...base, 'Content-Length': st.size });
        fs.createReadStream(file).pipe(res);
      }
    });
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

// skin khoá chỉ được dùng khi gửi kèm đúng mã
const pickSkin = (m) => { const s = m.skin === 1 || m.skin === 2 ? m.skin : 0; return LOCKED_SKINS.has(s) && codeSkin(m.code) !== s ? 0 : s; };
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
      player = r.addPlayer(ws, clean(m.name, 14) || 'Survivor' + ((Math.random() * 90 + 10) | 0), pickSkin(m));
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
  console.log('Thiên Tông Horror v10 server listening on http://localhost:' + PORT);
});
