'use strict';
const fs = require('fs');
const path = require('path');
const express = require('express');
const { db, DATA_DIR, getSettings, setSetting, tx, addCoins, adminLog } = require('./db');
const { fail, clean, cache, metrics, hashPassword, plain } = require('./util');
const { requireAdmin } = require('./auth');
const { card, CARD_SELECT } = require('./api');

const router = express.Router();
router.use(requireAdmin);

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const pageArgs = (q, size = 30) => { const p = Math.max(1, num(q.page, 1)); return { p, size, off: (p - 1) * size }; };

/* ---------- Tổng quan ---------- */
router.get('/stats', (req, res) => {
  const one = (sql, ...a) => db.prepare(sql).get(...a).n;
  const day = Date.now() - 864e5;
  res.json({
    users: one('SELECT COUNT(*) AS n FROM users'),
    newUsers24h: one('SELECT COUNT(*) AS n FROM users WHERE created_at > ?', day),
    lockedUsers: one('SELECT COUNT(*) AS n FROM users WHERE locked = 1'),
    series: one('SELECT COUNT(*) AS n FROM series'),
    pendingSeries: one('SELECT COUNT(*) AS n FROM series WHERE approved = 0'),
    chapters: one('SELECT COUNT(*) AS n FROM chapters'),
    newChapters24h: one('SELECT COUNT(*) AS n FROM chapters WHERE created_at > ?', day),
    comments: one('SELECT COUNT(*) AS n FROM comments'),
    pendingTopups: one("SELECT COUNT(*) AS n FROM topups WHERE status = 'pending'"),
    openReports: one("SELECT COUNT(*) AS n FROM reports WHERE status = 'open'"),
    coinsSold: one("SELECT COALESCE(SUM(coins), 0) AS n FROM topups WHERE status = 'approved'"),
    revenue: one("SELECT COALESCE(SUM(amount), 0) AS n FROM topups WHERE status = 'approved'"),
    purchases24h: one('SELECT COUNT(*) AS n FROM purchases WHERE created_at > ?', day),
    readers24h: one('SELECT COUNT(DISTINCT user_id) AS n FROM history WHERE updated_at > ?', day),
  });
});

/* ---------- Cài đặt (bảo trì, đăng ký, đăng truyện, xu...) ---------- */
const SETTING_KEYS = {
  site_name: (v) => clean(v, 60) || 'Thiên Tông Truyện',
  maintenance: (v) => (v === true || v === '1' || v === 1 ? '1' : '0'),
  maintenance_msg: (v) => clean(v, 500),
  announce: (v) => clean(v, 300),
  registration_open: (v) => (v === true || v === '1' || v === 1 ? '1' : '0'),
  uploads_open: (v) => (v === true || v === '1' || v === 1 ? '1' : '0'),
  require_approval: (v) => (v === true || v === '1' || v === 1 ? '1' : '0'),
  uploader_share: (v) => String(Math.min(100, Math.max(0, Math.floor(num(v, 70))))),
  coin_rate: (v) => String(Math.max(1, Math.floor(num(v, 100)))),
  max_chapter_price: (v) => String(Math.min(100000, Math.max(0, Math.floor(num(v, 500))))),
  bank_info: (v) => clean(v, 1000),
};
router.get('/settings', (req, res) => res.json(getSettings()));
router.put('/settings', (req, res) => {
  const changed = [];
  for (const [k, norm] of Object.entries(SETTING_KEYS)) {
    if (req.body[k] === undefined) continue;
    const v = norm(req.body[k]);
    if (getSettings()[k] !== v) { setSetting(k, v); changed.push(`${k}=${v.slice(0, 40)}`); }
  }
  if (changed.length) adminLog(req.user.id, 'settings', changed.join('; '));
  cache.clear();
  res.json(getSettings());
});

/* ---------- Người dùng ---------- */
const userRow = (u) => ({
  id: u.id, username: u.username, role: u.role, coins: u.coins, locked: !!u.locked, lockReason: u.lock_reason,
  lockedUntil: u.locked_until, createdAt: u.created_at, lastLogin: u.last_login,
  series: u.series_count, sessions: u.session_count,
});
router.get('/users', (req, res) => {
  const { p, size, off } = pageArgs(req.query);
  const q = clean(req.query.q, 40);
  const where = []; const args = [];
  if (q) { where.push('u.username LIKE ?'); args.push(`%${q.replace(/[%_]/g, '')}%`); }
  if (req.query.filter === 'locked') where.push('u.locked = 1');
  if (req.query.filter === 'admin') where.push("u.role = 'admin'");
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM users u ${w}`).get(...args).n;
  const items = db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM series WHERE uploader_id = u.id) AS series_count,
    (SELECT COUNT(*) FROM sessions WHERE user_id = u.id) AS session_count FROM users u ${w} ORDER BY u.id DESC LIMIT ? OFFSET ?`)
    .all(...args, size, off).map(userRow);
  res.json({ items, total, page: p, pages: Math.max(1, Math.ceil(total / size)) });
});

