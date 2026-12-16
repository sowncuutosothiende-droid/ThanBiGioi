'use strict';
/* Kiểm thử toàn bộ luồng chính trên một server thật (dữ liệu tạm, tự xoá).
 * Chạy: npm test */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const sharp = require('sharp');
const assert = require('assert/strict');

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-test-'));
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;

class Client {
  constructor(name) { this.name = name; this.cookie = ''; }
  async req(method, url, body, { form, raw } = {}) {
    const headers = { Cookie: this.cookie, Origin: BASE };
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers, body: payload });
    const sc = res.headers.get('set-cookie');
    if (sc) this.cookie = sc.split(';')[0];
    if (raw) return res;
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
  get(u) { return this.req('GET', u); }
  post(u, b) { return this.req('POST', u, b ?? {}); }
  put(u, b) { return this.req('PUT', u, b); }
  del(u) { return this.req('DELETE', u); }
}

const png = (w, h, color) => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
const ok = (r, msg) => { assert.ok(r.status >= 200 && r.status < 300, `${msg}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const step = (s) => console.log('  ✔', s);

(async () => {
  const srv = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  let exitCode = 1;
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/healthz'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }

    const admin = new Client('admin'); const bob = new Client('bob'); const anon = new Client('anon');

    // --- Đăng ký / đăng nhập ---
    const a = ok(await admin.post('/api/auth/register', { username: 'sown', password: 'matkhau123' }), 'register admin');
    assert.equal(a.user.role, 'admin'); step('tài khoản đầu tiên tự thành admin');
    const b = ok(await bob.post('/api/auth/register', { username: 'bob', password: 'bobpass1' }), 'register bob');
    assert.equal(b.user.role, 'user'); step('tài khoản sau là thành viên thường');
    assert.equal((await anon.post('/api/auth/register', { username: 'bob', password: 'xxxxxx' })).status, 409); step('trùng tên bị chặn');
    assert.equal((await anon.post('/api/auth/login', { username: 'bob', password: 'sai' })).status, 401); step('sai mật khẩu bị chặn');
    assert.equal((await new Client().req('POST', '/api/auth/login', { username: 'bob', password: 'bobpass1' }).then((r) => r)).status, 200);
    const csrf = await fetch(BASE + '/api/comments', { method: 'POST', headers: { Origin: 'https://evil.example', Cookie: bob.cookie, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(csrf.status, 403); step('chặn request từ website lạ (CSRF)');

    // --- Đăng truyện ---
    const fd = new FormData();
    fd.set('title', 'Thiên Tông Ký'); fd.set('type', 'manhua'); fd.set('genres', 'tu-tien,hanh-dong,khong-ton-tai');
    fd.set('description', 'Truyện thử nghiệm'); fd.set('author', 'Tác Giả A');
    fd.set('cover', new Blob([await png(800, 1200, '#2a9d8f')], { type: 'image/png' }), 'cover.png');
    const s = ok(await bob.req('POST', '/api/series', undefined, { form: fd }), 'create series').series;
    assert.equal(s.slug, 'thien-tong-ky'); step('bob đăng truyện, slug tiếng Việt: ' + s.slug);
    const cov = await anon.req('GET', s.cover, undefined, { raw: true });
    assert.equal(cov.headers.get('content-type'), 'image/webp'); step('ảnh bìa được nén sang WebP');

    // Chương miễn phí: 3 ảnh, 1 ảnh dải dài 800x9000 -> bị cắt
    const ch = new FormData();
    ch.set('number', '1'); ch.set('title', 'Khởi đầu'); ch.set('price', '0');
    ch.append('pages', new Blob([await png(800, 1100, '#e76f51')], { type: 'image/png' }), '1.png');
    ch.append('pages', new Blob([await png(800, 9000, '#264653')], { type: 'image/png' }), '2.png');
    ch.append('pages', new Blob([await png(1600, 2000, '#f4a261')], { type: 'image/png' }), '3.png');
    const c1 = ok(await bob.req('POST', `/api/series/${s.id}/chapters`, undefined, { form: ch }), 'chapter 1');
    assert.equal(c1.pages, 5); step(`chương 1: 3 ảnh -> ${c1.pages} trang (dải dài 9000px được cắt làm 3)`);
    const dup = new FormData(); dup.set('number', '1'); dup.append('pages', new Blob([await png(10, 10, '#000')], { type: 'image/png' }), 'x.png');
    assert.equal((await bob.req('POST', `/api/series/${s.id}/chapters`, undefined, { form: dup })).status, 409); step('trùng số chương bị chặn');
    const bad = new FormData(); bad.set('number', '9'); bad.append('pages', new Blob([Buffer.from('khong phai anh')], { type: 'image/png' }), 'x.png');
    assert.equal((await bob.req('POST', `/api/series/${s.id}/chapters`, undefined, { form: bad })).status, 400); step('file giả ảnh bị từ chối');

    // Chương trả phí
    const ch2 = new FormData(); ch2.set('number', '2'); ch2.set('price', '30');
    ch2.append('pages', new Blob([await png(700, 1000, '#8ecae6')], { type: 'image/png' }), 'a.png');
    const c2 = ok(await bob.req('POST', `/api/series/${s.id}/chapters`, undefined, { form: ch2 }), 'chapter 2');

    // --- Đọc ---
    const home = ok(await anon.get('/api/home'), 'home');
    assert.equal(home.latest[0].latest.number, 2); step('trang chủ hiện truyện mới cập nhật');
    const found = ok(await anon.get('/api/series?q=thien tong'), 'search');
    assert.equal(found.total, 1); step('tìm không dấu "thien tong" ra "Thiên Tông Ký"');
    assert.equal(ok(await anon.get('/api/series?genre=tu-tien'), 'genre').total, 1); step('lọc theo thể loại');
    const r1 = ok(await anon.get(`/api/chapters/${c1.id}`), 'read 1');
    assert.equal(r1.pages.length, 5); assert.equal(r1.next, c2.id);
    const pg = await anon.req('GET', r1.pages[0].url, undefined, { raw: true });
    assert.equal(pg.status, 200); assert.match(pg.headers.get('cache-control'), /public/); step('đọc chương miễn phí, ảnh cache công khai');
    const r2 = ok(await anon.get(`/api/chapters/${c2.id}`), 'read 2 anon');
    assert.equal(r2.unlocked, false); assert.equal(r2.pages.length, 0); step('chương trả phí bị khoá với khách');

    // --- Nạp xu + mua chương ---
    const carol = new Client('carol');
    ok(await carol.post('/api/auth/register', { username: 'carol', password: 'carol123' }), 'register carol');
    const secretImg = `/img/${c2.id}/` + (await bob.get(`/api/chapters/${c2.id}`)).data.pages[0].url.split('/').pop();
    assert.equal((await carol.req('GET', secretImg, undefined, { raw: true })).status, 402); step('không đoán được link ảnh chương trả phí (402)');
    assert.equal((await carol.post(`/api/chapters/${c2.id}/buy`)).status, 402); step('không đủ xu thì không mua được');
    const tp = ok(await carol.post('/api/topups', { coins: 100 }), 'topup');
    assert.equal(tp.amount, 10000); step(`tạo yêu cầu nạp: mã ${tp.code}, ${tp.amount}đ`);
    assert.equal((await carol.get('/api/admin/topups')).status, 403); step('thành viên thường không vào được admin');
    const list = ok(await admin.get('/api/admin/topups?status=pending'), 'admin topups');
    ok(await admin.post(`/api/admin/topups/${list.items[0].id}/approve`), 'approve');
    assert.equal((await admin.post(`/api/admin/topups/${list.items[0].id}/approve`)).status, 409); step('admin duyệt nạp, duyệt lần 2 bị chặn (không cộng trùng)');
    const buy = ok(await carol.post(`/api/chapters/${c2.id}/buy`), 'buy');
    assert.equal(buy.coins, 70);
    assert.equal(ok(await carol.get(`/api/chapters/${c2.id}`), 'read 2').unlocked, true);
    assert.equal((await carol.req('GET', secretImg, undefined, { raw: true })).status, 200); step('carol mua chương 30 xu, còn 70 xu, xem được ảnh');
    assert.equal(ok(await bob.get('/api/me'), 'me').user.coins, 21); step('bob (người đăng) nhận 70% = 21 xu');
    assert.equal(ok(await carol.post(`/api/chapters/${c2.id}/buy`), 'rebuy').already, true); step('mua lại không bị trừ xu lần 2');
    assert.equal((await bob.del(`/api/chapters/${c2.id}`)).status, 409); step('người đăng không xoá được chương đã có người mua');

    // --- Theo dõi, bình luận, báo cáo ---
    assert.equal(ok(await carol.post(`/api/series/${s.id}/follow`), 'follow').followed, true);
    ok(await carol.post('/api/comments', { seriesId: s.id, chapterId: c1.id, body: 'Truyện hay quá!' }), 'comment');
    const cm = ok(await anon.get(`/api/comments?series=${s.id}`), 'comments');
    assert.equal(cm.items[0].body, 'Truyện hay quá!');
    ok(await carol.post('/api/reports', { type: 'comment', id: cm.items[0].id, reason: 'thử báo cáo' }), 'report');
    const lib = ok(await carol.get('/api/me/library'), 'library');
    assert.equal(lib.follows.length, 1); assert.equal(lib.history.length, 1); step('theo dõi, lịch sử đọc, bình luận, báo cáo');

    // --- Bảo trì ---
    ok(await admin.put('/api/admin/settings', { maintenance: true, maintenance_msg: 'Đang nâng cấp' }), 'maint on');
    const m = await carol.get('/api/home');
    assert.equal(m.status, 503); assert.equal(m.data.error, 'Đang nâng cấp');
    assert.equal((await admin.get('/api/home')).status, 200);
    assert.equal(ok(await anon.get('/api/site'), 'site').maintenance, true); step('bật bảo trì: thành viên bị chặn (503), admin vẫn vào được');
    ok(await admin.put('/api/admin/settings', { maintenance: false }), 'maint off');
    assert.equal((await carol.get('/api/home')).status, 200); step('tắt bảo trì: mọi người vào lại bình thường');

    // --- Khoá tài khoản ---
    const users = ok(await admin.get('/api/admin/users?q=carol'), 'users');
    const carolId = users.items[0].id;
    ok(await admin.post(`/api/admin/users/${carolId}/lock`, { reason: 'Spam', days: 7 }), 'lock');
    assert.equal(ok(await carol.get('/api/me'), 'me locked').user, null);
    const lk = await new Client().post('/api/auth/login', { username: 'carol', password: 'carol123' });
    assert.equal(lk.status, 403); assert.match(lk.data.error, /Spam/); step('khoá carol 7 ngày: bị đá ra, đăng nhập báo lý do');
    assert.equal((await admin.post(`/api/admin/users/${a.user.id}/lock`, { reason: 'x' })).status, 400); step('admin không tự khoá chính mình');
    ok(await admin.post(`/api/admin/users/${carolId}/unlock`), 'unlock');
    ok(await carol.post('/api/auth/login', { username: 'carol', password: 'carol123' }), 'login after unlock'); step('mở khoá: đăng nhập lại được');
    ok(await admin.post(`/api/admin/users/${carolId}/coins`, { delta: 50, reason: 'Tặng' }), 'coins');
    assert.equal(ok(await carol.get('/api/me'), 'me').user.coins, 120); step('admin tặng 50 xu');

    // --- Duyệt truyện ---
    ok(await admin.put('/api/admin/settings', { require_approval: true }), 'approval on');
    const fd2 = new FormData(); fd2.set('title', 'Truyện Chờ Duyệt');
    const s2 = ok(await carol.req('POST', '/api/series', undefined, { form: fd2 }), 'series 2');
    assert.equal(s2.pending, true);
    assert.equal((await anon.get('/api/title/' + s2.series.slug)).status, 404);
    ok(await admin.post(`/api/admin/series/${s2.series.id}/approve`), 'approve series');
    assert.equal((await anon.get('/api/title/' + s2.series.slug)).status, 200); step('truyện chờ duyệt bị ẩn, admin duyệt xong thì hiện');
    ok(await admin.post(`/api/admin/series/${s.id}/hide`, { hidden: true }), 'hide');
    assert.equal((await anon.get('/api/title/thien-tong-ky')).status, 404);
    assert.equal((await anon.req('GET', r1.pages[0].url, undefined, { raw: true })).status, 404);
    ok(await admin.post(`/api/admin/series/${s.id}/hide`, { hidden: false }), 'unhide'); step('admin ẩn truyện: trang và ảnh đều không xem được');

    // --- Hiệu năng ---
    const perf = ok(await admin.get('/api/admin/perf'), 'perf');
    assert.ok(perf.requests > 10);
    for (const tool of ['clear-cache', 'optimize-db', 'clean-sessions', 'clean-files']) ok(await admin.post('/api/admin/perf/' + tool), tool);
    assert.equal(ok(await anon.get('/api/chapters/' + c1.id), 'still readable').pages.length, 5);
    step('công cụ chống lag chạy được, không làm hỏng dữ liệu');
    assert.ok(ok(await admin.get('/api/admin/logs'), 'logs').items.length >= 5); step('nhật ký admin ghi lại thao tác');

    // --- Xoá ---
    ok(await admin.del(`/api/series/${s.id}`), 'delete series');
    assert.equal(fs.readdirSync(path.join(DATA, 'pages')).length, 0); step('xoá truyện xoá luôn ảnh trên ổ đĩa');

    const spa = await anon.req('GET', '/truyen/abc', undefined, { raw: true });
    assert.match(await spa.text(), /<main id="app"/); step('đường dẫn giao diện trả về trang SPA');

    console.log('\nTẤT CẢ ĐỀU QUA ✅');
    exitCode = 0;
  } catch (e) {
    console.error('\n❌ LỖI:', e.message);
  } finally {
    srv.kill();
    fs.rmSync(DATA, { recursive: true, force: true });
    process.exit(exitCode);
  }
})();
