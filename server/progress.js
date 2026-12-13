'use strict';
/* Nhân vật: level, kinh nghiệm, chỉ số, kho đồ, trang bị, vật phẩm rơi — logic thuần, server quyết định hết.
 * Hồ sơ lưu ở data/profiles.json theo "mã người chơi" (chuỗi ngẫu nhiên client tự sinh & giữ trong save), nên level/kho đồ
 * theo người chơi qua các lần vào game, cả ở thế giới chung lẫn phòng riêng. */
const fs = require('fs');
const path = require('path');

const MAX_LVL = 50, PTS_PER_LVL = 3, INV_SIZE = 20, POTION_STACK = 9, POTION_CD = 3;
const STATS = ['vit', 'str', 'agi', 'def'];
const RARITY = ['Thường', 'Hiếm', 'Sử Thi', 'Huyền Thoại'];
const RMUL = [1, 1.35, 1.75, 2.3];

const xpNeed = (l) => Math.round(50 * Math.pow(l, 1.5));        // lên cấp l → l+1
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];

const NAMES = {
  weapon: ['Kiếm Gỗ Đào', 'Đoản Kiếm Trừ Tà', 'Bùa Phù Chú', 'Quyền Trượng Âm Dương', 'Phủ Việt Cổ', 'Linh Kiếm'],
  armor: ['Áo Vải Thô', 'Giáp Da Quỷ', 'Đạo Bào', 'Giáp Hộ Thân', 'Áo Choàng Hồn', 'Chiến Giáp Cổ'],
  charm: ['Bùa Bình An', 'Ngọc Bội', 'Chuông Đồng', 'Vòng Hổ Phách', 'Lệnh Bài Âm Phủ', 'Chuỗi Hạt Tro'],
};
const PREFIX = [['Cũ', 'Mòn', 'Thô'], ['Tinh Luyện', 'Bền', 'Sáng'], ['Huyết', 'U Minh', 'Thiên Lôi'], ['Thiên Tông', 'Cửu U', 'Hoàng Kim']];
const POTIONS = { hp1: { n: 'Bình Máu Nhỏ', heal: 0.25, flat: 25 }, hp2: { n: 'Bình Máu Lớn', heal: 0.5, flat: 60 } };

let uid = 1;
const newUid = () => Date.now().toString(36) + (uid++).toString(36);

function makeItem(kind, lvl, rar) {
  if (kind === 'potion') {
    const big = rar >= 2 || Math.random() < 0.25 * (1 + lvl / 25);
    const k = big ? 'hp2' : 'hp1';
    return { u: newUid(), k: 'potion', p: k, n: POTIONS[k].n, r: big ? 1 : 0, q: 1 };
  }
  const il = Math.max(1, Math.min(MAX_LVL, lvl + ((Math.random() * 3) | 0) - 1));
  const m = RMUL[rar];
  const s = {};
  if (kind === 'weapon') { s.atk = +((0.04 + 0.012 * il) * m).toFixed(3); if (rar >= 2) s.crit = +(0.015 * rar).toFixed(3); }
  else if (kind === 'armor') { s.hp = Math.round((8 + 3 * il) * m); s.def = Math.max(1, Math.round((1 + il * 0.25) * m)); }
  else { s.spd = +Math.min(0.12, (0.008 + 0.0015 * il) * m).toFixed(3); s.crit = +((0.01 + 0.002 * il) * m).toFixed(3); if (rar >= 1) s.hp = Math.round((4 + il) * m); }
  return { u: newUid(), k: kind, n: pick(PREFIX[rar]) + ' ' + pick(NAMES[kind]), r: rar, il, s };
}

