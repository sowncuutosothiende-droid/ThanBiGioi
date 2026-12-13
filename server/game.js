'use strict';
const Shared = require('../public/shared.js');
const { buildMap } = require('./mapgen');
const Pg = require('./progress');
const { C, moveSlide, speedMultAt, flagAt, blockedCircle } = Shared;

const DT = 1 / C.SIM_HZ;
const MAX_PLAYERS = 8;           // private rooms only; the shared world has no limit
const VIEW_X = 900, VIEW_Y = 620;   // world mode: what a client is sent (half-extents around the player, px)
const VIEW_MAX_P = 47, VIEW_MAX_E = 90, VIEW_MAX_PR = 70, VIEW_MAX_EV = 60;
const SAFE_R = 260;              // world mode: no damage within this radius of the spawn (anti spawn-camp)
const GATE_OPEN_TIME = 240, GATE_AFTER_BOSS = 45;
const XP = { g: 12, s: 22, b: 260, t: 380, key: 40, escape: 150 };   // kinh nghiệm
const DROP = { g: 0.2, s: 0.3 };                                       // tỉ lệ rơi đồ (boss luôn rơi)
const SHARE_R = 700;                                                   // đồng đội trong tầm này được chia 50% XP

const SKILLS = {
  bolt:  { cd: 0.45, dur: 0.42, fire: 0.20 },
  slash: { cd: 0.85, dur: 0.44, fire: 0.16 },
  burst: { cd: 7.0,  dur: 0.62, fire: 0.26 },
  quake: { cd: 9.0,  dur: 0.90, fire: 0.10 },
  dash:  { cd: 2.4,  dur: C.DASH_TIME, fire: 0 },
};
const REVIVE_R = 84; // tầm giữ F để cứu (px)
const ACT_CODE = { bolt: 1, slash: 2, burst: 3, quake: 4, dash: 5 };

const ETYPE = {
  g: { hp: 90,  speed: 64,  dmg: 12, reach: 30, aggro: 430, cd: 0.9,  r: 14 },
  s: { hp: 55,  speed: 104, dmg: 9,  reach: 28, aggro: 760, cd: 0.7,  r: 13 },
  b: { hp: 1100, speed: 76, dmg: 32, reach: 52, aggro: 4000, cd: 1.2, r: 26 },
  // Tiêu Dao Tử — boss săn mồi lang thang (xuất hiện khi nhặt chìa khoá đầu tiên hoặc sau 120s)
  t: { hp: 1500, speed: 86, dmg: 24, reach: 46, aggro: 640, cd: 1.0, r: 22 },
};
const BOSSY = { b: 1, t: 1 };
// skill của Tiêu Dao Tử
const TDT = {
  roar:   { cd: 11, wind: 0.65, r: 300, slow: 3.5, slowMul: 0.5, dmg: 8 },   // Tiếng Gầm: làm chậm người chơi
  pounce: { cd: 6,  wind: 0.45, speed: 760, max: 0.55, min: 150, range: 560, r: 74, dmg: 30 }, // Vồ Mồi
  sniff:  { cd: 10, wind: 0.8, range: 1500, hunt: 8 },                       // Đánh Hơi
  frenzy: { cd: 24, dur: 8, spd: 1.6, dmg: 1.5, atk: 0.6, hpAt: 0.65 },      // Cuồng Sát
};
const TDT_SPAWN_T = 120, TDT_RESPAWN_WORLD = 150, TDT_FIRST_WORLD = 75;

const rnd = (a, b) => a + Math.random() * (b - a);
const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };
const r1 = (v) => Math.round(v * 10) / 10;
// hướng nhìn 4 phía cho sprite: 0 trước (xuống), 1 phải, 2 sau (lên), 3 trái
const dirOf = (a) => { const c = Math.cos(a), s = Math.sin(a); return Math.abs(c) > Math.abs(s) * 0.9 ? (c >= 0 ? 1 : 3) : (s >= 0 ? 0 : 2); };

class Room {
  constructor(code, opts = {}) {
    this.code = code;
    this.world = !!opts.world;       // persistent shared world: unlimited players, no rounds
    this.seed = (Math.random() * 1e9) | 0;
    this.players = new Map();
    this.nextId = 1;
    this.lastEmpty = Date.now();
    this.avgLvl = 1; this.lvScale = 1;   // theo cấp trung bình người chơi trong phòng
    this.resetWorld();
  }

  resetWorld() {
    const built = buildMap(this.seed);
    this.map = built.map;
    this.free = built.freeTiles;
    this.mapMsg = null;
    this.enemies = [];
    this.projs = [];
    this.pickups = [];
    this.timers = [];
    this.events = [];
    this.flow = new Map();
    this.tick = 0;
    this.time = 0;
    this.keysGot = this.map.keys.map(() => false);
    this.gateOpen = false;
    this.boss = null;
    this.tdt = null; this.tdtDone = false; this.tdtT = TDT_FIRST_WORLD;
    this.status = 'play';
    this.resetAt = 0;
    this.gateT = 0;
    this.top = [];
    this.spawnT = 2;
    this.idc = 1;
    this.msgs = [];
    // initial population, far from the spawn
    let tries = 0;
    while (this.enemies.length < 16 && tries++ < 400) {
      const t = this.free[(Math.random() * this.free.length) | 0];
      const x = (t[0] + 0.5) * C.TILE, y = (t[1] + 0.5) * C.TILE;
      if (dist2(x, y, this.map.spawn.x, this.map.spawn.y) < 900 * 900) continue;
      this.spawnEnemy(Math.random() < 0.82 ? 'g' : 's', x, y);
    }
    if (process.env.HE_DEBUG) { // dev only: put one of each monster next to the spawn
      const sp = this.map.spawn;
      this.spawnEnemy('g', sp.x + 170, sp.y - 20); this.spawnEnemy('s', sp.x + 260, sp.y + 70);
      this.boss = this.spawnEnemy('b', sp.x + 360, sp.y - 80);
      this.spawnTDT(sp.x - 380, sp.y + 60);
    }
    for (const p of this.players.values()) this.respawnPlayer(p, true);
  }

  getMapMsg() {
    if (!this.mapMsg) {
      const m = this.map;
      this.mapMsg = JSON.stringify({
        t: 'map', w: m.w, h: m.h, ground: m.ground, flags: m.flags, props: m.props, colliders: m.colliders,
        keys: m.keys, exit: m.exit, spawn: m.spawn, zones: m.zones,
      });
    }
    return this.mapMsg;
  }

  // ------------------------------------------------------------ players
  addPlayer(ws, name, skin, prof, token) {
    const id = this.nextId++;
    prof = prof || Pg.newProfile(name);
    const fx = Pg.calc(prof);
    const p = {
      prof, token: token || null, fx, pfDirty: true, pfT: 0, potCd: 0, fullT: 0,
      id, ws, name, x: 0, y: 0, hp: fx.maxHp, maxHp: fx.maxHp, stamina: 100, stamT: 0,
      face: 1, aim: 0, input: { mx: 0, my: 0, sprint: 0, f: 0, seq: 0 }, queue: [], starve: 0, act: null,
      cd: { bolt: 0, slash: 0, burst: 0, quake: 0, dash: 0 },
      slowT: 0, down: false, downT: 0, dead: false, escaped: false, rev: 0, inv: 0, kills: 0, mv: 0,
      dashX: 0, dashY: 0, dashT: 0, dashHit: null, color: (id - 1) % 8, lastMsg: 0, skin: skin === 1 || skin === 2 || skin === 3 ? skin : 0,
      escapes: 0, known: new Set(), lastSeen: Date.now(),
    };
    this.players.set(id, p);
    this.respawnPlayer(p, true);
    p.inv = 8;   // vài giây bất tử lúc vào game (đang chọn nhân vật)
    this.lastEmpty = Infinity;
    return p;
  }

