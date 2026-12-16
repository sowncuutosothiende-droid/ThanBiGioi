'use strict';
/* Cơ sở dữ liệu SQLite (node:sqlite, có sẵn trong Node >= 22.13, không cần build).
 * File: DATA_DIR/app.db, bật WAL để đọc/ghi song song mượt hơn. */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
for (const d of ['', 'covers', 'pages', 'tmp']) fs.mkdirSync(path.join(DATA_DIR, d), { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -20000;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',          -- user | admin
  coins INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  lock_reason TEXT,
  locked_until INTEGER,                        -- ms; NULL = vĩnh viễn
  failed_logins INTEGER NOT NULL DEFAULT 0,
  login_block_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_login INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS series (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  alt_title TEXT NOT NULL DEFAULT '',
  author TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'manhwa',         -- manga | manhua | manhwa
  status TEXT NOT NULL DEFAULT 'ongoing',      -- ongoing | completed | paused
  genres TEXT NOT NULL DEFAULT '',             -- ",action,romance,"
  description TEXT NOT NULL DEFAULT '',
  cover TEXT,
  search_text TEXT NOT NULL DEFAULT '',
  uploader_id INTEGER NOT NULL REFERENCES users(id),
  views INTEGER NOT NULL DEFAULT 0,
  follows INTEGER NOT NULL DEFAULT 0,
  chapter_count INTEGER NOT NULL DEFAULT 0,
  approved INTEGER NOT NULL DEFAULT 1,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL                  -- lúc có chương mới
);
CREATE INDEX IF NOT EXISTS idx_series_updated ON series(hidden, approved, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_series_views ON series(hidden, approved, views DESC);
CREATE INDEX IF NOT EXISTS idx_series_uploader ON series(uploader_id);

CREATE TABLE IF NOT EXISTS chapters (
  id INTEGER PRIMARY KEY,
  series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  number REAL NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0,            -- xu; 0 = miễn phí
  pages TEXT NOT NULL DEFAULT '[]',            -- JSON [{f,w,h}]
  dir TEXT NOT NULL,                           -- thư mục ảnh (ngẫu nhiên, khó đoán)
  views INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  uploader_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chapters_series ON chapters(series_id, number);

CREATE TABLE IF NOT EXISTS purchases (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  price INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, chapter_id)
);

CREATE TABLE IF NOT EXISTS follows (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, series_id)
);

CREATE TABLE IF NOT EXISTS history (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  chapter_id INTEGER NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, series_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY,
  series_id INTEGER NOT NULL REFERENCES series(id) ON DELETE CASCADE,
  chapter_id INTEGER REFERENCES chapters(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_series ON comments(series_id, chapter_id, id DESC);

CREATE TABLE IF NOT EXISTS topups (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  coins INTEGER NOT NULL,
  amount INTEGER NOT NULL,                     -- VND
  code TEXT NOT NULL UNIQUE,                   -- nội dung chuyển khoản
  status TEXT NOT NULL DEFAULT 'pending',      -- pending | approved | rejected
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  handled_by INTEGER,
  handled_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_topups_status ON topups(status, id DESC);

CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  balance INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id, id DESC);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,                   -- series | chapter | comment
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',         -- open | done
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_logs (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
`);

/* Cài đặt mặc định (admin sửa được trong trang quản trị). */
const DEFAULT_SETTINGS = {
  site_name: 'Thiên Tông Truyện',
  maintenance: '0',
  maintenance_msg: 'Website đang bảo trì, vui lòng quay lại sau ít phút.',
  announce: '',
  registration_open: '1',
  uploads_open: '1',
  require_approval: '0',     // truyện mới phải được admin duyệt
  uploader_share: '70',      // % số xu người đăng nhận khi có người mua chương
  coin_rate: '100',          // 1 xu = ? VND
  max_chapter_price: '500',
  bank_info: 'Ngân hàng: ...\nSố tài khoản: ...\nChủ tài khoản: ...',
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, v);

let settingsCache = null;
function getSettings() {
  if (!settingsCache) {
    settingsCache = {};
    for (const r of db.prepare('SELECT key, value FROM settings').all()) settingsCache[r.key] = r.value;
  }
  return settingsCache;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  settingsCache = null;
}

/* Gói nhiều câu lệnh thành 1 giao dịch: hoặc xong hết, hoặc không gì cả. */
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/* Cộng/trừ xu + ghi sổ giao dịch. Ném lỗi nếu không đủ xu. Gọi bên trong tx(). */
function addCoins(userId, delta, reason) {
  const u = db.prepare('SELECT coins FROM users WHERE id = ?').get(userId);
  if (!u) throw new Error('Không tìm thấy tài khoản');
  const balance = u.coins + delta;
  if (balance < 0) { const e = new Error('Không đủ xu'); e.status = 402; throw e; }
  db.prepare('UPDATE users SET coins = ? WHERE id = ?').run(balance, userId);
  db.prepare('INSERT INTO transactions(user_id, delta, balance, reason, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(userId, delta, balance, reason, Date.now());
  return balance;
}

function adminLog(adminId, action, detail) {
  db.prepare('INSERT INTO admin_logs(admin_id, action, detail, created_at) VALUES (?, ?, ?, ?)')
    .run(adminId || null, action, String(detail || '').slice(0, 500), Date.now());
}

module.exports = { db, DATA_DIR, getSettings, setSetting, tx, addCoins, adminLog };