/** Một món rơi ngẫu nhiên. boost: cộng thêm độ hiếm (boss). */
function rollLoot(lvl, boost = 0) {
  if (Math.random() < 0.3) return makeItem('potion', lvl, boost);
  let r = 0; const x = Math.random() - boost * 0.2;
  if (x < 0.02) r = 3; else if (x < 0.14) r = 2; else if (x < 0.4) r = 1;
  r = Math.min(3, r + (boost >= 2 ? 1 : 0));
  return makeItem(pick(['weapon', 'armor', 'charm']), lvl, r);
}

function newProfile(name) {
  return { v: 1, name: name || '', lvl: 1, xp: 0, pts: 0, st: { vit: 0, str: 0, agi: 0, def: 0 }, inv: Array(INV_SIZE).fill(null),
    eq: { weapon: null, armor: null, charm: null }, skins: [], kills: 0, deaths: 0, escapes: 0, bossKills: 0, secs: 0, created: Date.now(), last: Date.now() };
}

/** Chỉ số cuối cùng = gốc + cấp + điểm cộng + trang bị. */
function calc(pf) {
  const eq = Object.values(pf.eq).filter(Boolean);
  const sum = (k) => eq.reduce((a, it) => a + ((it.s && it.s[k]) || 0), 0);
  const L = pf.lvl - 1, S = pf.st;
  return {
    maxHp: Math.round(100 + L * 8 + S.vit * 10 + sum('hp')),
    atk: 1 + L * 0.02 + S.str * 0.04 + sum('atk'),                // nhân sát thương
    def: Math.min(0.6, S.def * 0.015 + L * 0.004 + sum('def') * 0.015),   // % giảm sát thương nhận
    spd: Math.min(1.35, 1 + S.agi * 0.01 + sum('spd')),
    crit: Math.min(0.6, 0.05 + S.agi * 0.004 + sum('crit')),
  };
}

function gainXp(pf, amount) {
  if (pf.lvl >= MAX_LVL) return 0;
  pf.xp += Math.max(0, Math.round(amount));
  let ups = 0;
  while (pf.lvl < MAX_LVL && pf.xp >= xpNeed(pf.lvl)) { pf.xp -= xpNeed(pf.lvl); pf.lvl++; pf.pts += PTS_PER_LVL; ups++; }
  if (pf.lvl >= MAX_LVL) pf.xp = 0;
  return ups;
}

function addItem(pf, it) {
  if (it.k === 'potion') {
    const s = pf.inv.find((x) => x && x.k === 'potion' && x.p === it.p && x.q < POTION_STACK);
    if (s) { s.q++; return true; }
  }
  const i = pf.inv.indexOf(null);
  if (i < 0) return false;
  pf.inv[i] = it; return true;
}

/** Trang bị inv[i]. Trả về true nếu có đổi. */
function equip(pf, i) {
  const it = pf.inv[i];
  if (!it || !pf.eq.hasOwnProperty(it.k)) return false;
  pf.inv[i] = pf.eq[it.k]; pf.eq[it.k] = it; return true;
}
function unequip(pf, slot) {
  const it = pf.eq[slot]; if (!it) return false;
  const i = pf.inv.indexOf(null); if (i < 0) return false;
  pf.inv[i] = it; pf.eq[slot] = null; return true;
}
function alloc(pf, stat, n) {
  if (!STATS.includes(stat)) return false;
  n = Math.min(pf.pts, Math.max(1, n | 0)); if (n <= 0) return false;
  pf.st[stat] += n; pf.pts -= n; return true;
}
function drop(pf, i) { if (!pf.inv[i]) return false; pf.inv[i] = null; return true; }

/** Dùng bình máu. Trả {heal} hoặc null. */
function usePotion(pf, i, maxHp) {
  const it = pf.inv[i];
  if (!it || it.k !== 'potion') return null;
  const d = POTIONS[it.p]; if (!d) return null;
  if (--it.q <= 0) pf.inv[i] = null;
  return { heal: Math.round(Math.max(d.flat, maxHp * d.heal)) };
}
function bestPotionIdx(pf, hpMissing) {
  let best = -1;
  pf.inv.forEach((it, i) => {
    if (!it || it.k !== 'potion') return;
    if (best < 0) { best = i; return; }
    const a = pf.inv[best];
    // thiếu nhiều máu → ưu tiên bình lớn; thiếu ít → bình nhỏ
    const bigNeeded = hpMissing > 70;
    if ((it.p === 'hp2') === bigNeeded && (a.p === 'hp2') !== bigNeeded) best = i;
  });
  return best;
}

