'use strict';
const Shared = require('../public/shared.js');
const { buildMap } = require('./mapgen');
const { C, moveSlide, speedMultAt, flagAt } = Shared;

const DT = 1 / C.SIM_HZ;
const MAX_PLAYERS = 8;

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
};

const rnd = (a, b) => a + Math.random() * (b - a);
const dist2 = (ax, ay, bx, by) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);
const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return Math.abs(d); };
const r1 = (v) => Math.round(v * 10) / 10;

class Room {
  constructor(code) {
    this.code = code;
    this.seed = (Math.random() * 1e9) | 0;
    this.players = new Map();
    this.nextId = 1;
    this.lastEmpty = Date.now();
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
    this.status = 'play';
    this.resetAt = 0;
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
  addPlayer(ws, name, skin) {
    const id = this.nextId++;
    const p = {
      id, ws, name, x: 0, y: 0, hp: 100, maxHp: 100, stamina: 100, stamT: 0,
      face: 1, aim: 0, input: { mx: 0, my: 0, sprint: 0, f: 0, seq: 0 }, queue: [], starve: 0, act: null,
      cd: { bolt: 0, slash: 0, burst: 0, quake: 0, dash: 0 },
      down: false, downT: 0, dead: false, escaped: false, rev: 0, inv: 0, kills: 0, mv: 0,
      dashX: 0, dashY: 0, dashT: 0, dashHit: null, color: (id - 1) % 8, lastMsg: 0, skin: skin === 1 || skin === 2 ? skin : 0,
    };
    this.players.set(id, p);
    this.respawnPlayer(p, true);
    this.lastEmpty = Infinity;
    return p;
  }

  respawnPlayer(p, full) {
    const s = this.map.spawn;
    const a = (p.id * 2.399) % (Math.PI * 2);
    p.x = s.x + Math.cos(a) * 34;
    p.y = s.y + Math.sin(a) * 26;
    p.hp = p.maxHp = 100;
    p.stamina = 100;
    p.down = p.dead = p.escaped = false;
    p.act = null; p.rev = 0; p.inv = 2.0; p.dashT = 0;
    for (const k in p.cd) p.cd[k] = 0;
    if (full) p.kills = 0;
  }

  removePlayer(p) {
    this.players.delete(p.id);
    if (this.players.size === 0) this.lastEmpty = Date.now();
    this.events.push({ k: 'leave', id: p.id, n: p.name });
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
    e.hp -= dmg;
    if (e.type !== 'b') { e.kx = (e.kx || 0) + kx; e.ky = (e.ky || 0) + ky; e.stun = Math.max(e.stun || 0, stun || 0); }
    else { e.kx = (e.kx || 0) + kx * 0.1; e.ky = (e.ky || 0) + ky * 0.1; e.stun = Math.max(e.stun || 0, (stun || 0) * 0.25); }
    this.events.push({ k: 'hit', x: r1(e.x), y: r1(e.y), d: dmg | 0, s: src && src.skin ? src.skin : 0 });
    if (e.hp <= 0) {
      this.events.push({ k: 'die', x: r1(e.x), y: r1(e.y), t: e.type });
      if (src && src.kills !== undefined) src.kills++;
      if (e.type === 'b') { this.boss = null; this.say('Vua Hồn Ma đã gục ngã. Chạy đi!'); }
      else if (Math.random() < 0.28) this.pickups.push({ id: this.idc++, x: e.x, y: e.y, type: 'hp' });
    }
  }

  hurtPlayer(p, dmg, kx = 0, ky = 0) {
    if (p.down || p.dead || p.escaped || p.inv > 0) return;
    p.hp -= dmg;
    p.inv = 0.25;
    p.kbx = kx; p.kby = ky;
    this.events.push({ k: 'phit', id: p.id, x: r1(p.x), y: r1(p.y), d: dmg | 0 });
    if (p.hp <= 0) {
      p.hp = 0; p.down = true; p.downT = 35; p.act = null; p.rev = 0;
      this.events.push({ k: 'down', id: p.id, n: p.name });
      this.say(p.name + ' gục xuống! Giữ F cạnh họ để cứu.');
    }
  }

  say(text) { this.events.push({ k: 'msg', m: text }); }

  // ------------------------------------------------------------ enemies
  spawnEnemy(type, x, y) {
    const d = ETYPE[type];
    const scale = 1 + Math.max(0, this.players.size - 1) * 0.12;
    const hp = Math.round(d.hp * (type === 'b' ? (1 + (this.players.size - 1) * 0.5) : scale));
    const e = {
      id: this.idc++, type, x, y, hp, maxHp: hp, r: d.r, face: Math.random() < 0.5 ? 1 : -1,
      kx: 0, ky: 0, stun: 0, atk: 0, atkCd: rnd(0, 0.6), anim: 0, wx: x, wy: y, wt: 0, orbCd: 2, spd: d.speed * rnd(0.92, 1.1),
      tid: 0, tpick: 0, roam: rnd(0, 6.28),
    };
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
    if (e.stun > 0) { e.stun -= DT; e.anim = 0; return; }

    // choose target
    e.tpick -= DT;
    if (e.tpick <= 0) {
      e.tpick = 0.3 + Math.random() * 0.2;
      let best = null, bd = Infinity;
      for (const p of this.players.values()) {
        if (p.down || p.dead || p.escaped) continue;
        const d = dist2(e.x, e.y, p.x, p.y);
        const loud = p.sprinting ? 1.45 : 1;
        if (d < bd && d < (def.aggro * loud) * (def.aggro * loud)) { bd = d; best = p; }
      }
      e.tid = best ? best.id : 0;
    }
    const target = e.tid ? this.players.get(e.tid) : null;
    let tx = null, ty = null, speed = e.spd;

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
      if (d < def.reach + target.x * 0 + 4 && e.atkCd <= 0 && e.atk <= 0) { e.atk = 0.32; e.atkCd = def.cd; e.face = target.x >= e.x ? 1 : -1; }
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
          this.hurtPlayer(target, def.dmg, Math.cos(a) * 140, Math.sin(a) * 140);
        }
      }
      return;
    }
    if (tx !== null) {
      const a = Math.atan2(ty - e.y, tx - e.x);
      const sm = speedMultAt(this.map, e.x, e.y);
      const hit = moveSlide(this.map, e, Math.cos(a) * speed * sm * DT, Math.sin(a) * speed * sm * DT, e.r);
      if (Math.abs(Math.cos(a)) > 0.2) e.face = Math.cos(a) >= 0 ? 1 : -1;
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
        if (reviver) { p.rev += DT / 3; if (p.rev >= 1) { p.down = false; p.hp = 45; p.rev = 0; p.inv = 2; this.events.push({ k: 'revive', id: p.id, n: p.name }); this.say(p.name + ' đã được cứu sống.'); } }
        else p.rev = Math.max(0, p.rev - DT * 0.5);
        if (p.downT <= 0) { p.dead = true; p.down = false; this.events.push({ k: 'dead', id: p.id, n: p.name }); this.say(p.name + ' đã chết.'); }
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
      speed *= speedMultAt(this.map, p.x, p.y);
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
          const n = this.keysGot.filter(Boolean).length;
          if (n === this.keysGot.length) this.openGate();
          else this.say(p.name + ' nhặt được ' + k.name + ' (' + n + '/' + this.keysGot.length + ')');
        }
      });
      for (let i = this.pickups.length - 1; i >= 0; i--) {
        const k = this.pickups[i];
        if (dist2(p.x, p.y, k.x, k.y) < 26 * 26 && p.hp < p.maxHp) {
          p.hp = Math.min(p.maxHp, p.hp + 28); this.pickups.splice(i, 1);
          this.events.push({ k: 'heal', id: p.id, x: r1(p.x), y: r1(p.y) });
        }
      }
      // exit
      if (this.gateOpen && dist2(p.x, p.y, this.map.exit.x, this.map.exit.y) < this.map.exit.r * this.map.exit.r) {
        p.escaped = true;
        this.events.push({ k: 'escape', id: p.id, n: p.name });
        this.say(p.name + ' đã thoát khỏi hầm mộ!');
      }
    }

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

    // spawning
    if (this.status === 'play' && alive.length) {
      this.spawnT -= DT;
      const keys = this.keysGot.filter(Boolean).length;
      const cap = Math.min(36, 7 + alive.length * 3 + keys * 4);
      if (this.spawnT <= 0) {
        this.spawnT = Math.max(0.8, 2.6 - keys * 0.5 - this.time / 400);
        const count = this.enemies.filter((e) => e.type !== 'b').length;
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

    // round end
    if (this.status === 'play' && this.players.size) {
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

  openGate() {
    this.gateOpen = true;
    this.say('Cổng hầm mộ mở ra... có thứ gì đó thức dậy dưới Phòng Tế Lễ.');
    this.events.push({ k: 'gate' });
    // the Wraith King rises in the ritual chamber
    const e = this.spawnEnemy('b', (53 + 0.5) * C.TILE, (39 + 0.5) * C.TILE);
    this.boss = e;
  }

  roster() { return [...this.players.values()].map((p) => ({ id: p.id, name: p.name, skin: p.skin })); }

  // ------------------------------------------------------------ snapshots
  snapshot() {
    const ps = [];
    const acks = {};
    for (const p of this.players.values()) {
      const st = p.dead ? 2 : p.escaped ? 3 : p.down ? 1 : 0;
      ps.push([p.id, r1(p.x), r1(p.y), p.hp | 0, p.face, p.act ? ACT_CODE[p.act.k] : 0, p.act ? Math.min(100, Math.round((p.act.t / p.act.dur) * 100)) : 0, st, p.mv, Math.round(p.aim * 100) / 100, p.inv > 0 ? 1 : 0, p.kills, p.skin, p.down ? Math.round(p.rev * 100) : 0]);
      acks[p.id] = p.input.seq;
    }
    const es = this.enemies.filter((e) => e.hp > 0).map((e) => [e.id, e.type, r1(e.x), r1(e.y), e.hp | 0, e.face, e.anim, e.stun > 0 ? 1 : 0, e.maxHp]);
    const prs = this.projs.map((p) => [p.id, r1(p.x), r1(p.y), p.kind === 'bolt' ? 0 : 1, Math.round(Math.atan2(p.vy, p.vx) * 100) / 100, p.skin || 0]);
    const pk = this.pickups.map((p) => [p.id, r1(p.x), r1(p.y)]);
    const boss = this.boss ? [this.boss.hp | 0, this.boss.maxHp] : 0;
    return {
      t: 's', k: this.tick, p: ps, a: acks, e: es, pr: prs, pk,
      g: { keys: this.keysGot.map((v) => (v ? 1 : 0)), gate: this.gateOpen ? 1 : 0, boss, st: this.status, time: Math.floor(this.time), reset: this.status === 'play' ? 0 : Math.max(0, Math.ceil(this.resetAt - this.time)) },
    };
  }

  meOf(p) {
    return { cd: [p.cd.bolt, p.cd.slash, p.cd.burst, p.cd.quake, p.cd.dash].map((v) => Math.round(v * 10) / 10), st: Math.round(p.stamina), rev: Math.round(p.rev * 100) / 100, dt: p.down ? Math.ceil(p.downT) : 0 };
  }
}

module.exports = { Room, MAX_PLAYERS, SKILLS };
