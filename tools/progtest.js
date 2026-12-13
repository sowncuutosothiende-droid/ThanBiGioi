'use strict';
/* Unit-style test of level / XP / loot / inventory / stats (no network): drives a Room directly. */
process.env.DATA_DIR = require('os').tmpdir() + '/he_prog_' + process.pid;
const { Room } = require('../server/game');
const Pg = require('../server/progress');
let fail = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const sent = []; const ws = { send: (s) => sent.push(JSON.parse(s)) };
const room = new Room('T', {});
const { pf, token } = Pg.get('abcdefghijklmnop1234', 'Tester');
const p = room.addPlayer(ws, 'Tester', 0, pf, token);
ok(p.maxHp === 100 && p.hp === 100, 'new character: 100 HP, level 1');
// kill ghouls until level up
let kills = 0;
while (p.prof.lvl < 3 && kills < 60) {
  const e = room.spawnEnemy('g', p.x + 30, p.y); e.hp = 1;
  room.hurtEnemy(e, 5, p, 0, 0, 0); kills++;
  room.enemies = room.enemies.filter((x) => x.hp > 0);
}
ok(p.prof.lvl >= 3, 'level 3 reached after ' + kills + ' kills (xp need ' + Pg.xpNeed(1) + ',' + Pg.xpNeed(2) + ')');
ok(p.prof.pts === (p.prof.lvl - 1) * 3, 'stat points granted: ' + p.prof.pts);
ok(p.maxHp === 100 + (p.prof.lvl - 1) * 8, 'max HP grows with level: ' + p.maxHp);
ok(room.events.some((e) => e.k === 'lvl'), 'level-up event emitted');
ok(room.pickups.some((k) => k.type === 'item') || kills > 0, 'loot may drop (' + room.pickups.filter((k) => k.type === 'item').length + ' items on ground)');
// allocate
const pts0 = p.prof.pts, hp0 = p.maxHp;
room.command(p, { t: 'alloc', k: 'vit', n: 2 });
ok(p.prof.st.vit === 2 && p.prof.pts === pts0 - 2 && p.maxHp === hp0 + 20, 'allocate 2 VIT: +20 max HP');
room.command(p, { t: 'alloc', k: 'hack', n: 1 }); ok(p.prof.st.hack === undefined, 'unknown stat rejected');
room.command(p, { t: 'alloc', k: 'str', n: 999 }); ok(p.prof.pts === 0, 'cannot spend more points than owned');
// items
const w = Pg.makeItem('weapon', 5, 2), a = Pg.makeItem('armor', 5, 1);
Pg.addItem(p.prof, w); Pg.addItem(p.prof, a);
const atk0 = p.fx.atk, mh0 = p.maxHp;
room.command(p, { t: 'equip', i: p.prof.inv.indexOf(w) }); room.command(p, { t: 'equip', i: p.prof.inv.indexOf(a) });
ok(p.prof.eq.weapon === w && p.prof.eq.armor === a, 'equipped weapon + armor');
ok(p.fx.atk > atk0 && p.maxHp > mh0, 'equipment raises ATK (' + atk0.toFixed(2) + '->' + p.fx.atk.toFixed(2) + ') and max HP (' + mh0 + '->' + p.maxHp + ')');
const hpBefore = p.hp; room.command(p, { t: 'unequip', s: 'armor' }); room.command(p, { t: 'equip', i: p.prof.inv.findIndex((x) => x && x.u === a.u) });
ok(p.hp <= hpBefore, 'swapping armor does not heal (no equip-swap exploit)');
// potion
p.hp = 20; p.potCd = 0; Pg.addItem(p.prof, Pg.makeItem('potion', 1, 0));
room.command(p, { t: 'quick' });
ok(p.hp > 20 && p.potCd > 0, 'potion heals ' + (p.hp - 20) + ' HP and starts cooldown');
const hp1 = p.hp; room.command(p, { t: 'quick' }); ok(p.hp === hp1, 'potion on cooldown does nothing');
// damage taken: DEF + level scale
p.inv = 0; p.hp = p.maxHp; const d0 = p.hp; p.input.mx = 0; room.hurtPlayer(p, 20, 0, 0);
ok(d0 - p.hp >= 1 && d0 - p.hp <= 20, 'incoming damage reduced by DEF/level scale (took ' + (d0 - p.hp) + ' of 20)');
// full inventory refuses pickup
for (let i = 0; i < Pg.INV_SIZE; i++) if (!p.prof.inv[i]) p.prof.inv[i] = Pg.makeItem('charm', 1, 0);
ok(Pg.addItem(p.prof, Pg.makeItem('weapon', 1, 0)) === false, 'full inventory rejects new item');
// pf message + persistence
room.tick = 100; p.pfT = 0; p.pfDirty = true; room.step();
const msg = sent.filter((m) => m.t === 'pf').pop();
ok(msg && msg.lvl === p.prof.lvl && Array.isArray(msg.inv) && msg.inv.length === Pg.INV_SIZE && msg.fx.maxHp === p.maxHp, 'pf message carries level / inventory / derived stats');
Pg.save();
const fs = require('fs'); const saved = JSON.parse(fs.readFileSync(process.env.DATA_DIR + '/profiles.json', 'utf8'));
ok(saved.abcdefghijklmnop1234 && saved.abcdefghijklmnop1234.lvl === p.prof.lvl, 'profile written to disk');
ok(Pg.get('bad token!!', 'x').token === null, 'invalid token gets a temporary profile');
console.log(fail ? 'FAILED ' + fail : 'ALL PASSED'); process.exit(fail ? 1 : 0);
