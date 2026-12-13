'use strict';
/* Starts the server on a random port, connects two bots, and checks join / map / movement / skills / sync. */
const { spawn } = require('child_process');
const path = require('path');
const PORT = 3100 + Math.floor(Math.random() * 500);
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: Object.assign({}, process.env, { PORT, TEST_ROOMS: '1' }), stdio: ['ignore', 'pipe', 'inherit'] });
let fail = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fail++; };

function bot(name, skin) {
  const ws = new WebSocket('ws://127.0.0.1:' + PORT);
  const b = { name, ws, id: 0, map: null, snaps: 0, last: null, events: [], seq: 0 };
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', room: 'TEST', name, skin }));
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'welcome') b.id = m.id;
    else if (m.t === 'map') b.map = m;
    else if (m.t === 'roster') b.roster = m.p;
    else if (m.t === 's') { b.snaps++; b.last = m; for (const ev of m.ev) b.events.push(ev); }
  };
  b.send = (o) => ws.send(JSON.stringify(Object.assign({ t: 'in', mx: 0, my: 0, sp: 0, f: 0, aim: 0 }, o, { seq: ++b.seq })));
  return b;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const me = (b) => b.last.p.find((p) => p[0] === b.id);

(async () => {
  await sleep(600);
  const a = bot('Alice', 1), c = bot('Bob', 0);
  await sleep(700);
  ok(a.id > 0 && c.id > 0 && a.id !== c.id, 'two players joined with distinct ids');
  ok(a.map && a.map.w === 64 && a.map.props.length > 100, 'map received (' + (a.map && a.map.props.length) + ' props)');
  ok(a.snaps > 3, 'snapshots streaming (' + a.snaps + ')');
  ok(a.last.p.length === 2, 'both players visible in snapshot');
  ok(c.roster && c.roster.length === 2 && c.roster.some((r) => r.name === 'Alice' && r.skin === 1), 'roster tells late joiner about existing players + skins');
  ok(c.last.p.find((p) => p[0] === a.id)[12] === 1 && c.last.p.find((p) => p[0] === c.id)[12] === 0, 'skin is synced in snapshots');
  ok(a.last.e.length > 5, 'enemies present (' + a.last.e.length + ')');

  const x0 = me(a)[1];
  for (let i = 0; i < 30; i++) { a.send({ mx: 1, my: 0 }); await sleep(33); }
  await sleep(150);
  const x1 = me(a)[1];
  ok(x1 - x0 > 60, 'moving right changes position on server (' + x0.toFixed(0) + ' -> ' + x1.toFixed(0) + ')');
  ok(Math.abs(me(a)[1] - c.last.p.find((p) => p[0] === a.id)[1]) < 40, 'other client sees the same position');
  ok(a.last.a[a.id] > 20, 'server acks input seq (' + a.last.a[a.id] + ')');

  for (const k of ['bolt', 'slash', 'burst', 'quake', 'dash']) {
    a.send({ sk: [{ k, a: 0, d: 200 }] });
    await sleep(120);
    const act = me(a)[5];
    ok(act > 0, 'skill ' + k + ' starts (act code ' + act + ')');
    for (let i = 0; i < 40; i++) { a.send({}); await sleep(33); }
  }
  const evk = new Set(a.events.map((e) => e.k));
  ok(evk.has('bolt') && evk.has('slash') && evk.has('burst') && evk.has('quake_warn') && evk.has('dash'), 'skill events broadcast: ' + [...evk].join(','));
  ok(a.last.me.cd.length === 5, 'cooldown info delivered');

  c.ws.close();
  await sleep(300);
  ok(a.last.p.length === 1, 'player removed after disconnect');
  a.ws.close();
  srv.kill();
  console.log(fail ? fail + ' FAILED' : 'ALL PASSED');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); srv.kill(); process.exit(1); });
