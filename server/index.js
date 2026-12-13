'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { attach } = require('./ws');
const { Room, MAX_PLAYERS } = require('./game');
const { C } = require('../public/shared.js');
const Pg = require('./progress');
const Acc = require('./accounts');
Pg.init(); Acc.init(); Pg.onExit(Acc.save);
const online = new Map();   // id tài khoản -> player đang online (1 phiên / tài khoản)

const PORT = +process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon',
};

// Skin độc quyền: mã -> skin. Mã chỉ nằm ở server, client không biết trước.
// Đổi mã bằng biến môi trường, vd: SKIN_CODE_KIMTIEN=ABC123
// skin 2 = Kim Tiền, skin 3 = Trừ Tà Sư
const SKIN_CODES = {
  [(process.env.SKIN_CODE_KIMTIEN || 'KIMTIEN11').toUpperCase()]: 2,
  [(process.env.SKIN_CODE_TRUTA || 'TRUTA88').toUpperCase()]: 3,
};
const LOCKED_SKINS = new Set(Object.values(SKIN_CODES));
const codeSkin = (c) => SKIN_CODES[String(c == null ? '' : c).trim().toUpperCase()];
const redeemHits = new Map(); // ip -> [count, resetAt] (chống dò mã)

// Hai server, mỗi server là một thế giới chung riêng (không giới hạn người). Không còn tạo phòng.
// (TEST_ROOMS=1 chỉ dùng cho các bài kiểm thử tự động: cho phép phòng riêng không cần đăng nhập.)
const SERVERS = [{ id: 1, code: 'S1', name: 'Server 1' }, { id: 2, code: 'S2', name: 'Server 2' }];
const TEST_ROOMS = process.env.TEST_ROOMS === '1';
const rooms = new Map();
for (const sv of SERVERS) rooms.set(sv.code, new Room(sv.code, { world: true }));
const getRoom = (code) => {
  let r = rooms.get(code);
  if (!r) { r = new Room(code, { world: false }); rooms.set(code, r); }
  return r;
};
const perf = { stepMs: 0, sendMs: 0, ticks: 0 };   // moving averages for /stats

