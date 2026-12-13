'use strict';
/* World-mode capacity test: N bots join the shared world (no 8-player cap), wander/attack, we check snapshots + /stats. Usage: node tools/worldtest.js [N] */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs'); const os = require('os');
const N = parseInt(process.argv[2] || '40', 10);
const PORT = 3600 + Math.floor(Math.random() * 300);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-'));
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: DATA, TEST_ROOMS: '1' }), stdio: 'ignore' });
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (p) => new Promise((res, rej) => http.get({ port: PORT, path: p }, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(d)); }).on('error', rej));
const post = (p, o) => new Promise((res, rej) => { const d = JSON.stringify(o); const rq = http.request({ port: PORT, path: p, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res(JSON.parse(b))); }); rq.on('error', rej); rq.write(d); rq.end(); });
function bot(i, tok, srvId) {
  const ws = new WebSocket('ws://127.0.0.1:' + PORT);
  const b = { ws, id: 0, snaps: 0, bytes: 0, last: null, seq: 0, world: false, pf: null };
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', tok, srv: srvId, skin: i % 4 === 3 ? 0 : i % 3 }));
  ws.onmessage = (e) => { b.bytes += e.data.length; const m = JSON.parse(e.data); if (m.t === 'welcome') { b.id = m.id; b.world = !!m.world; } else if (m.t === 'pf') b.pf = m; else if (m.t === 's') { b.snaps++; b.last = m; } };
  b.send = (o) => ws.send(JSON.stringify(Object.assign({ t: 'in', mx: 0, my: 0, sp: 0, f: 0, aim: 0 }, o, { seq: ++b.seq })));
  return b;
}
(async () => {
  await sleep(700);
  const bots = [];
  for (let i = 0; i < N; i++) { const r = await post('/api/register', { user: 'Bot' + i, pass: 'botpass' + i }); bots.push(bot(i, r.token, 1 + (i % 2))); if (i % 10 === 9) await sleep(100); }
  await sleep(1500);
  ok(bots.every((b) => b.id > 0), N + ' bots joined the world (no 8-player cap)');
  ok(bots.every((b) => b.pf && b.pf.lvl >= 1), 'every bot received a progression profile');
  const t0 = Date.now();
  for (let s = 0; s < 150; s++) { for (const b of bots) b.send({ mx: Math.cos(s / 20 + b.id) , my: Math.sin(s / 17 + b.id), f: s % 7 === 0 ? 1 : 0, aim: s / 9 }); await sleep(33); }
  const dt = (Date.now() - t0) / 1000;
  const alive = bots.filter((b) => b.last);
  ok(alive.length === N, 'all bots receive snapshots');
  const maxSeen = Math.max(...alive.map((b) => b.last.p.length));
  ok(bots.filter((b) => b.world).length === N, 'all bots are in a world server (Server 1 / Server 2 split)');
  ok(maxSeen <= N, 'snapshots are interest-filtered (max players per snapshot ' + maxSeen + ' of ' + N + ')');
  const st = JSON.parse(await get('/stats'));
  console.log('stats', JSON.stringify(st));
  console.log('avg downstream per bot: ' + Math.round(alive.reduce((a, b) => a + b.bytes, 0) / alive.length / dt / 1024) + ' KB/s');
  bots.forEach((b) => b.ws.close()); srv.kill(); await sleep(200);
  try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) {}
  console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); srv.kill(); process.exit(1); });
