'use strict';
const path = require('path');
const express = require('express');
const multer = require('multer');
const { db, DATA_DIR, getSettings, tx, addCoins, adminLog } = require('./db');
const { ah, fail, clean, plain, slugify, rateLimit, cache, randomToken } = require('./util');
const { requireUser, publicUser } = require('./auth');
const img = require('./images');

const router = express.Router();

/* ---------- Hằng số ---------- */
const TYPES = { manga: 'Manga', manhua: 'Manhua', manhwa: 'Manhwa' };
const STATUSES = { ongoing: 'Đang ra', completed: 'Hoàn thành', paused: 'Tạm ngưng' };
const GENRE_NAMES = ['Hành động', 'Phiêu lưu', 'Hài hước', 'Kịch tính', 'Giả tưởng', 'Kinh dị', 'Lãng mạn',
  'Ngôn tình', 'Học đường', 'Đời thường', 'Siêu nhiên', 'Tu tiên', 'Huyền huyễn', 'Võ thuật', 'Xuyên không',
  'Trọng sinh', 'Chuyển sinh', 'Hệ thống', 'Mạt thế', 'Cổ đại', 'Trinh thám', 'Khoa học viễn tưởng',
  'Thể thao', 'Tâm lý', 'Bi kịch', 'Nấu ăn', 'Âm nhạc', 'Game', 'Harem', 'Shounen', 'Shoujo', 'Seinen', 'Josei'];
const GENRES = Object.fromEntries(GENRE_NAMES.map((n) => [slugify(n), n]));

const PAGE_SIZE = 24;

/* ---------- Tải file lên: lưu tạm ra đĩa (không giữ trong RAM) ---------- */
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(DATA_DIR, 'tmp'),
    filename: (req, file, cb) => cb(null, randomToken(12)),
  }),
  limits: { fileSize: 20 * 1024 * 1024, files: 300, fields: 30, fieldSize: 20000 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});
/* Bọc multer để dọn file tạm và báo lỗi tiếng Việt */
const withUpload = (mw) => (req, res, next) => mw(req, res, (err) => {
  if (!err) return next();
  img.cleanupTmp(req.files ? [].concat(...Object.values(req.files)) : req.file ? [req.file] : []);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Mỗi ảnh tối đa 20MB'
    : err.code === 'LIMIT_FILE_COUNT' ? 'Tối đa 300 ảnh mỗi lần tải' : 'Tải file thất bại: ' + err.message;
  next(Object.assign(new Error(msg), { status: 400 }));
});

/* ---------- Helper ---------- */
const isAdmin = (u) => !!u && u.role === 'admin';
const canManage = (s, u) => !!u && (u.role === 'admin' || s.uploader_id === u.id);
const canSee = (s, u) => (!s.hidden && s.approved) || canManage(s, u);
const coverUrl = (c) => (c ? `/covers/${c}` : '/no-cover.svg');

function parseGenres(str) {
  return String(str || '').split(',').filter((g) => GENRES[g]);
}
function genresFromInput(input) {
  const arr = Array.isArray(input) ? input : String(input || '').split(',');
  return [...new Set(arr.map((g) => String(g).trim()).filter((g) => GENRES[g]))].slice(0, 10);
}

function card(s) {
  return {
    id: s.id, slug: s.slug, title: s.title, type: s.type, status: s.status, cover: coverUrl(s.cover),
    views: s.views, follows: s.follows, chapters: s.chapter_count, updatedAt: s.updated_at,
    latest: s.latest_id ? { id: s.latest_id, number: s.latest_number } : null,
    hidden: !!s.hidden, approved: !!s.approved,
  };
}
const CARD_SELECT = `SELECT s.*,
  (SELECT id FROM chapters c WHERE c.series_id = s.id AND c.hidden = 0 ORDER BY c.number DESC LIMIT 1) AS latest_id,
  (SELECT number FROM chapters c WHERE c.series_id = s.id AND c.hidden = 0 ORDER BY c.number DESC LIMIT 1) AS latest_number
  FROM series s`;

