'use strict';
/* Plays the whole round logic headlessly: pick up 3 keys -> gate opens + boss spawns -> run to the exit -> win. */
const { Room } = require('../server/game');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const fakeWs = { send() {} };
const room = new Room('T');
const p = room.addPlayer(fakeWs, 'Bot', 0);
const step = (n = 1) => { for (let i = 0; i < n; i++) room.step(); };
const goto = (x, y) => { p.x = x; p.y = y; p.inv = 5; p.hp = 100; };
step(3);
room.map.keys.forEach((k, i) => { goto(k.x, k.y); step(2); ok(room.keysGot[i], 'key ' + i + ' (' + k.name + ') picked up'); });
ok(room.gateOpen, 'gate opens after 3 keys');
ok(room.boss && room.boss.type === 'b', 'boss spawned');
goto(room.map.exit.x, room.map.exit.y); step(2);
ok(p.escaped, 'player escapes through the open gate');
step(2);
ok(room.status === 'won', 'round ends as won (' + room.status + ')');
const before = room.seed; step(30 * 13);
ok(room.status === 'play' && room.seed !== before, 'new round starts automatically after the end screen');
// downed + revive
const q = room.addPlayer(fakeWs, 'Mate', 1);
goto(q.x, q.y); q.inv = 0; room.hurtPlayer(q, 999);
ok(q.down, 'player goes down at 0 hp');
p.x = q.x + 10; p.y = q.y; p.input.f = 1; p.queue.length = 0;
for (let i = 0; i < 120; i++) { p.queue.push({ mx: 0, my: 0, sprint: 0, f: 1, seq: i, sk: [] }); room.step(); }
ok(!q.down && q.hp > 0, 'teammate revives a downed player holding F');