function targetUser(req) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(num(req.params.id));
  if (!u) fail(404, 'Không tìm thấy tài khoản');
  return u;
}

router.post('/users/:id/lock', (req, res) => {
  const u = targetUser(req);
  if (u.id === req.user.id) fail(400, 'Không thể tự khoá chính mình');
  const days = num(req.body.days, 0);                       // 0 = vĩnh viễn
  const until = days > 0 ? Date.now() + days * 864e5 : null;
  const reason = clean(req.body.reason, 300) || 'Vi phạm quy định';
  tx(() => {
    db.prepare('UPDATE users SET locked = 1, lock_reason = ?, locked_until = ? WHERE id = ?').run(reason, until, u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);   // đá ra khỏi mọi thiết bị
  });
  adminLog(req.user.id, 'lock_user', `${u.username} (${days > 0 ? days + ' ngày' : 'vĩnh viễn'}): ${reason}`);
  res.json({ ok: true });
});
router.post('/users/:id/unlock', (req, res) => {
  const u = targetUser(req);
  db.prepare('UPDATE users SET locked = 0, lock_reason = NULL, locked_until = NULL, failed_logins = 0, login_block_until = 0 WHERE id = ?').run(u.id);
  adminLog(req.user.id, 'unlock_user', u.username);
  res.json({ ok: true });
});
router.post('/users/:id/role', (req, res) => {
  const u = targetUser(req);
  const role = req.body.role === 'admin' ? 'admin' : 'user';
  if (u.id === req.user.id && role !== 'admin') fail(400, 'Không thể tự bỏ quyền admin của chính mình');
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, u.id);
  adminLog(req.user.id, 'set_role', `${u.username} -> ${role}`);
  res.json({ ok: true });
});
router.post('/users/:id/coins', (req, res) => {
  const u = targetUser(req);
  const delta = Math.trunc(num(req.body.delta));
  if (!delta || Math.abs(delta) > 10_000_000) fail(400, 'Số xu không hợp lệ');
  const reason = clean(req.body.reason, 200) || (delta > 0 ? 'Admin cộng xu' : 'Admin trừ xu');
  const coins = tx(() => addCoins(u.id, delta, reason));
  adminLog(req.user.id, 'coins', `${u.username} ${delta > 0 ? '+' : ''}${delta}: ${reason}`);
  res.json({ ok: true, coins });
});
router.post('/users/:id/logout-all', (req, res) => {
  const u = targetUser(req);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  adminLog(req.user.id, 'logout_all', u.username);
  res.json({ ok: true });
});
router.post('/users/:id/password', (req, res) => {
  const u = targetUser(req);
  const pw = String(req.body.password || '');
  if (pw.length < 6 || pw.length > 72) fail(400, 'Mật khẩu phải dài 6–72 ký tự');
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(pw), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
  adminLog(req.user.id, 'reset_password', u.username);
  res.json({ ok: true });
});

/* ---------- Truyện: duyệt / ẩn ---------- */
router.get('/series', (req, res) => {
  const { p, size, off } = pageArgs(req.query);
  const where = []; const args = [];
  const q = clean(req.query.q, 80);
  if (q) { where.push('(s.search_text LIKE ? OR s.title LIKE ?)'); args.push(`%${plain(q)}%`, `%${q}%`); }
  if (req.query.filter === 'pending') where.push('s.approved = 0');
  if (req.query.filter === 'hidden') where.push('s.hidden = 1');
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM series s ${w}`).get(...args).n;
  const items = db.prepare(`${CARD_SELECT.replace('FROM series s', ', u.username AS uploader FROM series s JOIN users u ON u.id = s.uploader_id')}
    ${w} ORDER BY s.approved ASC, s.id DESC LIMIT ? OFFSET ?`).all(...args, size, off).map((s) => ({ ...card(s), uploader: s.uploader, createdAt: s.created_at }));
  res.json({ items, total, page: p, pages: Math.max(1, Math.ceil(total / size)) });
});
router.post('/series/:id/approve', (req, res) => {
  const s = db.prepare('SELECT * FROM series WHERE id = ?').get(num(req.params.id));
  if (!s) fail(404, 'Không tìm thấy truyện');
  const approved = req.body.approved === false ? 0 : 1;
  db.prepare('UPDATE series SET approved = ? WHERE id = ?').run(approved, s.id);
  adminLog(req.user.id, approved ? 'approve_series' : 'unapprove_series', `#${s.id} ${s.title}`);
  cache.clear();
  res.json({ ok: true });
});
router.post('/series/:id/hide', (req, res) => {
  const s = db.prepare('SELECT * FROM series WHERE id = ?').get(num(req.params.id));
  if (!s) fail(404, 'Không tìm thấy truyện');
  const hidden = req.body.hidden ? 1 : 0;
  db.prepare('UPDATE series SET hidden = ? WHERE id = ?').run(hidden, s.id);
  adminLog(req.user.id, hidden ? 'hide_series' : 'unhide_series', `#${s.id} ${s.title}`);
  cache.clear();
  res.json({ ok: true });
});