function refreshSeriesCounts(seriesId) {
  db.prepare('UPDATE series SET chapter_count = (SELECT COUNT(*) FROM chapters WHERE series_id = ? AND hidden = 0) WHERE id = ?').run(seriesId, seriesId);
}
function uniqueSlug(title, exceptId) {
  const base = slugify(title);
  let slug = base;
  for (let i = 2; db.prepare('SELECT 1 FROM series WHERE slug = ? AND id != ?').get(slug, exceptId || 0); i++) slug = `${base}-${i}`;
  return slug;
}
function getSeriesOr404(id) {
  const s = db.prepare('SELECT * FROM series WHERE id = ?').get(Number(id));
  if (!s) fail(404, 'Không tìm thấy truyện');
  return s;
}
function getChapterOr404(id) {
  const c = db.prepare('SELECT * FROM chapters WHERE id = ?').get(Number(id));
  if (!c) fail(404, 'Không tìm thấy chương');
  return c;
}
function hasAccess(c, s, u) {
  if (c.price <= 0 || canManage(s, u)) return true;
  return !!u && !!db.prepare('SELECT 1 FROM purchases WHERE user_id = ? AND chapter_id = ?').get(u.id, c.id);
}

/* ---------- Thông tin chung ---------- */
router.get('/site', (req, res) => {
  const st = getSettings();
  const me = req.user ? publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) : null;
  res.json({
    name: st.site_name, announce: st.announce,
    maintenance: st.maintenance === '1', maintenanceMsg: st.maintenance_msg,
    registrationOpen: st.registration_open === '1', uploadsOpen: st.uploads_open === '1',
    requireApproval: st.require_approval === '1', coinRate: Number(st.coin_rate),
    maxChapterPrice: Number(st.max_chapter_price), uploaderShare: Number(st.uploader_share),
    types: TYPES, statuses: STATUSES, genres: GENRES, me,
  });
});