// -------------------------------------------------------------- lưu hồ sơ
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'profiles.json');
const MAX_PROFILES = 50000;
const profiles = new Map();
let dirty = false;

function sane(pf) {   // chống file hỏng / sửa tay
  const d = newProfile(String(pf.name || '').slice(0, 14));
  d.lvl = Math.max(1, Math.min(MAX_LVL, pf.lvl | 0 || 1)); d.xp = Math.max(0, +pf.xp || 0); d.pts = Math.max(0, pf.pts | 0);
  for (const k of STATS) d.st[k] = Math.max(0, (pf.st && pf.st[k]) | 0);
  const okItem = (it) => it && typeof it === 'object' && typeof it.k === 'string' && typeof it.n === 'string';
  for (let i = 0; i < INV_SIZE; i++) d.inv[i] = okItem(pf.inv && pf.inv[i]) ? pf.inv[i] : null;
  for (const s of Object.keys(d.eq)) d.eq[s] = okItem(pf.eq && pf.eq[s]) && pf.eq[s].k === s ? pf.eq[s] : null;
  d.skins = Array.isArray(pf.skins) ? [...new Set(pf.skins.filter((x) => x === 2 || x === 3))] : [];
  for (const k of ['kills', 'deaths', 'escapes', 'bossKills', 'secs', 'created', 'last']) d[k] = +pf[k] || d[k];
  return d;
}
function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const [k, v] of Object.entries(j)) profiles.set(k, sane(v));
    console.log('Đã nạp ' + profiles.size + ' hồ sơ nhân vật từ ' + FILE);
  } catch (e) { if (e.code !== 'ENOENT') console.log('Không đọc được hồ sơ (' + e.message + ') — bắt đầu mới.'); }
}
function save() {
  if (!dirty) return;
  dirty = false;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const o = {}; for (const [k, v] of profiles) o[k] = v;
    const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(o)); fs.renameSync(tmp, FILE);
  } catch (e) { console.log('Lưu hồ sơ lỗi: ' + e.message); dirty = true; }
}
const validToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{16,48}$/.test(t);
/** Lấy hồ sơ theo mã; không có mã hợp lệ → hồ sơ tạm (không lưu). */
function get(token, name) {
  if (!validToken(token)) return { pf: newProfile(name), token: null };
  let pf = profiles.get(token);
  if (!pf) {
    if (profiles.size >= MAX_PROFILES) { // xoá hồ sơ lâu không vào nhất
      let oldest = null; for (const [k, v] of profiles) if (!oldest || v.last < oldest[1]) oldest = [k, v.last];
      if (oldest) profiles.delete(oldest[0]);
    }
    pf = newProfile(name); profiles.set(token, pf);
  }
  pf.name = name || pf.name; pf.last = Date.now(); dirty = true;
  return { pf, token };
}
const touch = () => { dirty = true; };
const exitHooks = [];
const onExit = (fn) => exitHooks.push(fn);
const has = (id) => validToken(id) && profiles.has(id);
function init() { load(); setInterval(save, 20000).unref(); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { save(); for (const f of exitHooks) { try { f(); } catch (e) { /* ignore */ } } process.exit(0); }); }

module.exports = { MAX_LVL, INV_SIZE, POTION_CD, STATS, RARITY, xpNeed, makeItem, rollLoot, newProfile, calc, gainXp, addItem, equip, unequip, alloc, drop,
  usePotion, bestPotionIdx, get, has, onExit, touch, save, init };