  respawnPlayer(p, full) {
    const s = this.map.spawn;
    const a = (p.id * 2.399) % (Math.PI * 2);
    p.x = s.x + Math.cos(a) * 34;
    p.y = s.y + Math.sin(a) * 26;
    if (this.world) { // crowds: spread new arrivals around the spawn point
      for (let i = 0; i < 10; i++) {
        const ra = Math.random() * Math.PI * 2, rr = 14 + Math.random() * 90;
        const x = s.x + Math.cos(ra) * rr, y = s.y + Math.sin(ra) * rr * 0.7;
        if (!blockedCircle(this.map, x, y, C.PLAYER_R)) { p.x = x; p.y = y; break; }
      }
    }
    p.hp = p.maxHp = p.fx.maxHp;
    p.stamina = 100;
    p.down = p.dead = p.escaped = false;
    p.act = null; p.rev = 0; p.inv = 2.0; p.dashT = 0; p.slowT = 0;
    for (const k in p.cd) p.cd[k] = 0;
    if (full) p.kills = 0;
  }

  removePlayer(p) {
    this.players.delete(p.id);
    this.flow.delete(p.id);
    Pg.touch();
    if (this.players.size === 0) this.lastEmpty = Date.now();
    if (!this.world) this.events.push({ k: 'leave', id: p.id, n: p.name });
  }

  startSkill(p, k, ang, dist) {
    const def = SKILLS[k];
    if (!def || p.down || p.dead || p.escaped || p.act || p.cd[k] > 0) return;
    if (!isFinite(ang)) return;
    p.aim = ang;
    p.cd[k] = def.cd;
    p.act = { k, t: 0, dur: def.dur, fire: def.fire, fired: false, ang, dist: Math.max(70, Math.min(300, +dist || 200)) };
    if (Math.cos(ang) !== 0) p.face = Math.cos(ang) >= 0 ? 1 : -1;
    if (k === 'dash') {
      p.dashX = Math.cos(ang); p.dashY = Math.sin(ang); p.dashT = C.DASH_TIME; p.inv = Math.max(p.inv, C.DASH_TIME + 0.08);
      p.dashHit = new Set();
      this.events.push({ k: 'dash', x: r1(p.x), y: r1(p.y), a: r1(ang), id: p.id, s: p.skin });
    }
  }

  fireSkill(p) {
    const a = p.act; a.fired = true;
    const ang = a.ang, dx = Math.cos(ang), dy = Math.sin(ang);
    if (a.k === 'bolt') {
      this.projs.push({ id: this.idc++, x: p.x + dx * 20, y: p.y + dy * 20, vx: dx * 580, vy: dy * 580, dmg: 28, r: 11, life: 0.95, own: p.id, kind: 'bolt', skin: p.skin });
      this.events.push({ k: 'bolt', x: r1(p.x), y: r1(p.y), a: r1(ang), s: p.skin });
    } else if (a.k === 'slash') {
      this.events.push({ k: 'slash', x: r1(p.x), y: r1(p.y), a: r1(ang), id: p.id, s: p.skin });
      for (const e of this.enemies) {
        const d = Math.sqrt(dist2(e.x, e.y, p.x, p.y));
        if (d > 105 + e.r) continue;
        const ea = Math.atan2(e.y - p.y, e.x - p.x);
        if (d > 30 && angDiff(ea, ang) > 1.3) continue;
        this.hurtEnemy(e, 55, p, Math.cos(ea) * 190, Math.sin(ea) * 190, 0.25);
      }
      // slashes also swat incoming shadow orbs
      this.projs = this.projs.filter((pr) => !(pr.kind === 'orb' && dist2(pr.x, pr.y, p.x + dx * 50, p.y + dy * 50) < 80 * 80));
    } else if (a.k === 'burst') {
      this.events.push({ k: 'burst', x: r1(p.x), y: r1(p.y), id: p.id, s: p.skin });
      for (const e of this.enemies) {
        const d = Math.sqrt(dist2(e.x, e.y, p.x, p.y));
        if (d > 140 + e.r) continue;
        const ea = Math.atan2(e.y - p.y, e.x - p.x);
        this.hurtEnemy(e, 42, p, Math.cos(ea) * 330, Math.sin(ea) * 330, 0.9);
      }
      this.projs = this.projs.filter((pr) => !(pr.kind === 'orb' && dist2(pr.x, pr.y, p.x, p.y) < 150 * 150));
    } else if (a.k === 'quake') {
      let tx = p.x + dx * a.dist, ty = p.y + dy * a.dist;
      // stop at walls
      for (let s = 0; s <= 1; s += 0.05) {
        const px = p.x + dx * a.dist * s, py = p.y + dy * a.dist * s;
        if (flagAt(this.map, px, py) === 1) { tx = p.x + dx * a.dist * Math.max(0, s - 0.1); ty = p.y + dy * a.dist * Math.max(0, s - 0.1); break; }
      }
      this.events.push({ k: 'quake_warn', x: r1(tx), y: r1(ty), s: p.skin });
      this.timers.push({ at: this.time + 0.62, fn: () => {
        this.events.push({ k: 'quake', x: r1(tx), y: r1(ty), s: p.skin });
        for (const e of this.enemies) {
          const d = Math.sqrt(dist2(e.x, e.y, tx, ty));
          if (d > 105 + e.r) continue;
          const ea = Math.atan2(e.y - ty, e.x - tx);
          this.hurtEnemy(e, 80, p, Math.cos(ea) * 120, Math.sin(ea) * 120, 1.4);
        }
      } });
    }
  }

  hurtEnemy(e, dmg, src, kx, ky, stun) {
    if (e.hp <= 0) return;
    let crit = 0;
    if (src && src.fx) { dmg *= src.fx.atk; if (Math.random() < src.fx.crit) { dmg *= 1.75; crit = 1; } dmg = Math.max(1, Math.round(dmg)); }
    e.hp -= dmg;
    if (!BOSSY[e.type]) { e.kx = (e.kx || 0) + kx; e.ky = (e.ky || 0) + ky; e.stun = Math.max(e.stun || 0, stun || 0); }
    else { e.kx = (e.kx || 0) + kx * 0.1; e.ky = (e.ky || 0) + ky * 0.1; e.stun = Math.max(e.stun || 0, (stun || 0) * 0.25); }
    this.events.push({ k: 'hit', x: r1(e.x), y: r1(e.y), d: dmg | 0, s: src && src.skin ? src.skin : 0, c: crit });
    if (e.hp <= 0) {
      this.events.push({ k: 'die', x: r1(e.x), y: r1(e.y), t: e.type });
      if (src && src.kills !== undefined) src.kills++;
      this.onKill(e, src);
      if (e.type === 'b') {
        this.boss = null;
        if (this.world) { this.gateT = Math.min(this.gateT, GATE_AFTER_BOSS); this.say('Vua Hồn Ma đã gục ngã! ' + (src && src.name ? src.name + ' tung đòn kết liễu. ' : '') + 'Cổng hầm mộ còn mở ' + GATE_AFTER_BOSS + ' giây — chạy đi!'); }
        else this.say('Vua Hồn Ma đã gục ngã. Chạy đi!');
      }
      else if (e.type === 't') {
        this.tdt = null; this.tdtT = TDT_RESPAWN_WORLD;
        this.say('Tiêu Dao Tử đã bị hạ!' + (src && src.name ? ' ' + src.name + ' tung đòn kết liễu.' : '') + ' Hắn rơi lại linh dược.');
        for (let i = 0; i < 4; i++) this.pickups.push({ id: this.idc++, x: e.x + rnd(-40, 40), y: e.y + rnd(-30, 30), type: 'hp', life: 60 });
      }
      else if (Math.random() < 0.28) { this.pickups.push({ id: this.idc++, x: e.x, y: e.y, type: 'hp', life: 45 }); if (this.pickups.length > 80) this.pickups.shift(); }
      if (this.pickups.length > 120) this.pickups.splice(0, this.pickups.length - 120);
    }
  }