/* ---------- Danh sách truyện ---------- */
function listSeries({ q, type, genre, status, sort, page }) {
  const where = ['s.hidden = 0', 's.approved = 1'];
  const args = [];
  if (q) { where.push('s.search_text LIKE ?'); args.push(`%${plain(q).replace(/[%_]/g, '')}%`); }
  if (TYPES[type]) { where.push('s.type = ?'); args.push(type); }
  if (STATUSES[status]) { where.push('s.status = ?'); args.push(status); }
  if (GENRES[genre]) { where.push('s.genres LIKE ?'); args.push(`%,${genre},%`); }
  const order = { popular: 's.views DESC', follows: 's.follows DESC', new: 's.created_at DESC', az: 's.title COLLATE NOCASE ASC' }[sort] || 's.updated_at DESC';
  const p = Math.max(1, Math.min(1000, Number(page) || 1));
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) AS n FROM series s WHERE ${w}`).get(...args).n;
  const items = db.prepare(`${CARD_SELECT} WHERE ${w} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, PAGE_SIZE, (p - 1) * PAGE_SIZE).map(card);
  return { items, total, page: p, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

router.get('/series', (req, res) => {
  const q = { q: clean(req.query.q, 80), type: req.query.type, genre: req.query.genre, status: req.query.status, sort: req.query.sort, page: req.query.page };
  res.json(cache.get('list:' + JSON.stringify(q), 20_000, () => listSeries(q)));
});

router.get('/home', (req, res) => {
  res.json(cache.get('home', 20_000, () => ({
    latest: listSeries({ sort: 'latest' }).items,
    popular: db.prepare(`${CARD_SELECT} WHERE s.hidden = 0 AND s.approved = 1 ORDER BY s.views DESC LIMIT 10`).all().map(card),
    newest: db.prepare(`${CARD_SELECT} WHERE s.hidden = 0 AND s.approved = 1 ORDER BY s.created_at DESC LIMIT 12`).all().map(card),
  })));
});

/* ---------- Chi tiết truyện ---------- */
router.get('/title/:slug', (req, res) => {
  const s = db.prepare('SELECT * FROM series WHERE slug = ?').get(String(req.params.slug));
  if (!s || !canSee(s, req.user)) fail(404, 'Không tìm thấy truyện');
  const u = req.user;
  const manage = canManage(s, u);
  const chapters = db.prepare(`SELECT id, number, title, price, views, hidden, created_at FROM chapters
    WHERE series_id = ? ${manage ? '' : 'AND hidden = 0'} ORDER BY number DESC`).all(s.id);
  const bought = u ? new Set(db.prepare(`SELECT p.chapter_id FROM purchases p JOIN chapters c ON c.id = p.chapter_id
    WHERE p.user_id = ? AND c.series_id = ?`).all(u.id, s.id).map((r) => r.chapter_id)) : new Set();
  const uploader = db.prepare('SELECT id, username FROM users WHERE id = ?').get(s.uploader_id);
  const followed = u ? !!db.prepare('SELECT 1 FROM follows WHERE user_id = ? AND series_id = ?').get(u.id, s.id) : false;
  const hist = u ? db.prepare('SELECT chapter_id FROM history WHERE user_id = ? AND series_id = ?').get(u.id, s.id) : null;
  res.json({
    series: {
      ...card(s), altTitle: s.alt_title, author: s.author, description: s.description,
      genres: parseGenres(s.genres), uploader, createdAt: s.created_at,
    },
    chapters: chapters.map((c) => ({
      id: c.id, number: c.number, title: c.title, price: c.price, views: c.views, hidden: !!c.hidden, createdAt: c.created_at,
      unlocked: c.price <= 0 || manage || bought.has(c.id),
    })),
    followed, canManage: manage, lastRead: hist ? hist.chapter_id : null,
  });
});

/* ---------- Đăng / sửa / xoá truyện ---------- */
function readSeriesFields(body) {
  const title = clean(body.title, 150);
  if (title.length < 1) fail(400, 'Bạn chưa nhập tên truyện');
  const type = TYPES[body.type] ? body.type : 'manhwa';
  const status = STATUSES[body.status] ? body.status : 'ongoing';
  const alt = clean(body.altTitle, 300);
  const author = clean(body.author, 100);
  const desc = clean(body.description, 5000);
  const genres = genresFromInput(body.genres);
  return { title, type, status, alt, author, desc, genres: genres.length ? `,${genres.join(',')},` : '', search: plain(`${title} ${alt} ${author}`) };
}

router.post('/series', requireUser, withUpload(upload.single('cover')), ah(async (req, res) => {
  try {
    const st = getSettings();
    if (st.uploads_open !== '1' && !isAdmin(req.user)) fail(403, 'Admin đang tạm khoá chức năng đăng truyện');
    rateLimit('newseries:' + req.user.id, 10, 3600_000);
    const f = readSeriesFields(req.body);
    const cover = req.file ? await img.processCover(req.file.path) : null;
    const now = Date.now();
    const approved = st.require_approval === '1' && !isAdmin(req.user) ? 0 : 1;
    const r = db.prepare(`INSERT INTO series(slug, title, alt_title, author, type, status, genres, description, cover, search_text,
      uploader_id, approved, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uniqueSlug(f.title), f.title, f.alt, f.author, f.type, f.status, f.genres, f.desc, cover, f.search, req.user.id, approved, now, now);
    cache.clear();
    const s = db.prepare('SELECT * FROM series WHERE id = ?').get(Number(r.lastInsertRowid));
    res.json({ series: card(s), pending: !approved });
  } finally { img.cleanupTmp(req.file ? [req.file] : []); }
}));

router.get('/series/:id/manage', requireUser, (req, res) => {
  const s = getSeriesOr404(req.params.id);
  if (!canManage(s, req.user)) fail(403, 'Bạn không có quyền sửa truyện này');
  const chapters = db.prepare('SELECT id, number, title, price, views, hidden, created_at, json_array_length(pages) AS pages FROM chapters WHERE series_id = ? ORDER BY number DESC').all(s.id);
  res.json({
    series: { ...card(s), altTitle: s.alt_title, author: s.author, description: s.description, genres: parseGenres(s.genres) },
    chapters: chapters.map((c) => ({ ...c, hidden: !!c.hidden, createdAt: c.created_at })),
  });
});

router.put('/series/:id', requireUser, withUpload(upload.single('cover')), ah(async (req, res) => {
  try {
    const s = getSeriesOr404(req.params.id);
    if (!canManage(s, req.user)) fail(403, 'Bạn không có quyền sửa truyện này');
    const f = readSeriesFields(req.body);
    let cover = s.cover;
    if (req.file) { cover = await img.processCover(req.file.path); img.removeCover(s.cover); }
    const slug = f.title !== s.title ? uniqueSlug(f.title, s.id) : s.slug;
    db.prepare(`UPDATE series SET slug = ?, title = ?, alt_title = ?, author = ?, type = ?, status = ?, genres = ?, description = ?,
      cover = ?, search_text = ? WHERE id = ?`).run(slug, f.title, f.alt, f.author, f.type, f.status, f.genres, f.desc, cover, f.search, s.id);
    cache.clear();
    res.json({ series: card(db.prepare('SELECT * FROM series WHERE id = ?').get(s.id)) });
  } finally { img.cleanupTmp(req.file ? [req.file] : []); }
}));

router.delete('/series/:id', requireUser, (req, res) => {
  const s = getSeriesOr404(req.params.id);
  if (!canManage(s, req.user)) fail(403, 'Bạn không có quyền xoá truyện này');
  const dirs = db.prepare('SELECT dir FROM chapters WHERE series_id = ?').all(s.id).map((r) => r.dir);
  db.prepare('DELETE FROM series WHERE id = ?').run(s.id);
  dirs.forEach(img.removeChapterDir);
  img.removeCover(s.cover);
  if (isAdmin(req.user) && s.uploader_id !== req.user.id) adminLog(req.user.id, 'delete_series', `#${s.id} ${s.title}`);
  cache.clear();
  res.json({ ok: true });
});

router.post('/series/:id/follow', requireUser, (req, res) => {
  const s = getSeriesOr404(req.params.id);
  if (!canSee(s, req.user)) fail(404, 'Không tìm thấy truyện');
  const has = db.prepare('SELECT 1 FROM follows WHERE user_id = ? AND series_id = ?').get(req.user.id, s.id);
  tx(() => {
    if (has) db.prepare('DELETE FROM follows WHERE user_id = ? AND series_id = ?').run(req.user.id, s.id);
    else db.prepare('INSERT INTO follows(user_id, series_id, created_at) VALUES (?, ?, ?)').run(req.user.id, s.id, Date.now());
    db.prepare('UPDATE series SET follows = (SELECT COUNT(*) FROM follows WHERE series_id = ?) WHERE id = ?').run(s.id, s.id);
  });
  res.json({ followed: !has, follows: db.prepare('SELECT follows FROM series WHERE id = ?').get(s.id).follows });
});

/* ---------- Chương ---------- */
function readChapterFields(body, st) {
  const number = Math.round(Number(body.number) * 100) / 100;
  if (!Number.isFinite(number) || number < 0 || number > 100000) fail(400, 'Số chương không hợp lệ');
  const price = Math.floor(Number(body.price) || 0);
  const max = Number(st.max_chapter_price) || 0;
  if (price < 0 || price > max) fail(400, `Giá chương phải từ 0 đến ${max} xu`);
  return { number, price, title: clean(body.title, 150) };
}

router.post('/series/:id/chapters', requireUser, withUpload(upload.array('pages', 300)), ah(async (req, res) => {
  const files = req.files || [];
  let dir = null;
  try {
    const st = getSettings();
    if (st.uploads_open !== '1' && !isAdmin(req.user)) fail(403, 'Admin đang tạm khoá chức năng đăng truyện');
    const s = getSeriesOr404(req.params.id);
    if (!canManage(s, req.user)) fail(403, 'Bạn không có quyền đăng chương cho truyện này');
    rateLimit('newchap:' + req.user.id, 120, 3600_000);
    const f = readChapterFields(req.body, st);
    if (!files.length) fail(400, 'Bạn chưa chọn ảnh nào');
    if (db.prepare('SELECT 1 FROM chapters WHERE series_id = ? AND number = ?').get(s.id, f.number)) fail(409, `Chương ${f.number} đã tồn tại`);
    // Thứ tự ảnh: theo thứ tự client gửi (client đã sắp xếp tự nhiên theo tên file)
    dir = `${s.id}-${randomToken(12)}`;
    const pages = await img.processPages(files.map((x) => x.path), dir);
    const now = Date.now();
    const id = tx(() => {
      if (db.prepare('SELECT 1 FROM chapters WHERE series_id = ? AND number = ?').get(s.id, f.number)) fail(409, `Chương ${f.number} đã tồn tại`);
      const r = db.prepare(`INSERT INTO chapters(series_id, number, title, price, pages, dir, uploader_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(s.id, f.number, f.title, f.price, JSON.stringify(pages), dir, req.user.id, now);
      db.prepare('UPDATE series SET updated_at = ? WHERE id = ?').run(now, s.id);
      refreshSeriesCounts(s.id);
      return Number(r.lastInsertRowid);
    });
    dir = null;
    cache.clear();
    res.json({ id, pages: pages.length });
  } finally {
    img.cleanupTmp(files);
    if (dir) img.removeChapterDir(dir);   // lỗi giữa chừng: xoá ảnh đã xử lý
  }
}));

router.put('/chapters/:id', requireUser, (req, res) => {
  const c = getChapterOr404(req.params.id);
  const s = getSeriesOr404(c.series_id);
  if (!canManage(s, req.user)) fail(403, 'Bạn không có quyền sửa chương này');
  const f = readChapterFields({ number: req.body.number ?? c.number, price: req.body.price ?? c.price, title: req.body.title ?? c.title }, getSettings());
  if (f.number !== c.number && db.prepare('SELECT 1 FROM chapters WHERE series_id = ? AND number = ? AND id != ?').get(s.id, f.number, c.id)) fail(409, `Chương ${f.number} đã tồn tại`);
  const hidden = req.body.hidden === undefined ? c.hidden : (req.body.hidden ? 1 : 0);
  db.prepare('UPDATE chapters SET number = ?, title = ?, price = ?, hidden = ? WHERE id = ?').run(f.number, f.title, f.price, hidden, c.id);
  refreshSeriesCounts(s.id);
  cache.clear();
  res.json({ ok: true });
});

router.delete('/chapters/:id', requireUser, (req, res) => {
  const c = getChapterOr404(req.params.id);
  const s = getSeriesOr404(c.series_id);
  if (!canManage(s, req.user)) fail(403, 'Bạn không có quyền xoá chương này');
  if (!isAdmin(req.user) && db.prepare('SELECT 1 FROM purchases WHERE chapter_id = ?').get(c.id)) {
    fail(409, 'Chương này đã có người mua nên không thể xoá (chỉ có thể ẩn). Liên hệ admin nếu cần.');
  }
  db.prepare('DELETE FROM chapters WHERE id = ?').run(c.id);
  img.removeChapterDir(c.dir);
  refreshSeriesCounts(s.id);
  cache.clear();
  res.json({ ok: true });
});

/* Đếm lượt xem: mỗi người/IP chỉ tính 1 lần mỗi giờ */
const seen = new Set();
setInterval(() => seen.clear(), 3600_000).unref();

router.get('/chapters/:id', (req, res) => {
  const c = getChapterOr404(req.params.id);
  const s = getSeriesOr404(c.series_id);
  const u = req.user;
  if (!canSee(s, u) || (c.hidden && !canManage(s, u))) fail(404, 'Không tìm thấy chương');
  const vis = canManage(s, u) ? '' : 'AND hidden = 0';
  const list = db.prepare(`SELECT id, number, title, price FROM chapters WHERE series_id = ? ${vis} ORDER BY number ASC`).all(s.id);
  const i = list.findIndex((x) => x.id === c.id);
  const unlocked = hasAccess(c, s, u);

  const key = `${c.id}:${u ? 'u' + u.id : req.ip}`;
  if (!seen.has(key)) {
    seen.add(key);
    db.prepare('UPDATE chapters SET views = views + 1 WHERE id = ?').run(c.id);
    db.prepare('UPDATE series SET views = views + 1 WHERE id = ?').run(s.id);
  }
  if (u && unlocked) {
    db.prepare(`INSERT INTO history(user_id, series_id, chapter_id, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id, series_id) DO UPDATE SET chapter_id = excluded.chapter_id, updated_at = excluded.updated_at`).run(u.id, s.id, c.id, Date.now());
  }
  const pages = unlocked ? JSON.parse(c.pages).map((p) => ({ url: `/img/${c.id}/${p.f}`, w: p.w, h: p.h })) : [];
  res.json({
    chapter: { id: c.id, number: c.number, title: c.title, price: c.price, hidden: !!c.hidden, createdAt: c.created_at, views: c.views },
    series: { id: s.id, slug: s.slug, title: s.title, type: s.type },
    unlocked, pages,
    prev: i > 0 ? list[i - 1].id : null,
    next: i >= 0 && i < list.length - 1 ? list[i + 1].id : null,
    list: list.map((x) => ({ id: x.id, number: x.number, title: x.title, price: x.price })),
    coins: u ? db.prepare('SELECT coins FROM users WHERE id = ?').get(u.id).coins : null,
  });
});

/* Mua chương: trừ xu người đọc, cộng % cho người đăng (giao dịch nguyên tử). */
router.post('/chapters/:id/buy', requireUser, (req, res) => {
  rateLimit('buy:' + req.user.id, 60, 60_000);
  const c = getChapterOr404(req.params.id);
  const s = getSeriesOr404(c.series_id);
  if (!canSee(s, req.user) || c.hidden) fail(404, 'Không tìm thấy chương');
  if (hasAccess(c, s, req.user)) return res.json({ ok: true, already: true, coins: db.prepare('SELECT coins FROM users WHERE id = ?').get(req.user.id).coins });
  const share = Math.min(100, Math.max(0, Number(getSettings().uploader_share) || 0));
  const coins = tx(() => {
    const left = addCoins(req.user.id, -c.price, `Mua chương ${c.number} - ${s.title}`);
    db.prepare('INSERT INTO purchases(user_id, chapter_id, price, created_at) VALUES (?, ?, ?, ?)').run(req.user.id, c.id, c.price, Date.now());
    const earn = Math.floor((c.price * share) / 100);
    if (earn > 0 && s.uploader_id !== req.user.id) addCoins(s.uploader_id, earn, `Doanh thu: ${req.user.username} mua chương ${c.number} - ${s.title}`);
    return left;
  });
  res.json({ ok: true, coins });
});

/* Ảnh trang truyện: kiểm tra quyền trước khi gửi (chương trả phí không lộ ảnh). */
const imgRouter = express.Router();
imgRouter.get('/:chapterId/:file', (req, res, next) => {
  const file = String(req.params.file);
  if (!/^[0-9]{3,}-[A-Za-z0-9_-]+\.webp$/.test(file)) return res.status(404).end();
  const c = db.prepare('SELECT id, series_id, price, hidden, dir FROM chapters WHERE id = ?').get(Number(req.params.chapterId));
  if (!c) return res.status(404).end();
  const s = db.prepare('SELECT id, uploader_id, hidden, approved FROM series WHERE id = ?').get(c.series_id);
  const manage = canManage(s, req.user);
  if ((!canSee(s, req.user) || c.hidden) && !manage) return res.status(404).end();
  if (!hasAccess(c, s, req.user)) return res.status(402).end();
  const pub = c.price <= 0 && !c.hidden && !s.hidden && s.approved;
  res.setHeader('Cache-Control', pub ? 'public, max-age=2592000, immutable' : 'private, max-age=86400');
  res.sendFile(path.join(DATA_DIR, 'pages', c.dir, file), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});

/* ---------- Bình luận ---------- */
router.get('/comments', (req, res) => {
  const seriesId = Number(req.query.series);
  const chapterId = req.query.chapter ? Number(req.query.chapter) : null;
  const s = getSeriesOr404(seriesId);
  if (!canSee(s, req.user)) fail(404, 'Không tìm thấy truyện');
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const rows = db.prepare(`SELECT cm.id, cm.body, cm.created_at, cm.chapter_id, u.id AS uid, u.username, u.role,
    ch.number AS chapter_number FROM comments cm JOIN users u ON u.id = cm.user_id LEFT JOIN chapters ch ON ch.id = cm.chapter_id
    WHERE cm.series_id = ? ${chapterId ? 'AND cm.chapter_id = ?' : ''} AND cm.id < ? ORDER BY cm.id DESC LIMIT 20`)
    .all(...[s.id, ...(chapterId ? [chapterId] : []), before]);
  res.json({
    items: rows.map((r) => ({
      id: r.id, body: r.body, createdAt: r.created_at, chapterId: r.chapter_id, chapterNumber: r.chapter_number,
      user: { id: r.uid, username: r.username, role: r.role },
      canDelete: !!req.user && (req.user.id === r.uid || isAdmin(req.user)),
    })),
    more: rows.length === 20,
  });
});

router.post('/comments', requireUser, (req, res) => {
  rateLimit('cmt:' + req.user.id, 8, 60_000);
  const s = getSeriesOr404(req.body.seriesId);
  if (!canSee(s, req.user)) fail(404, 'Không tìm thấy truyện');
  let chapterId = null;
  if (req.body.chapterId) {
    const c = getChapterOr404(req.body.chapterId);
    if (c.series_id !== s.id) fail(400, 'Chương không thuộc truyện này');
    chapterId = c.id;
  }
  const body = clean(req.body.body, 1000);
  if (body.length < 2) fail(400, 'Bình luận quá ngắn');
  db.prepare('INSERT INTO comments(series_id, chapter_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').run(s.id, chapterId, req.user.id, body, Date.now());
  res.json({ ok: true });
});

router.delete('/comments/:id', requireUser, (req, res) => {
  const cm = db.prepare('SELECT * FROM comments WHERE id = ?').get(Number(req.params.id));
  if (!cm) fail(404, 'Không tìm thấy bình luận');
  if (cm.user_id !== req.user.id && !isAdmin(req.user)) fail(403, 'Bạn không thể xoá bình luận này');
  db.prepare('DELETE FROM comments WHERE id = ?').run(cm.id);
  res.json({ ok: true });
});

/* ---------- Báo cáo vi phạm ---------- */
router.post('/reports', requireUser, (req, res) => {
  rateLimit('report:' + req.user.id, 10, 3600_000);
  const type = ['series', 'chapter', 'comment'].includes(req.body.type) ? req.body.type : fail(400, 'Loại báo cáo không hợp lệ');
  const reason = clean(req.body.reason, 500);
  if (reason.length < 3) fail(400, 'Hãy ghi rõ lý do');
  db.prepare('INSERT INTO reports(user_id, target_type, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(req.user.id, type, Number(req.body.id) || 0, reason, Date.now());
  res.json({ ok: true });
});

/* ---------- Tài khoản của tôi ---------- */
router.get('/me', (req, res) => {
  res.json({ user: req.user ? publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) : null });
});

router.get('/me/library', requireUser, (req, res) => {
  const u = req.user.id;
  const follows = db.prepare(`${CARD_SELECT} JOIN follows f ON f.series_id = s.id WHERE f.user_id = ? AND s.hidden = 0 ORDER BY s.updated_at DESC LIMIT 200`).all(u).map(card);
  const history = db.prepare(`SELECT h.updated_at, c.id AS cid, c.number, s.* FROM history h JOIN series s ON s.id = h.series_id
    JOIN chapters c ON c.id = h.chapter_id WHERE h.user_id = ? AND s.hidden = 0 ORDER BY h.updated_at DESC LIMIT 100`).all(u)
    .map((r) => ({ ...card(r), readChapter: { id: r.cid, number: r.number }, readAt: r.updated_at }));
  res.json({ follows, history });
});

router.get('/me/series', requireUser, (req, res) => {
  res.json({ items: db.prepare(`${CARD_SELECT} WHERE s.uploader_id = ? ORDER BY s.updated_at DESC`).all(req.user.id).map(card) });
});

router.get('/me/wallet', requireUser, (req, res) => {
  const u = req.user.id;
  res.json({
    coins: db.prepare('SELECT coins FROM users WHERE id = ?').get(u).coins,
    transactions: db.prepare('SELECT delta, balance, reason, created_at FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 100').all(u),
    topups: db.prepare('SELECT id, coins, amount, code, status, note, created_at FROM topups WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(u),
    purchases: db.prepare(`SELECT p.price, p.created_at, c.id AS chapterId, c.number, s.title, s.slug FROM purchases p
      JOIN chapters c ON c.id = p.chapter_id JOIN series s ON s.id = c.series_id WHERE p.user_id = ? ORDER BY p.created_at DESC LIMIT 100`).all(u),
  });
});

/* ---------- Nạp xu (chuyển khoản, admin duyệt) ---------- */
router.get('/topup-info', (req, res) => {
  const st = getSettings();
  res.json({ bankInfo: st.bank_info, coinRate: Number(st.coin_rate), packs: [50, 100, 200, 500, 1000, 2000] });
});

router.post('/topups', requireUser, (req, res) => {
  rateLimit('topup:' + req.user.id, 10, 3600_000);
  const coins = Math.floor(Number(req.body.coins));
  if (!(coins >= 10 && coins <= 1_000_000)) fail(400, 'Số xu phải từ 10 đến 1.000.000');
  const pending = db.prepare("SELECT COUNT(*) AS n FROM topups WHERE user_id = ? AND status = 'pending'").get(req.user.id).n;
  if (pending >= 3) fail(429, 'Bạn đang có 3 yêu cầu chờ duyệt, hãy đợi admin xử lý.');
  const rate = Number(getSettings().coin_rate) || 100;
  let code;
  do { code = 'TT' + req.user.id + randomToken(4).replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4); }
  while (db.prepare('SELECT 1 FROM topups WHERE code = ?').get(code));
  const note = clean(req.body.note, 200);
  db.prepare('INSERT INTO topups(user_id, coins, amount, code, note, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(req.user.id, coins, coins * rate, code, note, Date.now());
  res.json({ code, coins, amount: coins * rate, bankInfo: getSettings().bank_info });
});

module.exports = { router, imgRouter, TYPES, STATUSES, GENRES, card, CARD_SELECT };
