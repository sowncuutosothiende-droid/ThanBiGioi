'use strict';
/* Tài khoản: đăng ký / đăng nhập. Không phụ thuộc thư viện ngoài.
 * - Mật khẩu băm bằng scrypt (muối riêng mỗi tài khoản), so sánh timingSafeEqual.
 * - Phiên đăng nhập = mã ngẫu nhiên 256 bit; server chỉ lưu SHA-256 của mã (lộ file cũng không dùng được).
 * - Chống dò mật khẩu: khoá tạm tài khoản sau 5 lần sai, giới hạn số lần gọi theo IP.
 * - Lưu ở DATA_DIR/accounts.json (ghi nguyên tử, giống hồ sơ nhân vật). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const FILE = path.join(DATA_DIR, 'accounts.json');
const MAX_ACCOUNTS = 100000, MAX_SESSIONS_PER_USER = 5, SESSION_MS = 30 * 86400e3;
const users = new Map();      // tên thường -> {id, name, salt, hash, created, last}
const sessions = new Map();   // sha256(token) -> {u, exp}
const fails = new Map();      // tên thường -> [số lần sai, bị khoá đến, hết hạn đếm]
const hits = new Map();       // ip -> [số lần, hết hạn cửa sổ]
let dirty = false;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? rej(e) : res(k))));
const norm = (n) => String(n == null ? '' : n).normalize('NFC').trim();
const NAME_RE = /^[\p{L}\p{N}_-]{3,14}$/u;
const keyOf = (n) => n.toLowerCase();

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const u of j.users || []) if (u && u.name && u.salt && u.hash && u.id) users.set(keyOf(u.name), u);
    const now = Date.now();
    for (const [h, s] of Object.entries(j.sessions || {})) if (s && s.exp > now && users.has(s.u)) sessions.set(h, s);
    console.log('Đã nạp ' + users.size + ' tài khoản từ ' + FILE);
  } catch (e) { if (e.code !== 'ENOENT') console.log('Không đọc được tài khoản (' + e.message + ')'); }
}
function save() {
  if (!dirty) return; dirty = false;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const o = { users: [...users.values()], sessions: Object.fromEntries(sessions) };
    const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(o), { mode: 0o600 }); fs.renameSync(tmp, FILE);
  } catch (e) { console.log('Lưu tài khoản lỗi: ' + e.message); dirty = true; }
}
function init() {
  load(); setInterval(save, 15000).unref();
  setInterval(() => { const now = Date.now(); for (const [h, s] of sessions) if (s.exp < now) { sessions.delete(h); dirty = true; } for (const [k, v] of hits) if (now > v[1]) hits.delete(k); for (const [k, v] of fails) if (now > v[2]) fails.delete(k); }, 60000).unref();
}

function limited(ip, max) {
  if (process.env.TEST_ROOMS === '1') return false;   // chỉ cho bài kiểm thử tự động
  const now = Date.now(); let h = hits.get(ip); if (!h || now > h[1]) { h = [0, now + 60000]; hits.set(ip, h); }
  return ++h[0] > max;
}
function newSession(u) {
  const tok = crypto.randomBytes(32).toString('base64url'), now = Date.now();
  const mine = [...sessions.entries()].filter(([, s]) => s.u === u).sort((a, b) => a[1].exp - b[1].exp);
  while (mine.length >= MAX_SESSIONS_PER_USER) sessions.delete(mine.shift()[0]);
  sessions.set(sha(tok), { u, exp: now + SESSION_MS }); dirty = true;
  return tok;
}
const fail = (m, st = 400) => ({ ok: false, m, st });

/** opts.legacyId: mã hồ sơ cũ (he_pid) để nhận lại level/đồ đã chơi trước khi có tài khoản. */
async function register(name, pw, ip, opts = {}) {
  if (limited('r' + ip, 12)) return fail('Thử quá nhiều lần, đợi 1 phút.', 429);
  name = norm(name); pw = String(pw == null ? '' : pw);
  if (!NAME_RE.test(name)) return fail('Tên tài khoản 3–14 ký tự: chữ, số, _ hoặc -.');
  if (pw.length < 6 || pw.length > 64) return fail('Mật khẩu 6–64 ký tự.');
  if (users.has(keyOf(name))) return fail('Tên này đã có người dùng.', 409);
  if (users.size >= MAX_ACCOUNTS) return fail('Server đã đủ số tài khoản.', 503);
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = (await scrypt(pw, salt)).toString('hex');
  if (users.has(keyOf(name))) return fail('Tên này đã có người dùng.', 409);   // có thể bị đăng ký trong lúc băm
  let id = null;
  if (opts.legacyId && opts.hasProfile && opts.hasProfile(opts.legacyId) && ![...users.values()].some((u) => u.id === opts.legacyId)) id = opts.legacyId;
  if (!id) id = crypto.randomBytes(12).toString('hex');
  users.set(keyOf(name), { id, name, salt, hash, created: Date.now(), last: Date.now() }); dirty = true;
  return { ok: true, name, id, token: newSession(keyOf(name)), migrated: id === opts.legacyId };
}
async function login(name, pw, ip) {
  if (limited('l' + ip, 30)) return fail('Thử quá nhiều lần, đợi 1 phút.', 429);
  name = norm(name); pw = String(pw == null ? '' : pw).slice(0, 200);
  const k = keyOf(name), u = users.get(k), now = Date.now();
  const f = fails.get(k);
  if (f && f[0] >= 5 && now < f[1]) return fail('Sai mật khẩu quá nhiều lần, thử lại sau ' + Math.ceil((f[1] - now) / 1000) + ' giây.', 429);
  const salt = u ? u.salt : '0'.repeat(32);   // vẫn băm khi không có tài khoản → không lộ tên nào tồn tại qua thời gian phản hồi
  const got = await scrypt(pw, salt), want = u ? Buffer.from(u.hash, 'hex') : Buffer.alloc(64);
  const good = u && crypto.timingSafeEqual(got, want);
  if (!good) {
    const cur = f && now < f[2] ? f : [0, 0, now + 600000]; cur[0]++; if (cur[0] >= 5) cur[1] = now + 60000; fails.set(k, cur);
    return fail('Sai tên tài khoản hoặc mật khẩu.', 401);
  }
  fails.delete(k); u.last = now; dirty = true;
  return { ok: true, name: u.name, id: u.id, token: newSession(k) };
}
/** Mã phiên -> {id, name} hoặc null */
function verify(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 80) return null;
  const s = sessions.get(sha(token)); if (!s || s.exp < Date.now()) return null;
  const u = users.get(s.u); return u ? { id: u.id, name: u.name } : null;
}
function logout(token) { if (typeof token === 'string' && sessions.delete(sha(token))) dirty = true; }

module.exports = { init, save, register, login, verify, logout, limited };
