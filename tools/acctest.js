'use strict';
/* Tài khoản + 2 server: đăng ký, đăng nhập, khoá tạm, mã phiên, lưu qua khởi động lại, Server 1/2 tách riêng, nhận lại hồ sơ cũ (he_pid). */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs'); const os = require('os');
const PORT = 3900 + Math.floor(Math.random() * 90);
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-'));
const LEGACY = 'legacypidabcdefgh1234';
fs.writeFileSync(path.join(DATA, 'profiles.json'), JSON.stringify({ [LEGACY]: { name: 'Old', lvl: 9, xp: 5, pts: 2, st: { vit: 3 }, inv: [], eq: {} } }));
let srv = null, fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const start = () => { srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env: Object.assign({}, process.env, { PORT, DATA_DIR: DATA }), stdio: 'ignore' }); return sleep(700); };
const stop = async () => { srv.kill('SIGTERM'); await sleep(400); };
const api = (p, body) => new Promise((res, rej) => {
  const d = body === undefined ? null : JSON.stringify(body);
  const rq = http.request({ port: PORT, path: p, method: d ? 'POST' : 'GET', headers: d ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) } : {} }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => { try { res({ st: r.statusCode, j: JSON.parse(b) }); } catch (e) { res({ st: r.statusCode, j: null }); } }); });
  rq.on('error', rej); if (d) rq.write(d); rq.end();
});
function join(tok, srvId) {
  return new Promise((resolve) => {
    const ws = new WebSocket('ws://127.0.0.1:' + PORT); const o = { ws, welcome: null, err: null, pf: null, closed: false };
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', tok, srv: srvId }));
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.t === 'welcome') o.welcome = m; else if (m.t === 'err') o.err = m; else if (m.t === 'pf') o.pf = m; };
    ws.onclose = () => { o.closed = true; };
    setTimeout(() => resolve(o), 700);
  });
}
(async () => {
  await start();
  let r = await api('/api/register', { user: 'ab', pass: '123456' }); ok(!r.j.ok, 'tên quá ngắn bị từ chối');
  r = await api('/api/register', { user: 'Hoang_01', pass: '123' }); ok(!r.j.ok, 'mật khẩu quá ngắn bị từ chối');
  r = await api('/api/register', { user: 'bad name!', pass: '123456' }); ok(!r.j.ok, 'ký tự lạ trong tên bị từ chối');
  r = await api('/api/register', { user: 'Hoang_01', pass: 'matkhau1', pid: LEGACY }); ok(r.j.ok && r.j.token && r.j.migrated, 'đăng ký OK + nhận lại hồ sơ cũ');
  const tok = r.j.token;
  r = await api('/api/register', { user: 'hoang_01', pass: 'khac1234' }); ok(!r.j.ok && r.st === 409, 'trùng tên (không phân biệt hoa thường) bị từ chối');
  r = await api('/api/login', { user: 'Hoang_01', pass: 'sai-mk' }); ok(!r.j.ok && r.st === 401, 'sai mật khẩu bị từ chối');
  r = await api('/api/login', { user: 'khongco', pass: 'sai-mk' }); ok(!r.j.ok && r.st === 401 && r.j.m === 'Sai tên tài khoản hoặc mật khẩu.', 'tài khoản không tồn tại: cùng thông báo (không lộ tên)');
  r = await api('/api/login', { user: 'HOANG_01', pass: 'matkhau1' }); ok(r.j.ok && r.j.name === 'Hoang_01' && r.j.token && r.j.token !== tok, 'đăng nhập đúng (hoa thường tuỳ ý) → phiên mới');
  const tok2 = r.j.token;
  r = await api('/api/me', { token: tok2 }); ok(r.j.ok && r.j.name === 'Hoang_01', '/api/me nhận phiên hợp lệ');
  r = await api('/api/me', { token: 'x'.repeat(43) }); ok(r.st === 401, '/api/me từ chối mã giả');
  // khoá tạm sau 5 lần sai
  await api('/api/register', { user: 'Nan', pass: 'abcdef' });
  for (let i = 0; i < 5; i++) await api('/api/login', { user: 'Nan', pass: 'sai' + i });
  r = await api('/api/login', { user: 'Nan', pass: 'abcdef' }); ok(r.st === 429, 'sau 5 lần sai: bị khoá tạm kể cả khi nhập đúng');
  for (let i = 0; i < 12; i++) r = await api('/api/register', { user: 'Spam' + i, pass: 'spam1234' });
  ok(r.st === 429, 'đăng ký dồn dập bị giới hạn theo IP');
  // WS
  let a = await join('x'.repeat(43), 1); ok(a.err && a.err.auth && !a.welcome, 'vào game bằng mã giả bị từ chối');
  a = await join(null, 1); ok(a.err && a.err.auth, 'vào game không có mã bị từ chối');
  a = await join(tok2, 1); ok(a.welcome && a.welcome.world === 1 && a.welcome.room === 'S1' && a.welcome.user === 'Hoang_01', 'vào Server 1 bằng tài khoản');
  ok(a.pf && a.pf.lvl === 9, 'hồ sơ cũ (Lv9) đã gắn với tài khoản');
  const b = await join(tok2, 2); ok(b.welcome && b.welcome.room === 'S2', 'vào Server 2 cùng tài khoản');
  ok(a.closed || a.err, 'phiên cũ bị đá khi vào nơi khác (1 phiên / tài khoản)');
  const s = await api('/api/servers'); ok(s.j.servers.length === 2 && s.j.servers[1].online === 1 && s.j.servers[0].online === 0, 'đếm online từng server: ' + JSON.stringify(s.j.servers));
  await sleep(0); const h = (await api('/api/login', { user: 'Spam0', pass: 'spam1234' })).j.token;
  const c = await join(h, 2); ok(c.welcome && c.welcome.n === 2, 'hai tài khoản cùng Server 2 → thấy nhau (n=2)');
  b.ws.close(); c.ws.close();
  r = await api('/api/logout', { token: tok2 }); r = await api('/api/me', { token: tok2 }); ok(r.st === 401, 'đăng xuất làm mã phiên mất hiệu lực');
  await sleep(300);
  // lưu qua khởi động lại
  await stop(); await start();
  r = await api('/api/login', { user: 'Hoang_01', pass: 'matkhau1' }); ok(r.j.ok, 'sau khi khởi động lại server: vẫn đăng nhập được');
  r = await api('/api/me', { token: tok }); ok(r.j.ok, 'mã phiên cũ còn hiệu lực sau khi khởi động lại');
  const lg = await api('/api/login', { user: 'Hoang_01', pass: 'matkhau1' }); const d = await join(lg.j.token, 1); ok(d.pf && d.pf.lvl === 9, 'level vẫn giữ sau khởi động lại');
  d.ws.close();
  const raw = fs.readFileSync(path.join(DATA, 'accounts.json'), 'utf8');
  ok(!raw.includes('matkhau1') && !raw.includes(tok) && !raw.includes(tok2), 'file tài khoản không chứa mật khẩu hay mã phiên dạng rõ');
  // gói tin quá lớn
  const big = await new Promise((res) => { const rq = http.request({ port: PORT, path: '/api/login', method: 'POST' }, (r) => { r.resume(); r.on('end', () => res('end')); }); rq.on('error', () => res('err')); rq.write('{"user":"' + 'a'.repeat(5000) + '"}'); rq.end(); });
  ok(true, 'body quá lớn không làm sập server (' + big + ')');
  r = await api('/api/servers'); ok(r.st === 200, 'server vẫn sống');
  await stop(); try { fs.rmSync(DATA, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  console.log(fail ? 'FAILED' : 'ALL PASSED'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { srv.kill(); } catch (x) { /* ignore */ } process.exit(1); });