  hurtPlayer(p, dmg, kx = 0, ky = 0) {
    if (p.down || p.dead || p.escaped || p.inv > 0) return;
    if (this.world && dist2(p.x, p.y, this.map.spawn.x, this.map.spawn.y) < SAFE_R * SAFE_R) return;
    dmg = Math.max(1, Math.round(dmg * this.lvScale * (1 - p.fx.def)));
    p.hp -= dmg;
    p.inv = 0.25;
    p.kbx = kx; p.kby = ky;
    this.events.push({ k: 'phit', id: p.id, x: r1(p.x), y: r1(p.y), d: dmg | 0 });
    if (p.hp <= 0) {
      p.hp = 0; p.down = true; p.downT = this.world ? 20 : 35; p.act = null; p.rev = 0; p.prof.deaths++; p.pfDirty = true;
      this.events.push({ k: 'down', id: p.id, n: p.name, x: r1(p.x), y: r1(p.y) });
      if (this.world) this.events.push({ k: 'msg', m: p.name + ' gục xuống! Giữ F cạnh họ để cứu.', x: r1(p.x), y: r1(p.y) });
      else this.say(p.name + ' gục xuống! Giữ F cạnh họ để cứu.');
    }
  }

  say(text) { this.events.push({ k: 'msg', m: text }); }

  // ------------------------------------------------------------ level / kho đồ
  recalc(p, gain) {
    const old = p.maxHp;
    p.fx = Pg.calc(p.prof); p.maxHp = p.fx.maxHp;
    if (gain && p.maxHp > old && !p.down) p.hp += p.maxHp - old;
    p.hp = Math.min(p.hp, p.maxHp);
  }
  award(p, xp) {
    if (!p || !p.prof || xp <= 0) return;
    const ups = Pg.gainXp(p.prof, xp);
    p.pfDirty = true; Pg.touch();
    this.events.push({ k: 'xp', id: p.id, d: Math.round(xp), x: r1(p.x), y: r1(p.y) });
    if (ups) {
      this.recalc(p, true);
      if (!p.down && !p.dead) p.hp = p.maxHp;
      this.events.push({ k: 'lvl', id: p.id, l: p.prof.lvl, x: r1(p.x), y: r1(p.y), n: p.name });
    }
  }
  onKill(e, src) {
    const xp = XP[e.type] || 10;
    const lvl = src && src.prof ? src.prof.lvl : 1;
    if (src && src.prof) { src.prof.kills++; if (BOSSY[e.type]) src.prof.bossKills++; }
    for (const o of this.players.values()) {
      if (o.down || o.dead) continue;
      if (o === src) this.award(o, xp);
      else if (dist2(o.x, o.y, e.x, e.y) < SHARE_R * SHARE_R) this.award(o, xp * 0.5);
    }
    // vật phẩm rơi
    const drops = [];
    if (e.type === 'b') drops.push(Pg.rollLoot(lvl, 2), Pg.rollLoot(lvl, 2));
    else if (e.type === 't') drops.push(Pg.rollLoot(lvl, 2), Pg.rollLoot(lvl, 2), Pg.rollLoot(lvl, 1));
    else if (Math.random() < (DROP[e.type] || 0.2)) drops.push(Pg.rollLoot(lvl, 0));
    for (const it of drops) this.pickups.push({ id: this.idc++, x: e.x + rnd(-34, 34), y: e.y + rnd(-26, 26), type: 'item', it, life: 90 });
  }
  /** lệnh kho đồ từ client (đã qua lọc cơ bản ở index.js) */
  command(p, m) {
    const pf = p.prof; let ch = false;
    const idx = Number.isInteger(m.i) && m.i >= 0 && m.i < Pg.INV_SIZE ? m.i : -1;
    const alive = !p.down && !p.dead;
    switch (m.t) {
      case 'alloc': ch = Pg.alloc(pf, m.k, +m.n || 1); if (ch) this.recalc(p, true); break;
      case 'equip': if (idx >= 0) { ch = Pg.equip(pf, idx); if (ch) this.recalc(p, false); } break;
      case 'unequip': if (typeof m.s === 'string' && Object.prototype.hasOwnProperty.call(pf.eq, m.s)) { ch = Pg.unequip(pf, m.s); if (ch) this.recalc(p, false); } break;
      case 'drop': if (idx >= 0) ch = Pg.drop(pf, idx); break;
      case 'use': case 'quick': {
        if (!alive || p.potCd > 0 || p.hp >= p.maxHp) break;
        const i = m.t === 'quick' ? Pg.bestPotionIdx(pf, p.maxHp - p.hp) : idx;
        if (i < 0) break;
        const r = Pg.usePotion(pf, i, p.maxHp);
        if (r) { p.hp = Math.min(p.maxHp, p.hp + r.heal); p.potCd = Pg.POTION_CD; ch = true; this.events.push({ k: 'heal', id: p.id, x: r1(p.x), y: r1(p.y), v: r.heal }); }
        break;
      }
    }
    if (ch) { p.pfDirty = true; Pg.touch(); }
  }
  sendPf(p) {
    const f = p.prof, fx = p.fx;
    p.ws.send(JSON.stringify({ t: 'pf', lvl: f.lvl, xp: f.xp, xn: Pg.xpNeed(f.lvl), pts: f.pts, st: f.st, inv: f.inv, eq: f.eq,
      fx: { maxHp: fx.maxHp, atk: +fx.atk.toFixed(3), def: +fx.def.toFixed(3), spd: +fx.spd.toFixed(3), crit: +fx.crit.toFixed(3) },
      kills: f.kills, deaths: f.deaths, escapes: f.escapes, bossKills: f.bossKills, secs: Math.round(f.secs), maxLvl: Pg.MAX_LVL }));
    p.pfDirty = false; p.pfT = 0.35;
  }
  pRow(p) {
    const st = p.dead ? 2 : p.escaped ? 3 : p.down ? 1 : 0;
    return [p.id, r1(p.x), r1(p.y), Math.round(p.hp / p.maxHp * 100), p.face, p.act ? ACT_CODE[p.act.k] : 0, p.act ? Math.min(100, Math.round((p.act.t / p.act.dur) * 100)) : 0, st, p.mv, Math.round(p.aim * 100) / 100, p.inv > 0 && p.inv <= 3 ? 1 : 0, p.kills, p.skin, p.down ? Math.round(p.rev * 100) : 0, p.prof.lvl];
  }

