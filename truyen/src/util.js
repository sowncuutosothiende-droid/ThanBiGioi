'use strict';
const crypto = require('crypto');
const { monitorEventLoopDelay } = require('perf_hooks');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

/* Bọc handler async để lỗi được chuyển về middleware xử lý lỗi. */
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ---------- Mật khẩu: scrypt + muối riêng ---------- */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 32, { N: 16384, r: 8, p: 1 });
  return `s1$${salt.toString('base64')}$${key.toString('base64')}`;
}
function verifyPassword(pw, stored) {
  const [v, s, k] = String(stored).split('$');
  if (v !== 's1' || !s || !k) return false;
  const want = Buffer.from(k, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(s, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/* ---------- Chuỗi tiếng Việt ---------- */
function plain(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}
function slugify(s) {
  return plain(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'truyen';
}
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);

/* ---------- Giới hạn tần suất (chống spam, chống dò mật khẩu) ---------- */
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= now) { b = { n: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.n++;
  if (b.n > max) fail(429, `Bạn thao tác quá nhanh, thử lại sau ${Math.ceil((b.reset - now) / 1000)} giây.`);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
}, 60_000).unref();

/* ---------- Cache trong RAM cho các danh sách hay đọc (trang chủ, duyệt truyện) ---------- */
const cache = {
  map: new Map(), hits: 0, misses: 0,
  get(key, ttlMs, fn) {
    const hit = this.map.get(key);
    if (hit && hit.exp > Date.now()) { this.hits++; return hit.v; }
    this.misses++;
    const v = fn();
    if (this.map.size > 500) this.map.clear();
    this.map.set(key, { v, exp: Date.now() + ttlMs });
    return v;
  },
  clear() { this.map.clear(); },
};

/* ---------- Đo hiệu năng (cho tab "Hiệu năng / chống lag" của admin) ---------- */
const loop = monitorEventLoopDelay({ resolution: 20 });
loop.enable();
const metrics = {
  started: Date.now(), requests: 0, errors: 0, totalMs: 0,
  perMinute: [],          // [{t, n}] 60 phút gần nhất
  slow: [],               // 20 request chậm nhất gần đây
  record(method, url, ms, status) {
    this.requests++; this.totalMs += ms;
    if (status >= 500) this.errors++;
    const minute = Math.floor(Date.now() / 60000);
    const last = this.perMinute[this.perMinute.length - 1];
    if (last && last.t === minute) last.n++; else { this.perMinute.push({ t: minute, n: 1 }); if (this.perMinute.length > 60) this.perMinute.shift(); }
    if (ms > 200) {
      this.slow.push({ method, url: url.slice(0, 120), ms: Math.round(ms), status, at: Date.now() });
      this.slow.sort((a, b) => b.ms - a.ms);
      if (this.slow.length > 20) this.slow.length = 20;
    }
  },
  loopDelay() {
    const r = { mean: loop.mean / 1e6, p99: loop.percentile(99) / 1e6, max: loop.max / 1e6 };
    return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round((v || 0) * 10) / 10]));
  },
  resetLoop() { loop.reset(); },
};

module.exports = {
  HttpError, fail, ah, hashPassword, verifyPassword, randomToken, sha256,
  plain, slugify, clean, rateLimit, cache, metrics,
};
