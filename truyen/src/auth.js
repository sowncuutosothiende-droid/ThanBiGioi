'use strict';
const express = require('express');
const { db, getSettings, adminLog } = require('./db');
const { ah, fail, hashPassword, verifyPassword, randomToken, sha256, rateLimit, clean } = require('./util');

const COOKIE = 'tt_sid';
const SESSION_DAYS = 30;
const MAX_SESSIONS = 10;

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSessionCookie(req, res, token, maxAgeSec) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`);
}

/* Tự mở khoá tài khoản khi hết hạn khoá. Trả về true nếu tài khoản đang bị khoá. */
function isLocked(u) {
  if (!u.locked) return false;
  if (u.locked_until && u.locked_until <= Date.now()) {
    db.prepare('UPDATE users SET locked = 0, lock_reason = NULL, locked_until = NULL WHERE id = ?').run(u.id);
    u.locked = 0;
    return false;
  }
  return true;
}

function lockMessage(u) {
  const until = u.locked_until ? ` đến ${new Date(u.locked_until).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}` : ' vĩnh viễn';
  return `Tài khoản đã bị khoá${until}. Lý do: ${u.lock_reason || 'vi phạm quy định'}`;
}

/* Middleware: gắn req.user nếu cookie phiên hợp lệ. */
const findSession = db.prepare(`SELECT u.*, s.expires_at AS s_exp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`);
function loadUser(req, res, next) {
  req.user = null;
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token && token.length < 100) {
    const h = sha256(token);
    const row = findSession.get(h);
    if (row && row.s_exp > Date.now() && !isLocked(row)) {
      delete row.pass_hash; delete row.s_exp;
      req.user = row;
      req.sessionHash = h;
    } else if (row) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(h);
    }
  }
  next();
}

const requireUser = (req, res, next) => (req.user ? next() : next(Object.assign(new Error('Bạn cần đăng nhập'), { status: 401 })));
const requireAdmin = (req, res, next) => (req.user && req.user.role === 'admin' ? next() : next(Object.assign(new Error('Chỉ admin mới làm được việc này'), { status: 403 })));

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, username: u.username, role: u.role, coins: u.coins, createdAt: u.created_at };
}

function createSession(req, res, userId) {
  const token = randomToken();
  const now = Date.now();
  db.prepare('INSERT INTO sessions(token_hash, user_id, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(token), userId, now, now + SESSION_DAYS * 864e5, req.ip || '');
  // Giữ tối đa MAX_SESSIONS thiết bị, xoá phiên cũ nhất
  db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN
    (SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?)`).run(userId, userId, MAX_SESSIONS);
  db.prepare('UPDATE users SET last_login = ? WHERE id = ?').run(now, userId);
  setSessionCookie(req, res, token, SESSION_DAYS * 86400);
}

/* Đặt quyền admin cho các tên trong biến môi trường ADMIN_USERS (vd "sown,abc"). */
function promoteEnvAdmins() {
  const names = String(process.env.ADMIN_USERS || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const n of names) db.prepare("UPDATE users SET role = 'admin' WHERE username = ?").run(n);
}

const router = express.Router();

router.post('/register', ah(async (req, res) => {
  rateLimit('reg:' + req.ip, 5, 3600_000);
  if (getSettings().registration_open !== '1') fail(403, 'Website đang tạm đóng đăng ký.');
  const username = clean(req.body.username, 40);
  const password = String(req.body.password || '');
  if (!/^[A-Za-z0-9_.-]{3,20}$/.test(username)) fail(400, 'Tên đăng nhập 3–20 ký tự, chỉ gồm chữ không dấu, số, dấu _ . -');
  if (password.length < 6 || password.length > 72) fail(400, 'Mật khẩu phải dài 6–72 ký tự');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, 'Tên đăng nhập đã có người dùng');
  const noAdmin = !db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get();
  const role = noAdmin ? 'admin' : 'user';   // tài khoản đầu tiên tự thành admin
  const r = db.prepare('INSERT INTO users(username, pass_hash, role, created_at) VALUES (?, ?, ?, ?)')
    .run(username, hashPassword(password), role, Date.now());
  const id = Number(r.lastInsertRowid);
  if (role === 'admin') adminLog(id, 'auto_admin', `Tài khoản đầu tiên ${username} được đặt làm admin`);
  promoteEnvAdmins();
  createSession(req, res, id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
}));

router.post('/login', ah(async (req, res) => {
  rateLimit('login:' + req.ip, 20, 600_000);
  const username = clean(req.body.username, 40);
  const password = String(req.body.password || '');
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!u) fail(401, 'Sai tên đăng nhập hoặc mật khẩu');
  if (u.login_block_until > Date.now()) fail(429, 'Nhập sai quá nhiều lần, thử lại sau vài phút.');
  if (!verifyPassword(password, u.pass_hash)) {
    const n = u.failed_logins + 1;
    db.prepare('UPDATE users SET failed_logins = ?, login_block_until = ? WHERE id = ?')
      .run(n >= 5 ? 0 : n, n >= 5 ? Date.now() + 5 * 60_000 : 0, u.id);
    fail(401, 'Sai tên đăng nhập hoặc mật khẩu');
  }
  if (isLocked(u)) fail(403, lockMessage(u));
  db.prepare('UPDATE users SET failed_logins = 0, login_block_until = 0 WHERE id = ?').run(u.id);
  createSession(req, res, u.id);
  res.json({ user: publicUser(u) });
}));

router.post('/logout', (req, res) => {
  if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.sessionHash);
  setSessionCookie(req, res, '', 0);
  res.json({ ok: true });
});

router.post('/password', requireUser, ah(async (req, res) => {
  rateLimit('pw:' + req.user.id, 10, 600_000);
  const u = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(String(req.body.oldPassword || ''), u.pass_hash)) fail(400, 'Mật khẩu cũ không đúng');
  const pw = String(req.body.newPassword || '');
  if (pw.length < 6 || pw.length > 72) fail(400, 'Mật khẩu mới phải dài 6–72 ký tự');
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(pw), req.user.id);
  // Đăng xuất mọi thiết bị khác
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, req.sessionHash);
  res.json({ ok: true });
}));

module.exports = { router, loadUser, requireUser, requireAdmin, publicUser, promoteEnvAdmins, lockMessage };