  // ------------------------------------------------------------ enemies
  spawnEnemy(type, x, y) {
    const d = ETYPE[type];
    const n = this.world ? Math.min(this.players.size, 40) : this.players.size;   // the world caps the scaling
    const scale = this.world ? 1.3 : 1 + Math.max(0, n - 1) * 0.12;
    const hp = Math.round(d.hp * (BOSSY[type] ? (1 + Math.max(0, n - 1) * 0.5) : scale) * (1 + 0.035 * (this.avgLvl - 1)));
    const e = {
      id: this.idc++, type, x, y, hp, maxHp: hp, r: d.r, face: Math.random() < 0.5 ? 1 : -1,
      kx: 0, ky: 0, stun: 0, atk: 0, atkCd: rnd(0, 0.6), anim: 0, wx: x, wy: y, wt: 0, orbCd: 2, spd: d.speed * rnd(0.92, 1.1),
      tid: 0, tpick: 0, roam: rnd(0, 6.28), dir: 0,
    };
    if (type === 't') Object.assign(e, { cast: null, fz: 0, huntT: 0, sk: { roar: 5, pounce: 3, sniff: 1.5, frenzy: 0 }, dmgMul: 1 });
    this.enemies.push(e);
    return e;
  }

  flowFor(p) {
    const tx = Math.floor(p.x / C.TILE), ty = Math.floor(p.y / C.TILE);
    let f = this.flow.get(p.id);
    if (f && f.tx === tx && f.ty === ty && this.time - f.t < 1.0) return f;
    const { w, h } = this.map;
    if (!f) f = { dist: new Int16Array(w * h) };
    f.dist.fill(-1);
    f.tx = tx; f.ty = ty; f.t = this.time;
    const q = new Int32Array(w * h);
    let qh = 0, qt = 0;
    const start = ty * w + tx;
    f.dist[start] = 0; q[qt++] = start;
    const fl = this.map.flags;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    while (qh < qt) {
      const cur = q[qh++];
      const cx = cur % w, cy = (cur / w) | 0;
      const cd = f.dist[cur];
      for (let i = 0; i < 8; i++) {
        const nx = cx + dirs[i][0], ny = cy + dirs[i][1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const ni = ny * w + nx;
        if (f.dist[ni] !== -1 || fl[ni] === 1) continue;
        if (i >= 4 && (fl[cy * w + nx] === 1 || fl[ny * w + cx] === 1)) continue;
        f.dist[ni] = cd + 1; q[qt++] = ni;
      }
    }
    this.flow.set(p.id, f);
    return f;
  }

  los(ax, ay, bx, by) {
    const d = Math.sqrt(dist2(ax, ay, bx, by));
    const n = Math.ceil(d / 14);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      if (flagAt(this.map, ax + (bx - ax) * t, ay + (by - ay) * t) === 1) return false;
    }
    return true;
  }