/* ---------- Nạp xu ---------- */
router.get('/topups', (req, res) => {
  const { p, size, off } = pageArgs(req.query);
  const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : null;
  const q = clean(req.query.q, 40);
  const where = []; const args = [];
  if (status) { where.push('t.status = ?'); args.push(status); }
  if (q) { where.push('(t.code LIKE ? OR u.username LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) AS n FROM topups t JOIN users u ON u.id = t.user_id ${w}`).get(...args).n;
  const items = db.prepare(`SELECT t.*, u.username, a.username AS handler FROM topups t JOIN users u ON u.id = t.user_id
    LEFT JOIN users a ON a.id = t.handled_by ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`).all(...args, size, off);
  res.json({ items, total, page: p, pages: Math.max(1, Math.ceil(total / size)) });
});
function handleTopup(req, approve) {
  const t = db.prepare('SELECT * FROM topups WHERE id = ?').get(num(req.params.id));
  if (!t) fail(404, 'Không tìm thấy yêu cầu');
  if (t.status !== 'pending') fail(409, 'Yêu cầu này đã được xử lý');
  tx(() => {
    const r = db.prepare("UPDATE topups SET status = ?, handled_by = ?, handled_at = ? WHERE id = ? AND status = 'pending'")
      .run(approve ? 'approved' : 'rejected', req.user.id, Date.now(), t.id);
    if (r.changes !== 1) fail(409, 'Yêu cầu này đã được xử lý');
    if (approve) addCoins(t.user_id, t.coins, `Nạp xu (mã ${t.code})`);
  });
  adminLog(req.user.id, approve ? 'approve_topup' : 'reject_topup', `${t.code} ${t.coins} xu`);
}
router.post('/topups/:id/approve', (req, res) => { handleTopup(req, true); res.json({ ok: true }); });
router.post('/topups/:id/reject', (req, res) => { handleTopup(req, false); res.json({ ok: true }); });

/* ---------- Báo cáo + bình luận ---------- */
router.get('/reports', (req, res) => {
  const status = req.query.status === 'done' ? 'done' : 'open';
  const items = db.prepare(`SELECT r.*, u.username FROM reports r JOIN users u ON u.id = r.user_id WHERE r.status = ? ORDER BY r.id DESC LIMIT 100`).all(status)
    .map((r) => {
      let link = null; let label = `${r.target_type} #${r.target_id}`;
      if (r.target_type === 'series') {
        const s = db.prepare('SELECT slug, title FROM series WHERE id = ?').get(r.target_id);
        if (s) { link = `/truyen/${s.slug}`; label = s.title; }
      } else if (r.target_type === 'chapter') {
        const c = db.prepare('SELECT c.number, s.title FROM chapters c JOIN series s ON s.id = c.series_id WHERE c.id = ?').get(r.target_id);
        if (c) { link = `/doc/${r.target_id}`; label = `${c.title} – chương ${c.number}`; }
      } else if (r.target_type === 'comment') {
        const c = db.prepare('SELECT cm.body, u.username FROM comments cm JOIN users u ON u.id = cm.user_id WHERE cm.id = ?').get(r.target_id);
        if (c) label = `${c.username}: "${c.body.slice(0, 80)}"`;
      }
      return { ...r, link, label };
    });
  res.json({ items });
});
router.post('/reports/:id/resolve', (req, res) => {
  db.prepare("UPDATE reports SET status = 'done' WHERE id = ?").run(num(req.params.id));
  res.json({ ok: true });
});
router.get('/comments', (req, res) => {
  res.json({
    items: db.prepare(`SELECT cm.id, cm.body, cm.created_at, u.username, u.id AS uid, s.title, s.slug FROM comments cm
      JOIN users u ON u.id = cm.user_id JOIN series s ON s.id = cm.series_id ORDER BY cm.id DESC LIMIT 100`).all(),
  });
});

/* ---------- Hiệu năng / chống lag ---------- */
let sizeCache = { at: 0, v: null };
function dirSize(dir) {
  let total = 0; let files = 0;
  const walk = (d) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else { try { total += fs.statSync(p).size; files++; } catch {} }
    }
  };
  walk(dir);
  return { bytes: total, files };
}
function storage() {
  if (Date.now() - sizeCache.at > 60_000) {
    sizeCache = {
      at: Date.now(),
      v: {
        pages: dirSize(path.join(DATA_DIR, 'pages')),
        covers: dirSize(path.join(DATA_DIR, 'covers')),
        tmp: dirSize(path.join(DATA_DIR, 'tmp')),
        db: ['app.db', 'app.db-wal'].reduce((n, f) => { try { return n + fs.statSync(path.join(DATA_DIR, f)).size; } catch { return n; } }, 0),
      },
    };
  }
  return sizeCache.v;
}
router.get('/perf', (req, res) => {
  const mem = process.memoryUsage();
  let disk = null;
  try { const s = fs.statfsSync(DATA_DIR); disk = { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch {}
  res.json({
    uptime: Math.round((Date.now() - metrics.started) / 1000),
    node: process.version,
    memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external },
    loopDelay: metrics.loopDelay(),
    requests: metrics.requests, errors: metrics.errors,
    avgMs: metrics.requests ? Math.round((metrics.totalMs / metrics.requests) * 10) / 10 : 0,
    perMinute: metrics.perMinute,
    slow: metrics.slow,
    cache: { entries: cache.map.size, hits: cache.hits, misses: cache.misses },
    sessions: db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n,
    storage: storage(), disk,
  });
});
router.post('/perf/clear-cache', (req, res) => {
  cache.clear(); cache.hits = 0; cache.misses = 0;
  metrics.slow.length = 0; metrics.resetLoop();
  adminLog(req.user.id, 'perf', 'Xoá cache');
  res.json({ ok: true, message: 'Đã xoá cache và làm mới số liệu đo.' });
});
router.post('/perf/optimize-db', (req, res) => {
  const t = Date.now();
  db.exec('PRAGMA wal_checkpoint(TRUNCATE); ANALYZE; VACUUM; PRAGMA optimize;');
  sizeCache.at = 0;
  adminLog(req.user.id, 'perf', 'Tối ưu cơ sở dữ liệu');
  res.json({ ok: true, message: `Đã tối ưu cơ sở dữ liệu trong ${Date.now() - t} ms.` });
});
router.post('/perf/clean-sessions', (req, res) => {
  const r = db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  adminLog(req.user.id, 'perf', `Dọn ${r.changes} phiên hết hạn`);
  res.json({ ok: true, message: `Đã xoá ${r.changes} phiên đăng nhập hết hạn.` });
});
router.post('/perf/clean-files', (req, res) => {
  let removed = 0;
  const dirs = new Set(db.prepare('SELECT dir FROM chapters').all().map((r) => r.dir));
  for (const d of fs.readdirSync(path.join(DATA_DIR, 'pages'))) {
    if (!dirs.has(d)) { fs.rmSync(path.join(DATA_DIR, 'pages', d), { recursive: true, force: true }); removed++; }
  }
  const covers = new Set(db.prepare('SELECT cover FROM series WHERE cover IS NOT NULL').all().map((r) => r.cover));
  for (const f of fs.readdirSync(path.join(DATA_DIR, 'covers'))) {
    if (!covers.has(f)) { fs.rmSync(path.join(DATA_DIR, 'covers', f), { force: true }); removed++; }
  }
  const old = Date.now() - 3600_000;
  for (const f of fs.readdirSync(path.join(DATA_DIR, 'tmp'))) {
    const p = path.join(DATA_DIR, 'tmp', f);
    try { if (fs.statSync(p).mtimeMs < old) { fs.rmSync(p, { force: true }); removed++; } } catch {}
  }
  sizeCache.at = 0;
  adminLog(req.user.id, 'perf', `Dọn ${removed} file/thư mục rác`);
  res.json({ ok: true, message: `Đã dọn ${removed} file/thư mục ảnh không còn dùng.` });
});

/* ---------- Nhật ký admin ---------- */
router.get('/logs', (req, res) => {
  res.json({
    items: db.prepare('SELECT l.*, u.username FROM admin_logs l LEFT JOIN users u ON u.id = l.admin_id ORDER BY l.id DESC LIMIT 200').all(),
  });
});

module.exports = { router };