const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/') url = '/index.html';
  if (url === '/healthz') { res.writeHead(200); res.end('ok'); return; }
  if (url === '/stats') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      servers: SERVERS.map((sv) => { const w = rooms.get(sv.code); return { id: sv.id, online: w.players.size, enemies: w.enemies.length, gateOpen: w.gateOpen }; }),
      stepMs: +perf.stepMs.toFixed(2), sendMs: +perf.sendMs.toFixed(2), rssMB: Math.round(process.memoryUsage().rss / 1048576),
    }));
    return;
  }
  if (url.startsWith('/api/') && url !== '/api/redeem') {
    const ip = req.socket.remoteAddress || '?';
    const json = (o, st = 200) => { res.writeHead(st, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
    const online1 = () => SERVERS.map((sv) => ({ id: sv.id, name: sv.name, online: rooms.get(sv.code).players.size }));
    if (url === '/api/servers' && req.method === 'GET') return json({ ok: true, servers: online1() });
    if (req.method !== 'POST') return json({ ok: false, m: 'Sai phương thức.' }, 405);
    let body = '', big = false;
    req.on('data', (c) => { body += c; if (body.length > 2048) { big = true; req.destroy(); } });
    req.on('end', async () => {
      if (big) return;
      let b; try { b = JSON.parse(body || '{}'); } catch (e) { return json({ ok: false, m: 'Dữ liệu sai.' }, 400); }
      if (!b || typeof b !== 'object') return json({ ok: false, m: 'Dữ liệu sai.' }, 400);
      try {
        if (url === '/api/register') {
          const r = await Acc.register(b.user, b.pass, ip, { legacyId: b.pid, hasProfile: Pg.has });
          return json(r.ok ? { ok: true, name: r.name, token: r.token, migrated: !!r.migrated } : { ok: false, m: r.m }, r.ok ? 200 : r.st);
        }
        if (url === '/api/login') {
          const r = await Acc.login(b.user, b.pass, ip);
          return json(r.ok ? { ok: true, name: r.name, token: r.token } : { ok: false, m: r.m }, r.ok ? 200 : r.st);
        }
        if (url === '/api/me') { const a = Acc.verify(b.token); return a ? json({ ok: true, name: a.name }) : json({ ok: false, m: 'Phiên đăng nhập đã hết hạn.' }, 401); }
        if (url === '/api/logout') { Acc.logout(b.token); return json({ ok: true }); }
      } catch (e) { return json({ ok: false, m: 'Lỗi server, thử lại.' }, 500); }
      return json({ ok: false, m: 'Không có.' }, 404);
    });
    return;
  }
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
// skin khoá: dùng được nếu gửi đúng mã (mở khoá và lưu vào tài khoản) hoặc tài khoản đã từng mở
const pickSkin = (m, pf) => {
  const s = m.skin === 1 || m.skin === 2 || m.skin === 3 ? m.skin : 0;
  if (!LOCKED_SKINS.has(s)) return s;
  if (pf && pf.skins && pf.skins.includes(s)) return s;
  if (codeSkin(m.code) !== s) return 0;
  if (pf && pf.skins) { pf.skins.push(s); Pg.touch(); }
  return s;
};
const clean = (s, n) => String(s == null ? '' : s).replace(/[^\p{L}\p{N} _\-]/gu, '').trim().slice(0, n);

attach(server, (ws) => {
  let player = null, room = null, lastMsg = 0, rate = 0;
  ws.on('message', (raw) => {
    const now = Date.now();
    if (player) player.lastSeen = now;
    if (now - lastMsg > 1000) { lastMsg = now; rate = 0; }
    if (++rate > 120) return;
    let m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (!player) {
      if (m.t !== 'join') return;
      let acc = null, r, code;
      if (TEST_ROOMS && m.room) { code = clean(m.room, 12).toUpperCase() || 'LOBBY'; r = getRoom(code); if (r.players.size >= MAX_PLAYERS) { ws.send(JSON.stringify({ t: 'err', m: 'Phòng đã đầy.' })); return; } }
      else {
        acc = Acc.verify(m.tok);
        if (!acc) { ws.send(JSON.stringify({ t: 'err', m: 'Cần đăng nhập lại.', auth: 1 })); return; }
        const sv = SERVERS.find((x) => x.id === (m.srv | 0)) || SERVERS[0];
        code = sv.code; r = rooms.get(code);
      }
      room = r;
      const name = acc ? acc.name : (clean(m.name, 14) || 'Survivor' + ((Math.random() * 90 + 10) | 0));
      const { pf, token } = acc ? Pg.get(acc.id, name) : { pf: Pg.get(null, name).pf, token: null };
      if (token && online.has(token)) { const old = online.get(token); try { old.ws.send(JSON.stringify({ t: 'err', m: 'Tài khoản này vừa vào từ nơi khác.' })); old.ws.close(); } catch (e) { /* ignore */ } }
      player = r.addPlayer(ws, name, pickSkin(m, pf), pf, token);
      if (token) online.set(token, player);
      ws.send(JSON.stringify({ t: 'welcome', id: player.id, room: code, hz: C.SIM_HZ, n: r.players.size, world: r.world ? 1 : 0, skin: player.skin, uk: pf.skins || [], user: acc ? acc.name : '' }));
      ws.send(r.getMapMsg());
      if (r.world) return;   // the world sends names piggy-backed on snapshots (only for players you can see)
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
    } else if (m.t === 'skin') {
      const sk = pickSkin(m, player.prof);
      if (sk !== player.skin) { player.skin = sk; room.events.push({ k: 'skin', id: player.id, s: sk }); }
      ws.send(JSON.stringify({ t: 'skin', skin: player.skin, ok: sk === (m.skin | 0) ? 1 : 0 }));
    } else if (m.t === 'alloc' || m.t === 'equip' || m.t === 'unequip' || m.t === 'use' || m.t === 'drop' || m.t === 'quick') {
      room.command(player, m);
    } else if (m.t === 'ping') {
      ws.send(JSON.stringify({ t: 'pong', c: m.c }));
    } else if (m.t === 'chat') {
      const txt = clean(m.m, 80);
      const gap = room.world ? 1500 : 300;   // chat is global in the world, so keep it slow
      if (txt && now - (player.lastChat || 0) >= gap) { player.lastChat = now; room.events.push({ k: 'chat', id: player.id, n: player.name, m: txt }); }
    }
  });
  ws.on('close', () => { if (player && room) { room.removePlayer(player); for (const [k, v] of online) if (v === player) online.delete(k); } });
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
        if (!room.world && Date.now() - room.lastEmpty > 60000) rooms.delete(code);
        continue;
      }
      const t0 = process.hrtime.bigint();
      room.step();
      const t1 = process.hrtime.bigint();
      perf.stepMs += (Number(t1 - t0) / 1e6 - perf.stepMs) * 0.05;
      // broadcast every 2nd tick (15 Hz) with all events produced in the last 2 ticks
      if (room.tick % 2 === 0) {
        room.broadcast();
        perf.sendMs += (Number(process.hrtime.bigint() - t1) / 1e6 - perf.sendMs) * 0.1;
      }
    }
  }
  if (next < now - 500) next = now;
}, 8);

// drop ghosts: clients stream inputs at 30 Hz, so 20 s of silence means the connection is dead
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) for (const p of [...room.players.values()]) if (now - p.lastSeen > 20000) { try { p.ws.close(); } catch (e) { room.removePlayer(p); } }
}, 5000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('Thiên Tông Horror v10 server listening on http://localhost:' + PORT);
});