  updateEnemy(e) {
    const def = ETYPE[e.type];
    e.atkCd -= DT;
    // knockback
    if (e.kx || e.ky) {
      moveSlide(this.map, e, e.kx * DT, e.ky * DT, e.r);
      e.kx *= 0.86; e.ky *= 0.86;
      if (Math.abs(e.kx) < 4) e.kx = 0;
      if (Math.abs(e.ky) < 4) e.ky = 0;
    }
    if (e.type === 't' && this.tdtAI(e)) return;
    if (e.stun > 0) { e.stun -= DT; e.anim = 0; return; }

    // choose target
    e.tpick -= DT;
    if (e.huntT > 0) { e.huntT -= DT; const hp = this.players.get(e.tid); if (!hp || hp.down || hp.dead || hp.escaped) e.huntT = 0; }
    if (e.tpick <= 0 && !(e.huntT > 0)) {
      e.tpick = 0.3 + Math.random() * 0.2;
      let best = null, bd = Infinity, nearest = Infinity;
      const sp = this.map.spawn;
      for (const p of this.players.values()) {
        if (p.down || p.dead || p.escaped) continue;
        const d = dist2(e.x, e.y, p.x, p.y);
        if (d < nearest) nearest = d;
        if (this.world && dist2(p.x, p.y, sp.x, sp.y) < SAFE_R * SAFE_R) continue;
        const loud = p.sprinting ? 1.45 : 1;
        if (d < bd && d < (def.aggro * loud) * (def.aggro * loud)) { bd = d; best = p; }
      }
      e.tid = best ? best.id : 0;
      // world: monsters nobody is near fade away, so the population follows the players
      if (this.world && !BOSSY[e.type]) {
        e.lonely = nearest > 1900 * 1900 ? (e.lonely || 0) + 0.4 : 0;
        if (e.lonely > 20) { e.hp = 0; return; }
      }
    }
    const target = e.tid ? this.players.get(e.tid) : null;
    let tx = null, ty = null, speed = e.spd * (e.fz > 0 ? TDT.frenzy.spd : 1);

    if (target && !target.down && !target.dead && !target.escaped) {
      const d = Math.sqrt(dist2(e.x, e.y, target.x, target.y));
      if (d < 280 && this.los(e.x, e.y, target.x, target.y)) { tx = target.x; ty = target.y; }
      else {
        const f = this.flowFor(target);
        const w = this.map.w;
        const cx = Math.floor(e.x / C.TILE), cy = Math.floor(e.y / C.TILE);
        let bestD = f.dist[cy * w + cx] < 0 ? 99999 : f.dist[cy * w + cx], bx = -1, by = -1;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          if (!ox && !oy) continue;
          const nx = cx + ox, ny = cy + oy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= this.map.h) continue;
          const dd = f.dist[ny * w + nx];
          if (dd >= 0 && dd < bestD) { bestD = dd; bx = nx; by = ny; }
        }
        if (bx >= 0) { tx = (bx + 0.5) * C.TILE; ty = (by + 0.5) * C.TILE; }
        else { tx = target.x; ty = target.y; }
      }
      // attack
      if (d < def.reach + target.x * 0 + 4 && e.atkCd <= 0 && e.atk <= 0) { e.atk = 0.32; e.atkCd = def.cd * (e.fz > 0 ? TDT.frenzy.atk : 1); e.face = target.x >= e.x ? 1 : -1; e.dir = dirOf(Math.atan2(target.y - e.y, target.x - e.x)); }
      if (e.type === 'b') {
        e.orbCd -= DT;
        if (e.orbCd <= 0 && d < 620 && d > 120 && this.los(e.x, e.y, target.x, target.y)) {
          e.orbCd = 2.4;
          const base = Math.atan2(target.y - e.y, target.x - e.x);
          for (const off of [-0.28, 0, 0.28]) {
            this.projs.push({ id: this.idc++, x: e.x, y: e.y, vx: Math.cos(base + off) * 250, vy: Math.sin(base + off) * 250, dmg: 16, r: 12, life: 3, own: 0, kind: 'orb' });
          }
          this.events.push({ k: 'orb', x: r1(e.x), y: r1(e.y) });
        }
      }
    } else {
      // wander
      e.wt -= DT;
      if (e.wt <= 0) { e.wt = rnd(1.5, 4); e.roam = Math.random() * 6.28; e.idle = Math.random() < 0.4; }
      if (!e.idle) { tx = e.x + Math.cos(e.roam) * 80; ty = e.y + Math.sin(e.roam) * 80; speed *= 0.35; }
    }

    if (e.atk > 0) {
      e.atk -= DT;
      e.anim = 2;
      if (e.atk <= 0 && target && !target.down) {
        if (dist2(e.x, e.y, target.x, target.y) < (def.reach + 14) * (def.reach + 14)) {
          const a = Math.atan2(target.y - e.y, target.x - e.x);
          this.hurtPlayer(target, Math.round(def.dmg * (e.dmgMul || 1)), Math.cos(a) * 140, Math.sin(a) * 140);
        }
      }
      return;
    }
    if (tx !== null) {
      const a = Math.atan2(ty - e.y, tx - e.x);
      const sm = speedMultAt(this.map, e.x, e.y);
      const hit = moveSlide(this.map, e, Math.cos(a) * speed * sm * DT, Math.sin(a) * speed * sm * DT, e.r);
      if (Math.abs(Math.cos(a)) > 0.2) e.face = Math.cos(a) >= 0 ? 1 : -1;
      e.dir = dirOf(a);
      e.anim = speed > 70 ? 1 : 1;
      if (hit && !target) e.roam += 1.7;
    } else e.anim = 0;
  }

  // ------------------------------------------------------------ main step
  step() {
    this.tick++;
    this.time += DT;

    if (this.status !== 'play') {
      if (this.time >= this.resetAt) { this.seed = (Math.random() * 1e9) | 0; this.resetWorld(); this.events.push({ k: 'reset' }); }
    }

    // timers
    for (let i = this.timers.length - 1; i >= 0; i--) if (this.time >= this.timers[i].at) { const t = this.timers.splice(i, 1)[0]; t.fn(); }

    // consume one queued input per player per tick (client sends exactly one per fixed step)
    for (const p of this.players.values()) {
      const q = p.queue;
      while (q.length > 4) { const dropped = q.shift(); if (dropped.sk && dropped.sk.length) q[0].sk = (q[0].sk || []).concat(dropped.sk); }
      if (q.length) {
        const n = q.shift();
        p.input = n; p.starve = 0;
        if (n.sk) for (const sk of n.sk) this.startSkill(p, sk.k, sk.a, sk.d);
      } else if (++p.starve > 3) { p.input.mx = 0; p.input.my = 0; p.input.sprint = 0; p.input.f = 0; }
    }

    // cấp trung bình (mỗi giây) → quái mạnh lên theo trình người chơi; đồng bộ hồ sơ cho client khi đổi
    if (this.tick % 30 === 0 && this.players.size) {
      let sum = 0, n = 0; for (const p of this.players.values()) { sum += p.prof.lvl; n++; }
      this.avgLvl = Math.min(40, sum / n); this.lvScale = 1 + 0.02 * (this.avgLvl - 1);
    }
    for (const p of this.players.values()) {
      p.pfT -= DT; p.potCd -= DT; p.fullT -= DT; p.prof.secs += DT;
      if (p.pfDirty && p.pfT <= 0) this.sendPf(p);
    }

    // players
    const alive = [];
    for (const p of this.players.values()) {
      if (p.dead || p.escaped) continue;
      p.inv = Math.max(0, p.inv - DT);
      for (const k in p.cd) p.cd[k] = Math.max(0, p.cd[k] - DT);
      if (p.down) {
        p.downT -= DT;
        // revive?
        let reviver = null;
        for (const o of this.players.values()) {
          if (o === p || o.down || o.dead || o.escaped || !o.input.f) continue;
          if (dist2(o.x, o.y, p.x, p.y) < REVIVE_R * REVIVE_R) { reviver = o; break; }
        }
        if (reviver) { p.rev += DT / 3; if (p.rev >= 1) { p.down = false; p.hp = 45; p.rev = 0; p.inv = 2; this.events.push({ k: 'revive', id: p.id, n: p.name, x: r1(p.x), y: r1(p.y) }); if (!this.world) this.say(p.name + ' đã được cứu sống.'); } }
        else p.rev = Math.max(0, p.rev - DT * 0.5);
        if (p.downT <= 0) {
          if (this.world) { this.respawnPlayer(p, false); this.events.push({ k: 'respawn', id: p.id, x: r1(p.x), y: r1(p.y) }); }
          else { p.dead = true; p.down = false; this.events.push({ k: 'dead', id: p.id, n: p.name }); this.say(p.name + ' đã chết.'); }
        }
        p.mv = 0;
        continue;
      }
      alive.push(p);
      const inp = p.input;
      let mx = inp.mx, my = inp.my;
      const ml = Math.hypot(mx, my);
      if (ml > 1) { mx /= ml; my /= ml; }
      const moving = ml > 0.05;
      p.sprinting = false;
      let speed = C.WALK;
      if (moving && inp.sprint && p.stamina > 4 && !p.act) { speed = C.SPRINT; p.sprinting = true; p.stamina -= 32 * DT; p.stamT = 0.8; }
      else { p.stamT -= DT; if (p.stamT <= 0) p.stamina = Math.min(100, p.stamina + 20 * DT); }
      if (p.stamina < 0) p.stamina = 0;
      if (moving && Math.abs(mx) > 0.2 && !p.act) p.face = mx >= 0 ? 1 : -1;
      if (p.act && p.act.k !== 'dash') speed *= 0.35;
      speed *= speedMultAt(this.map, p.x, p.y) * p.fx.spd;
      if (p.slowT > 0) { p.slowT -= DT; speed *= TDT.roar.slowMul; }
      let vx = mx * speed, vy = my * speed;
      if (p.kbx || p.kby) { vx += p.kbx; vy += p.kby; p.kbx *= 0.8; p.kby *= 0.8; if (Math.abs(p.kbx) < 5) p.kbx = 0; if (Math.abs(p.kby) < 5) p.kby = 0; }
      if (p.dashT > 0) {
        p.dashT -= DT;
        vx = p.dashX * C.DASH_SPEED; vy = p.dashY * C.DASH_SPEED;
        for (const e of this.enemies) {
          if (e.hp > 0 && !p.dashHit.has(e.id) && dist2(e.x, e.y, p.x, p.y) < (e.r + 26) * (e.r + 26)) {
            p.dashHit.add(e.id);
            this.hurtEnemy(e, 22, p, p.dashX * 160, p.dashY * 160, 0.4);
          }
        }
      }
      moveSlide(this.map, p, vx * DT, vy * DT, C.PLAYER_R);
      p.mv = p.dashT > 0 ? 3 : (moving && !(p.act && p.act.k !== 'dash') ? (p.sprinting ? 2 : 1) : 0);

      if (p.act) {
        p.act.t += DT;
        if (!p.act.fired && p.act.t >= p.act.fire && p.act.k !== 'dash') this.fireSkill(p);
        if (p.act.t >= p.act.dur) p.act = null;
      }

      // pickups: keys
      this.map.keys.forEach((k, i) => {
        if (!this.keysGot[i] && dist2(p.x, p.y, k.x, k.y) < 36 * 36) {
          this.keysGot[i] = true;
          this.events.push({ k: 'key', id: p.id, n: p.name, i, kn: k.name });
          this.award(p, XP.key);
          const n = this.keysGot.filter(Boolean).length;
          if (n === this.keysGot.length) this.openGate();
          else this.say(p.name + ' nhặt được ' + k.name + ' (' + n + '/' + this.keysGot.length + ')');
        }
      });
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        const k = this.pickups[i];
        if (k.type === 'item') {
          if (dist2(p.x, p.y, k.x, k.y) < 30 * 30) {
            if (Pg.addItem(p.prof, k.it)) { this.pickups.splice(i, 1); p.pfDirty = true; Pg.touch(); this.events.push({ k: 'loot', id: p.id, x: r1(p.x), y: r1(p.y), n: k.it.n, r: k.it.r }); }
            else if (p.fullT <= 0) { p.fullT = 3; this.events.push({ k: 'full', id: p.id, x: r1(p.x), y: r1(p.y) }); }
          }
          continue;
        }
        if (dist2(p.x, p.y, k.x, k.y) < 26 * 26 && p.hp < p.maxHp) {
          p.hp = Math.min(p.maxHp, p.hp + 28 + Math.round(p.maxHp * 0.05)); this.pickups.splice(i, 1);
          this.events.push({ k: 'heal', id: p.id, x: r1(p.x), y: r1(p.y) });
        }
      }
      // exit
      if (this.gateOpen && this.world && dist2(p.x, p.y, this.map.exit.x, this.map.exit.y) < this.map.exit.r * this.map.exit.r) {
        p.escapes++; p.prof.escapes++; this.award(p, XP.escape);
        this.say(p.name + ' đã thoát khỏi hầm mộ! (lần ' + p.escapes + ')');
        this.respawnPlayer(p, false);
        this.events.push({ k: 'respawn', id: p.id, x: r1(p.x), y: r1(p.y), esc: 1 });
        continue;
      }
      if (this.gateOpen && !this.world && dist2(p.x, p.y, this.map.exit.x, this.map.exit.y) < this.map.exit.r * this.map.exit.r) {
        p.escaped = true; p.prof.escapes++; this.award(p, XP.escape);
        this.events.push({ k: 'escape', id: p.id, n: p.name });
        this.say(p.name + ' đã thoát khỏi hầm mộ!');
      }
    }

    for (let i = this.pickups.length - 1; i >= 0; i--) { if ((this.pickups[i].life -= DT) <= 0) this.pickups.splice(i, 1); }
    // world: the gate closes after a while and the keys come back, so the hunt starts over
    if (this.world && this.gateOpen) { this.gateT -= DT; if (this.gateT <= 0) this.closeGate(); }

    // enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.hp <= 0) { this.enemies.splice(i, 1); continue; }
      this.updateEnemy(e);
    }
    // separation
    for (let i = 0; i < this.enemies.length; i++) {
      const a = this.enemies[i];
      for (let j = i + 1; j < this.enemies.length; j++) {
        const b = this.enemies[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const m = a.r + b.r;
        if (Math.abs(dx) > m || Math.abs(dy) > m) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 < m * m && d2 > 0.01) {
          const d = Math.sqrt(d2), push = (m - d) * 0.5;
          moveSlide(this.map, a, -dx / d * push, -dy / d * push, a.r);
          moveSlide(this.map, b, dx / d * push, dy / d * push, b.r);
        }
      }
    }

    // projectiles
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const pr = this.projs[i];
      pr.x += pr.vx * DT; pr.y += pr.vy * DT; pr.life -= DT;
      let dead = pr.life <= 0 || flagAt(this.map, pr.x, pr.y) === 1;
      if (!dead && pr.kind === 'bolt') {
        for (const e of this.enemies) {
          if (e.hp > 0 && dist2(e.x, e.y, pr.x, pr.y) < (e.r + pr.r) * (e.r + pr.r)) {
            const src = this.players.get(pr.own);
            this.hurtEnemy(e, pr.dmg, src, pr.vx * 0.12, pr.vy * 0.12, 0.2);
            dead = true; break;
          }
        }
      } else if (!dead && pr.kind === 'orb') {
        for (const p of this.players.values()) {
          if (!p.down && !p.dead && !p.escaped && dist2(p.x, p.y, pr.x, pr.y) < (C.PLAYER_R + pr.r) * (C.PLAYER_R + pr.r)) {
            this.hurtPlayer(p, pr.dmg, pr.vx * 0.3, pr.vy * 0.3);
            dead = true; break;
          }
        }
      }
      if (dead) { this.events.push({ k: 'pimp', x: r1(pr.x), y: r1(pr.y), kind: pr.kind, s: pr.skin || 0, a: Math.round(Math.atan2(pr.vy, pr.vx) * 100) / 100 }); this.projs.splice(i, 1); }
    }

    // Tiêu Dao Tử: phòng riêng xuất hiện một lần mỗi ván; thế giới chung xuất hiện theo chu kỳ
    const tdtDue = this.world ? (!this.tdt && alive.length && (this.tdtT -= DT) <= 0)
      : (this.status === 'play' && alive.length && !this.tdtDone && (this.time > TDT_SPAWN_T || this.keysGot.some(Boolean)));
    if (tdtDue) {
      for (let t = 0; t < 40; t++) {
        const tile = this.free[(Math.random() * this.free.length) | 0];
        const x = (tile[0] + 0.5) * C.TILE, y = (tile[1] + 0.5) * C.TILE;
        let ok = !this.world || dist2(x, y, this.map.spawn.x, this.map.spawn.y) >= (SAFE_R + 350) * (SAFE_R + 350);
        for (const p of alive) { const d = dist2(x, y, p.x, p.y); if (d < 700 * 700 || d > 1600 * 1600) { ok = false; break; } }
        if (ok) { this.spawnTDT(x, y); break; }
      }
    }
    // spawning (world: the population scales with the crowd, in batches)
    if (this.world && alive.length) {
      this.spawnT -= DT;
      if (this.spawnT <= 0) {
        const keys = this.keysGot.filter(Boolean).length;
        this.spawnT = Math.max(0.3, 1.5 - keys * 0.25);
        const cap = Math.min(260, 12 + alive.length * 4 + keys * 8);
        let count = 0; for (const e of this.enemies) if (!BOSSY[e.type] && e.hp > 0) count++;
        const batch = Math.min(24, 1 + Math.floor(alive.length / 5));
        for (let b = 0; b < batch && count < cap; b++) {
          const anchor = alive[(Math.random() * alive.length) | 0];
          for (let t = 0; t < 12; t++) {
            const tile = this.free[(Math.random() * this.free.length) | 0];
            const x = (tile[0] + 0.5) * C.TILE, y = (tile[1] + 0.5) * C.TILE;
            const da = dist2(x, y, anchor.x, anchor.y);
            if (da < 560 * 560 || da > 1700 * 1700) continue;
            if (dist2(x, y, this.map.spawn.x, this.map.spawn.y) < (SAFE_R + 200) * (SAFE_R + 200)) continue;
            let ok = true;
            for (const p of alive) { if (Math.abs(p.x - x) < 520 && Math.abs(p.y - y) < 520 && dist2(x, y, p.x, p.y) < 520 * 520) { ok = false; break; } }
            if (!ok) continue;
            const stalker = (keys >= 1 || this.time > 150) && Math.random() < 0.27 + keys * 0.06;
            this.spawnEnemy(stalker ? 's' : 'g', x, y); count++;
            break;
          }
        }
      }
    }
    if (!this.world && this.status === 'play' && alive.length) {
      this.spawnT -= DT;
      const keys = this.keysGot.filter(Boolean).length;
      const cap = Math.min(36, 7 + alive.length * 3 + keys * 4);
      if (this.spawnT <= 0) {
        this.spawnT = Math.max(0.8, 2.6 - keys * 0.5 - this.time / 400);
        const count = this.enemies.filter((e) => !BOSSY[e.type]).length;
        if (count < cap) {
          for (let t = 0; t < 25; t++) {
            const tile = this.free[(Math.random() * this.free.length) | 0];
            const x = (tile[0] + 0.5) * C.TILE, y = (tile[1] + 0.5) * C.TILE;
            let ok = true;
            for (const p of alive) { const d = dist2(x, y, p.x, p.y); if (d < 560 * 560 || d > 1700 * 1700) { ok = false; break; } }
            if (!ok) continue;
            const stalker = (keys >= 1 || this.time > 150) && Math.random() < 0.27 + keys * 0.06;
            this.spawnEnemy(stalker ? 's' : 'g', x, y);
            break;
          }
        }
      }
    }

    // round end (private rooms only)
    if (!this.world && this.status === 'play' && this.players.size) {
      const all = [...this.players.values()];
      const active = all.filter((p) => !p.dead && !p.escaped);
      const escaped = all.filter((p) => p.escaped).length;
      if (!active.length) {
        this.status = escaped ? 'won' : 'lost';
        this.resetAt = this.time + 12;
        this.events.push({ k: 'end', s: this.status, esc: escaped, tot: all.length });
      }
    }
  }

  spawnTDT(x, y) {
    this.tdtDone = true;
    this.tdt = this.spawnEnemy('t', x, y);
    this.say('Một tiếng gầm vọng khắp bí cảnh... TIÊU DAO TỬ đang săn mồi!');
    this.events.push({ k: 'tspawn', x: r1(x), y: r1(y) });
    return this.tdt;
  }

  nearestPlayer(x, y, maxD, needLos) {
    let best = null, bd = maxD * maxD;
    for (const p of this.players.values()) {
      if (p.down || p.dead || p.escaped) continue;
      if (this.world && dist2(p.x, p.y, this.map.spawn.x, this.map.spawn.y) < SAFE_R * SAFE_R) continue;
      const d = dist2(x, y, p.x, p.y);
      if (d < bd && (!needLos || this.los(x, y, p.x, p.y))) { bd = d; best = p; }
    }
    return best;
  }

  /** AI riêng của Tiêu Dao Tử. Trả về true nếu tick này đã xử lý xong (đang thi triển / đang vồ). */
  tdtAI(e) {
    for (const k in e.sk) e.sk[k] = Math.max(0, e.sk[k] - DT);
    if (e.fz > 0) { e.fz -= DT; if (e.fz <= 0) { e.fz = 0; e.dmgMul = 1; this.events.push({ k: 'tfrenzy_end', id: e.id }); } }
    const c = e.cast;
    if (c) {
      c.t += DT;
      if (c.k === 'pounce' && c.leap) {             // đang lao
        e.anim = 4;
        const hit = moveSlide(this.map, e, c.vx * DT, c.vy * DT, e.r);
        let land = hit || c.t >= c.leapEnd;
        for (const p of this.players.values()) {
          if (!p.down && !p.dead && !p.escaped && dist2(p.x, p.y, e.x, e.y) < (e.r + 20) * (e.r + 20)) land = true;
        }
        if (land) {
          e.cast = null; e.atkCd = 0.5;
          this.events.push({ k: 'tland', x: r1(e.x), y: r1(e.y), id: e.id });
          const R = TDT.pounce.r;
          for (const p of this.players.values()) {
            const d2 = dist2(p.x, p.y, e.x, e.y);
            if (d2 < R * R) { const a = Math.atan2(p.y - e.y, p.x - e.x); this.hurtPlayer(p, Math.round(TDT.pounce.dmg * e.dmgMul), Math.cos(a) * 260, Math.sin(a) * 260); }
          }
        }
        return true;
      }
      e.anim = c.k === 'pounce' ? 2 : 3;
      if (c.t >= c.wind) {
        if (c.k === 'roar') {
          e.cast = null;
          const ids = [];
          for (const p of this.players.values()) {
            if (p.down || p.dead || p.escaped) continue;
            if (dist2(p.x, p.y, e.x, e.y) < TDT.roar.r * TDT.roar.r) {
              p.slowT = Math.max(p.slowT, TDT.roar.slow); ids.push(p.id);
              const a = Math.atan2(p.y - e.y, p.x - e.x);
              this.hurtPlayer(p, Math.round(TDT.roar.dmg * e.dmgMul), Math.cos(a) * 120, Math.sin(a) * 120);
            }
          }
          this.events.push({ k: 'troar', x: r1(e.x), y: r1(e.y), ids, r: TDT.roar.r });
        } else if (c.k === 'sniff') {
          e.cast = null;
          const p = this.nearestPlayer(e.x, e.y, TDT.sniff.range, false);
          if (p) { e.tid = p.id; e.huntT = TDT.sniff.hunt; e.tpick = 0.5; this.events.push({ k: 'tsniff', x: r1(e.x), y: r1(e.y), id: p.id, n: p.name, d: TDT.sniff.hunt }); }
        } else if (c.k === 'pounce') {
          const p = this.players.get(c.tid);
          const a = p && !p.down && !p.dead ? Math.atan2(p.y - e.y, p.x - e.x) : c.a;
          const d = p ? Math.sqrt(dist2(p.x, p.y, e.x, e.y)) : TDT.pounce.range;
          c.leap = true; c.vx = Math.cos(a) * TDT.pounce.speed; c.vy = Math.sin(a) * TDT.pounce.speed;
          c.leapEnd = c.t + Math.min(TDT.pounce.max, (d + 10) / TDT.pounce.speed);
          e.face = Math.cos(a) >= 0 ? 1 : -1; e.dir = dirOf(a);
          this.events.push({ k: 'tpounce', x: r1(e.x), y: r1(e.y), a: r1(a), id: e.id });
        }
      }
      return true;
    }
    if (e.stun > 0) return false;
    // Cuồng Sát: bị dồn (máu thấp) và đang có mục tiêu
    if (!e.sk.frenzy && e.fz <= 0 && e.hp < e.maxHp * TDT.frenzy.hpAt && e.tid) {
      e.sk.frenzy = TDT.frenzy.cd; e.fz = TDT.frenzy.dur; e.dmgMul = TDT.frenzy.dmg;
      e.sk.pounce = Math.min(e.sk.pounce, 0.6);
      this.events.push({ k: 'tfrenzy', x: r1(e.x), y: r1(e.y), id: e.id, d: TDT.frenzy.dur });
      this.say('Tiêu Dao Tử rơi vào CUỒNG SÁT!');
    }
    const target = e.tid ? this.players.get(e.tid) : null;
    const tOk = target && !target.down && !target.dead && !target.escaped;
    // Đánh Hơi: chưa có mục tiêu (hoặc theo chu kỳ) -> dò người chơi trong phạm vi lớn
    if (!e.sk.sniff && (!tOk || Math.random() < 0.01)) {
      if (this.nearestPlayer(e.x, e.y, TDT.sniff.range, false)) {
        e.sk.sniff = TDT.sniff.cd; e.cast = { k: 'sniff', t: 0, wind: TDT.sniff.wind };
        this.events.push({ k: 'tsniff_w', x: r1(e.x), y: r1(e.y), id: e.id }); return true;
      }
    }
    if (!tOk) return false;
    const d = Math.sqrt(dist2(e.x, e.y, target.x, target.y));
    const ang = Math.atan2(target.y - e.y, target.x - e.x);
    // Tiếng Gầm: có người chơi gần
    if (!e.sk.roar && this.nearestPlayer(e.x, e.y, TDT.roar.r * 0.85, true)) {
      e.sk.roar = TDT.roar.cd; e.cast = { k: 'roar', t: 0, wind: TDT.roar.wind }; e.dir = dirOf(ang);
      this.events.push({ k: 'troar_w', x: r1(e.x), y: r1(e.y), id: e.id, r: TDT.roar.r }); return true;
    }
    // Vồ Mồi: lao vào người chơi gần nhất ở tầm trung
    if (!e.sk.pounce) {
      const p = this.nearestPlayer(e.x, e.y, TDT.pounce.range, true);
      if (p && dist2(p.x, p.y, e.x, e.y) > TDT.pounce.min * TDT.pounce.min) {
        const a = Math.atan2(p.y - e.y, p.x - e.x);
        e.sk.pounce = TDT.pounce.cd * (e.fz > 0 ? 0.6 : 1); e.tid = p.id;
        e.cast = { k: 'pounce', t: 0, wind: TDT.pounce.wind * (e.fz > 0 ? 0.6 : 1), a, tid: p.id };
        e.face = Math.cos(a) >= 0 ? 1 : -1; e.dir = dirOf(a);
        this.events.push({ k: 'tpounce_w', x: r1(e.x), y: r1(e.y), a: r1(a), id: e.id, w: e.cast.wind }); return true;
      }
    }
    return d < 0; // còn lại: đi/đánh thường
  }

  openGate() {
    this.gateOpen = true;
    this.gateT = GATE_OPEN_TIME;
    this.say('Cổng hầm mộ mở ra... có thứ gì đó thức dậy dưới Phòng Tế Lễ.');
    this.events.push({ k: 'gate' });
    // the Wraith King rises in the ritual chamber
    const e = this.spawnEnemy('b', (53 + 0.5) * C.TILE, (39 + 0.5) * C.TILE);
    this.boss = e;
  }

  closeGate() {
    this.gateOpen = false;
    this.keysGot = this.map.keys.map(() => false);
    if (this.boss) { this.boss.hp = 0; this.boss = null; }
    this.events.push({ k: 'gate_close' });
    this.say('Cổng hầm mộ khép lại. Ba chiếc chìa khoá lại hiện ra đâu đó trong dinh thự...');
  }

  roster() { return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, skin: p.skin })); }

  // ------------------------------------------------------------ snapshots
  snapshot() {
    const ps = [];
    const acks = {};
    for (const p of this.players.values()) {
      ps.push(this.pRow(p));
      acks[p.id] = p.input.seq;
    }
    const es = this.enemies.filter((e) => e.hp > 0).map((e) => [e.id, e.type, r1(e.x), r1(e.y), e.hp | 0, e.face, e.anim, e.stun > 0 ? 1 : 0, e.maxHp, e.dir || 0, e.fz > 0 ? 1 : 0]);
    const prs = this.projs.map((p) => [p.id, r1(p.x), r1(p.y), p.kind === 'bolt' ? 0 : 1, Math.round(Math.atan2(p.vy, p.vx) * 100) / 100, p.skin || 0]);
    const pk = this.pickups.map((p) => [p.id, r1(p.x), r1(p.y), p.type === 'item' ? 1 : 0, p.it ? p.it.r : 0]);
    const boss = this.boss ? [this.boss.hp | 0, this.boss.maxHp] : 0;
    const tdt = this.tdt ? [this.tdt.hp | 0, this.tdt.maxHp, this.tdt.fz > 0 ? 1 : 0] : 0;
    return {
      t: 's', k: this.tick, p: ps, a: acks, e: es, pr: prs, pk,
      g: { keys: this.keysGot.map((v) => (v ? 1 : 0)), gate: this.gateOpen ? 1 : 0, boss, tdt, st: this.status, time: Math.floor(this.time), reset: this.status === 'play' ? 0 : Math.max(0, Math.ceil(this.resetAt - this.time)) },
    };
  }

  /** Send one snapshot to everybody. Private rooms get one shared snapshot; the world gets a per-player
   *  view (only what is around that player), so cost grows with what each player sees, not with the crowd. */
  broadcast() {
    const evs = this.events; this.events = [];
    if (!this.world) {
      const snap = this.snapshot();
      snap.ev = evs;
      for (const p of this.players.values()) { snap.me = this.meOf(p); p.ws.send(JSON.stringify(snap)); }
      return;
    }
    const all = [...this.players.values()];
    if (this.tick % 30 === 0 || !this.top.length) {
      this.top = all.slice().sort((a, b) => (b.kills + b.escapes * 25) - (a.kills + a.escapes * 25)).slice(0, 5).map((p) => [p.id, p.name, p.kills, p.escapes, p.prof.lvl]);
    }
    const g = {
      keys: this.keysGot.map((v) => (v ? 1 : 0)), gate: this.gateOpen ? 1 : 0, gt: this.gateOpen ? Math.ceil(this.gateT) : 0,
      boss: this.boss ? [this.boss.hp | 0, this.boss.maxHp] : 0, tdt: this.tdt ? [this.tdt.hp | 0, this.tdt.maxHp, this.tdt.fz > 0 ? 1 : 0] : 0, st: 'play', time: Math.floor(this.time), reset: 0, w: 1, n: all.length, top: this.top,
    };
    const prow = all.map((p) => this.pRow(p));
    const erow = [];
    for (const e of this.enemies) if (e.hp > 0) erow.push({ x: e.x, y: e.y, r: [e.id, e.type, r1(e.x), r1(e.y), e.hp | 0, e.face, e.anim, e.stun > 0 ? 1 : 0, e.maxHp, e.dir || 0, e.fz > 0 ? 1 : 0] });
    const qrow = this.projs.map((q) => ({ x: q.x, y: q.y, r: [q.id, r1(q.x), r1(q.y), q.kind === 'bolt' ? 0 : 1, Math.round(Math.atan2(q.vy, q.vx) * 100) / 100, q.skin || 0] }));
    const krow = this.pickups.map((q) => ({ x: q.x, y: q.y, r: [q.id, r1(q.x), r1(q.y), q.type === 'item' ? 1 : 0, q.it ? q.it.r : 0] }));
    const EV_R = 1400;
    for (let i = 0; i < all.length; i++) {
      const me = all[i];
      const inBox = (o) => Math.abs(o.x - me.x) < VIEW_X && Math.abs(o.y - me.y) < VIEW_Y;
      const others = [];
      for (let j = 0; j < all.length; j++) {
        if (j === i) continue;
        const o = all[j];
        if (Math.abs(o.x - me.x) < VIEW_X && Math.abs(o.y - me.y) < VIEW_Y) others.push(j);
      }
      if (others.length > VIEW_MAX_P) {
        others.sort((a, b) => dist2(all[a].x, all[a].y, me.x, me.y) - dist2(all[b].x, all[b].y, me.x, me.y));
        others.length = VIEW_MAX_P;
      }
      const ps = [prow[i]], nm = [];
      for (const j of others) {
        ps.push(prow[j]);
        const o = all[j];
        if (!me.known.has(o.id)) { me.known.add(o.id); nm.push([o.id, o.name]); }
      }
      let es = erow.filter(inBox);
      if (es.length > VIEW_MAX_E) { es.sort((a, b) => dist2(a.x, a.y, me.x, me.y) - dist2(b.x, b.y, me.x, me.y)); es.length = VIEW_MAX_E; }
      let prs = qrow.filter(inBox); if (prs.length > VIEW_MAX_PR) prs.length = VIEW_MAX_PR;
      const ev = [];
      for (const e of evs) {
        if (ev.length >= VIEW_MAX_EV) break;
        if (e.x === undefined || (Math.abs(e.x - me.x) < EV_R && Math.abs(e.y - me.y) < EV_R)) ev.push(e);
      }
      me.ws.send(JSON.stringify({
        t: 's', k: this.tick, p: ps, a: { [me.id]: me.input.seq }, e: es.map((o) => o.r), pr: prs.map((o) => o.r), pk: krow.filter(inBox).map((o) => o.r),
        g, ev, nm, me: this.meOf(me),
      }));
    }
  }

  meOf(p) {
    return { hp: Math.round(p.hp), mh: p.maxHp, lv: p.prof.lvl, pc: p.potCd > 0 ? Math.round(p.potCd * 10) / 10 : 0, cd: [p.cd.bolt, p.cd.slash, p.cd.burst, p.cd.quake, p.cd.dash].map((v) => Math.round(v * 10) / 10), st: Math.round(p.stamina), rev: Math.round(p.rev * 100) / 100, dt: p.down ? Math.ceil(p.downT) : 0, sl: p.slowT > 0 ? Math.round(p.slowT * 10) / 10 : 0 };
  }
}

module.exports = { Room, MAX_PLAYERS, SKILLS };
