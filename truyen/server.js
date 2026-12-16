'use strict';
/* Thiên Tông Truyện — website đọc & đăng truyện tranh (manga / manhua / manhwa).
 * Chạy: npm start  (mặc định cổng 3000, đổi bằng PORT; dữ liệu ở ./data, đổi bằng DATA_DIR) */
const path = require('path');
const express = require('express');
const compression = require('compression');
const { db, DATA_DIR, getSettings } = require('./src/db');
const { metrics, rateLimit, HttpError } = require('./src/util');
const auth = require('./src/auth');
const api = require('./src/api');
const admin = require('./src/admin');

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);          // sau proxy của Render: lấy đúng IP và biết là HTTPS
app.set('etag', 'strong');

/* Đo thời gian mỗi request (tab Hiệu năng của admin) */
app.use((req, res, next) => {
  const t = process.hrtime.bigint();
  res.on('finish', () => metrics.record(req.method, req.originalUrl, Number(process.hrtime.bigint() - t) / 1e6, res.statusCode));
  next();
});

/* Header bảo mật */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'");
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  next();
});

app.use(compression({ filter: (req, res) => !/^\/(img|covers)\//.test(req.path) && compression.filter(req, res) }));

app.get('/healthz', (req, res) => res.type('text').send('ok'));

/* Ảnh bìa: công khai, cache lâu (tên file ngẫu nhiên, đổi bìa = đổi tên) */
app.use('/covers', express.static(path.join(DATA_DIR, 'covers'), { maxAge: '30d', immutable: true, fallthrough: false }));

app.use(express.json({ limit: '100kb' }));
app.use(auth.loadUser);

/* Chống CSRF: request ghi dữ liệu phải đến từ chính website này */
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const src = req.headers.origin || req.headers.referer;
  if (src) {
    let host = null;
    try { host = new URL(src).host; } catch {}
    if (host !== req.headers.host) return res.status(403).json({ error: 'Yêu cầu không hợp lệ (sai nguồn gửi)' });
  }
  next();
});

/* Giới hạn chung theo IP: chống spam/flood làm lag server */
app.use(['/api', '/img'], (req, res, next) => {
  try { rateLimit('ip:' + req.ip, Number(process.env.RATE_PER_MIN) || 600, 60_000); next(); } catch (e) { next(e); }
});

/* Chế độ bảo trì: chỉ admin dùng được; người khác thấy thông báo */
const MAINT_ALLOW = new Set(['GET /api/site', 'GET /api/me', 'POST /api/auth/login', 'POST /api/auth/logout']);
app.use((req, res, next) => {
  if (getSettings().maintenance !== '1' || (req.user && req.user.role === 'admin')) return next();
  const isApi = req.path.startsWith('/api/') || req.path.startsWith('/img/');
  if (!isApi || MAINT_ALLOW.has(`${req.method} ${req.path}`)) return next();
  res.setHeader('Retry-After', '300');
  res.status(503).json({ error: getSettings().maintenance_msg, maintenance: true });
});

app.use('/api/auth', auth.router);
app.use('/api/admin', admin.router);
app.use('/api', api.router);
app.use('/img', api.imgRouter);
app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy' }));

/* Giao diện (SPA) */
const PUB = path.join(__dirname, 'public');
app.use(express.static(PUB, {
  maxAge: '1h',
  setHeaders: (res, p) => { if (p.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); },
}));
app.get('*', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUB, 'index.html'));
});

/* Xử lý lỗi chung */
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(new Date().toISOString(), req.method, req.originalUrl, err);
  if (res.headersSent) return;
  const msg = status >= 500 && !(err instanceof HttpError) ? 'Lỗi máy chủ, vui lòng thử lại' : err.message;
  res.status(status).json({ error: err.type === 'entity.too.large' ? 'Dữ liệu gửi lên quá lớn' : msg });
});

/* Dọn dẹp định kỳ: phiên hết hạn */
setInterval(() => {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}, 3600_000).unref();

auth.promoteEnvAdmins();

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Thiên Tông Truyện đang chạy: http://localhost:${PORT}  (dữ liệu: ${DATA_DIR})`);
});
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 15 * 60_000;   // tải chương nhiều ảnh có thể lâu

function shutdown() {
  server.close(() => { try { db.close(); } catch {} process.exit(0); });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

module.exports = app;
