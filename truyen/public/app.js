'use strict';
/* Thiên Tông Truyện — giao diện một trang (không framework). */

/* ================= Tiện ích ================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const app = $('#app');
const S = { site: null, me: null };
let navToken = 0;
let cleanups = [];

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('vi-VN');
const chapNo = (n) => `Chương ${Number(n)}`;
const isAdmin = () => S.me && S.me.role === 'admin';
const natural = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' }).compare;
const qs = (obj) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(obj)) if (v !== '' && v != null) p.set(k, v); const s = p.toString(); return s ? '?' + s : ''; };

function ago(t) {
  if (!t) return '';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ trước`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} ngày trước`;
  return new Date(t).toLocaleDateString('vi-VN');
}
const dt = (t) => (t ? new Date(t).toLocaleString('vi-VN') : '—');
function bytes(n) {
  const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; n = Number(n) || 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}
function dur(sec) {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d ? `${d} ngày ${h} giờ` : h ? `${h} giờ ${m} phút` : `${m} phút`;
}

/* ================= Gọi API ================= */
async function api(path, { method = 'GET', body } = {}) {
  const opt = { method, headers: {}, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch('/api' + path, opt); } catch { throw new Error('Mất kết nối mạng, thử lại nhé'); }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const e = new Error(data.error || `Lỗi ${res.status}`);
    e.status = res.status;
    if (data.maintenance && !isAdmin()) { S.site.maintenance = true; S.site.maintenanceMsg = data.error; renderMaintenance(); }
    if (res.status === 401 && S.me) { S.me = null; renderHeader(); }
    throw e;
  }
  return data;
}
/* Tải file lên có thanh tiến trình */
function uploadForm(path, method, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open(method, '/api' + path);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
    x.onload = () => {
      let d = {}; try { d = JSON.parse(x.responseText); } catch {}
      if (x.status >= 200 && x.status < 300) resolve(d); else reject(new Error(d.error || `Lỗi ${x.status}`));
    };
    x.onerror = () => reject(new Error('Mất kết nối khi tải lên'));
    x.send(formData);
  });
}
async function refreshMe() {
  const { user } = await api('/me');
  S.me = user; renderHeader();
}

/* ================= Thông báo + hộp thoại ================= */
function toast(msg, isErr) {
  const el = document.createElement('div');
  el.className = 'toast' + (isErr ? ' err' : '');
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), isErr ? 5000 : 3000);
}
const toastErr = (e) => toast(e.message || String(e), true);

function openModal(html) {
  const m = $('#modal');
  $('.modal-box', m).innerHTML = html;
  m.hidden = false;
  const first = $('input, textarea, select', m);
  if (first) setTimeout(() => first.focus(), 30);
  return $('.modal-box', m);
}
function closeModal() { $('#modal').hidden = true; $('#modal .modal-box').innerHTML = ''; }
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });

function confirmBox(msg, { okText = 'Đồng ý', danger = false } = {}) {
  return new Promise((resolve) => {
    const box = openModal(`<h3>Xác nhận</h3><p>${msg}</p><div class="row" style="justify-content:flex-end">
      <button class="btn ghost" data-x="0">Huỷ</button><button class="btn ${danger ? 'danger' : 'primary'}" data-x="1">${esc(okText)}</button></div>`);
    box.onclick = (e) => { const b = e.target.closest('[data-x]'); if (!b) return; closeModal(); resolve(b.dataset.x === '1'); };
  });
}
/* Hộp thoại có form: trả về object các trường, hoặc null nếu huỷ */
function formBox(title, fieldsHtml, { okText = 'Lưu', danger = false } = {}) {
  return new Promise((resolve) => {
    const box = openModal(`<h3>${title}</h3><form>${fieldsHtml}<div class="err"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost" data-cancel>Huỷ</button>
      <button class="btn ${danger ? 'danger' : 'primary'}">${esc(okText)}</button></div></form>`);
    $('[data-cancel]', box).onclick = () => { closeModal(); resolve(null); };
    $('form', box).onsubmit = (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const o = {};
      for (const [k, v] of fd) o[k] = v;
      for (const c of $$('input[type=checkbox]', e.target)) o[c.name] = c.checked;
      closeModal(); resolve(o);
    };
  });
}

/* ================= Khung trang ================= */
function renderHeader() {
  const box = $('#userbox');
  if (!S.me) {
    box.innerHTML = `<a class="btn sm ghost" href="/dang-nhap">Đăng nhập</a><a class="btn sm primary" href="/dang-ky">Đăng ký</a>`;
  } else {
    box.innerHTML = `<a class="coins" href="/nap-xu" title="Số xu - bấm để nạp">🪙 ${fmt(S.me.coins)}</a>
      <div class="dropdown"><button class="btn sm" id="umenu-btn">${esc(S.me.username)} ▾</button>
      <div class="dropdown-menu" id="umenu" hidden>
        <a href="/tu-truyen">📚 Tủ truyện</a><a href="/tai-khoan">👤 Tài khoản & ví xu</a>
        <a href="/nap-xu">🪙 Nạp xu</a><a href="/dang-truyen">⬆️ Truyện tôi đăng</a>
        ${isAdmin() ? '<a href="/admin">🛡️ Quản trị</a>' : ''}
        <button id="logout-btn">🚪 Đăng xuất</button></div></div>`;
    $('#umenu-btn').onclick = (e) => { e.stopPropagation(); $('#umenu').hidden = !$('#umenu').hidden; };
    $('#logout-btn').onclick = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); S.me = null; renderHeader(); go('/'); };
  }
  const an = $('#announce');
  if (S.site.maintenance && isAdmin()) {
    an.className = 'announce maint'; an.hidden = false;
    an.innerHTML = `🛠️ Website đang <b>BẬT BẢO TRÌ</b> — chỉ admin vào được. <button class="btn sm" id="maint-off" style="margin-left:8px">Tắt bảo trì</button>`;
    $('#maint-off').onclick = async () => { await setSettings({ maintenance: false }); toast('Đã tắt bảo trì'); };
  } else if (S.site.announce) {
    an.className = 'announce'; an.hidden = false; an.textContent = S.site.announce;
  } else an.hidden = true;
  for (const el of [$('#site-name'), $('.site-name-foot')]) el.textContent = S.site.name;
  document.title = S.site.name;
}
document.addEventListener('click', () => { const m = $('#umenu'); if (m) m.hidden = true; });

async function setSettings(patch) {
  await api('/admin/settings', { method: 'PUT', body: patch });
  S.site = await api('/site');
  S.me = S.site.me;
  renderHeader();
}

function renderMaintenance() {
  ++navToken;
  app.innerHTML = `<div class="maint-page card"><div class="icon">🛠️</div><h1>Đang bảo trì</h1>
    <p class="muted" style="white-space:pre-wrap">${esc(S.site.maintenanceMsg)}</p>
    <p class="small muted">Admin? <a href="/dang-nhap" style="color:var(--accent2)">Đăng nhập tại đây</a></p></div>`;
}
const setTitle = (t) => { document.title = t ? `${t} - ${S.site.name}` : S.site.name; };
const needLogin = () => `<div class="card auth-box" style="text-align:center"><p>Bạn cần đăng nhập để dùng chức năng này.</p>
  <div class="row" style="justify-content:center"><a class="btn primary" href="/dang-nhap?next=${encodeURIComponent(location.pathname + location.search)}">Đăng nhập</a><a class="btn" href="/dang-ky">Đăng ký</a></div></div>`;
const pager = (page, pages, mk) => (pages <= 1 ? '' : `<div class="pager">${page > 1 ? `<a class="btn sm" href="${mk(page - 1)}">‹ Trước</a>` : ''}
  <span class="btn sm ghost">Trang ${page}/${pages}</span>${page < pages ? `<a class="btn sm" href="${mk(page + 1)}">Sau ›</a>` : ''}</div>`);

function seriesCard(s) {
  return `<a class="sc" href="/truyen/${esc(s.slug)}"><div class="thumb"><img loading="lazy" decoding="async" src="${esc(s.cover)}" alt="">
    <span class="badge ${esc(s.type)}">${esc(S.site.types[s.type] || s.type)}</span>
    ${s.status === 'completed' ? '<span class="badge green st">Full</span>' : ''}</div>
    <div class="t">${esc(s.title)}</div>
    <div class="m"><span>${s.latest ? chapNo(s.latest.number) : 'Chưa có chương'}</span><span>${ago(s.updatedAt)}</span></div></a>`;
}

/* ================= Router ================= */
const routes = [
  [/^\/$/, viewHome],
  [/^\/duyet$/, viewBrowse],
  [/^\/truyen\/([^/]+)$/, viewTitle],
  [/^\/doc\/(\d+)$/, viewReader],
  [/^\/dang-nhap$/, viewLogin],
  [/^\/dang-ky$/, viewRegister],
  [/^\/tu-truyen$/, viewLibrary],
  [/^\/tai-khoan$/, viewAccount],
  [/^\/nap-xu$/, viewTopup],
  [/^\/dang-truyen$/, viewMySeries],
  [/^\/dang-truyen\/moi$/, viewNewSeries],
  [/^\/dang-truyen\/(\d+)$/, viewManageSeries],
  [/^\/admin(?:\/([a-z-]+))?$/, viewAdmin],
];

async function render() {
  const t = ++navToken;
  cleanups.forEach((f) => f()); cleanups = [];
  closeModal();
  const path = location.pathname;
  for (const a of $$('.nav a')) a.classList.toggle('active', a.getAttribute('href') === path + location.search);
  if (S.site.maintenance && !isAdmin() && path !== '/dang-nhap') return renderMaintenance();
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    app.innerHTML = '<div class="loading">Đang tải…</div>';
    try { await fn(t, ...m.slice(1).map((x) => (x ? decodeURIComponent(x) : x))); }
    catch (e) {
      if (t !== navToken) return;
      app.innerHTML = `<div class="empty"><h2>😵 ${esc(e.message)}</h2><a class="btn" href="/">Về trang chủ</a></div>`;
    }
    return;
  }
  setTitle('Không tìm thấy');
  app.innerHTML = '<div class="empty"><h2>404 — Không tìm thấy trang</h2><a class="btn" href="/">Về trang chủ</a></div>';
}
function go(url, replace) {
  history[replace ? 'replaceState' : 'pushState']({}, '', url);
  window.scrollTo(0, 0);
  render();
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || a.target || a.hasAttribute('download') || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || /^\/(api|img|covers)\//.test(u.pathname)) return;
  e.preventDefault();
  if (u.pathname + u.search === location.pathname + location.search && !u.hash) return;
  go(u.pathname + u.search + u.hash);
});
window.addEventListener('popstate', render);
$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('#search-input').value.trim();
  go('/duyet' + qs({ q }));
});

/* ================= Trang chủ ================= */
async function viewHome(t) {
  const d = await api('/home');
  if (t !== navToken) return;
  setTitle('');
  const types = Object.entries(S.site.types).map(([k, v]) => `<a class="chip" href="/duyet?type=${k}">${v}</a>`).join('');
  app.innerHTML = `
    <div class="row" style="margin-bottom:8px">${types}<a class="chip" href="/duyet?status=completed">Đã hoàn thành</a><a class="chip" href="/duyet?sort=follows">Nhiều theo dõi</a></div>
    ${d.popular.length ? `<div class="section-head"><h2>🔥 Xem nhiều</h2><a href="/duyet?sort=popular">Xem tất cả ›</a></div>
      <div class="hscroll">${d.popular.map(seriesCard).join('')}</div>` : ''}
    <div class="section-head"><h2>🆕 Mới cập nhật</h2><a href="/duyet">Xem tất cả ›</a></div>
    ${d.latest.length ? `<div class="grid">${d.latest.map(seriesCard).join('')}</div>`
      : `<div class="empty card">Chưa có truyện nào. <a href="/dang-truyen/moi" style="color:var(--accent2)">Hãy là người đầu tiên đăng truyện!</a></div>`}
    ${d.newest.length ? `<div class="section-head"><h2>✨ Truyện mới đăng</h2><a href="/duyet?sort=new">Xem tất cả ›</a></div>
      <div class="hscroll">${d.newest.map(seriesCard).join('')}</div>` : ''}`;
}

/* ================= Duyệt / tìm truyện ================= */
async function viewBrowse(t) {
  const p = Object.fromEntries(new URLSearchParams(location.search));
  const d = await api('/series' + qs(p));
  if (t !== navToken) return;
  setTitle(p.q ? `Tìm "${p.q}"` : 'Duyệt truyện');
  $('#search-input').value = p.q || '';
  const opt = (obj, cur, all) => `<option value="">${all}</option>` + Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const sorts = { latest: 'Mới cập nhật', popular: 'Xem nhiều', follows: 'Theo dõi nhiều', new: 'Mới đăng', az: 'Tên A → Z' };
  app.innerHTML = `<h1>${p.q ? `Kết quả cho “${esc(p.q)}”` : 'Duyệt truyện'}</h1>
    <form class="filters" id="flt">
      <input class="input" name="q" placeholder="Tên truyện / tác giả" value="${esc(p.q || '')}">
      <select class="input" name="type">${opt(S.site.types, p.type, 'Tất cả thể loại')}</select>
      <select class="input" name="genre">${opt(S.site.genres, p.genre, 'Tất cả chủ đề')}</select>
      <select class="input" name="status">${opt(S.site.statuses, p.status, 'Mọi tình trạng')}</select>
      <select class="input" name="sort">${Object.entries(sorts).map(([k, v]) => `<option value="${k}" ${k === (p.sort || 'latest') ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <button class="btn primary">Lọc</button>
    </form>
    <p class="muted small">${fmt(d.total)} truyện</p>
    ${d.items.length ? `<div class="grid">${d.items.map(seriesCard).join('')}</div>` : '<div class="empty">Không có truyện nào phù hợp.</div>'}
    ${pager(d.page, d.pages, (n) => '/duyet' + qs({ ...p, page: n }))}`;
  const f = $('#flt');
  const submit = () => { const o = Object.fromEntries(new FormData(f)); if (o.sort === 'latest') delete o.sort; go('/duyet' + qs(o)); };
  f.onsubmit = (e) => { e.preventDefault(); submit(); };
  $$('select', f).forEach((s) => (s.onchange = submit));
}

/* ================= Trang truyện ================= */
async function viewTitle(t, slug) {
  const d = await api('/title/' + encodeURIComponent(slug));
  if (t !== navToken) return;
  const s = d.series;
  setTitle(s.title);
  const chAsc = [...d.chapters].filter((c) => !c.hidden).sort((a, b) => a.number - b.number);
  const first = chAsc[0];
  const flags = `${!s.approved ? '<span class="badge yellow">Chờ duyệt</span>' : ''}${s.hidden ? '<span class="badge red">Đã ẩn</span>' : ''}`;
  app.innerHTML = `
    <div class="title-head">
      <div class="cover"><img src="${esc(s.cover)}" alt=""></div>
      <div>
        <div class="row">${flags}<span class="badge ${esc(s.type)}">${esc(S.site.types[s.type])}</span></div>
        <h1 style="margin-top:8px">${esc(s.title)}</h1>
        ${s.altTitle ? `<div class="muted small">${esc(s.altTitle)}</div>` : ''}
        <dl class="meta">
          <dt>Tác giả</dt><dd>${esc(s.author || 'Đang cập nhật')}</dd>
          <dt>Tình trạng</dt><dd>${esc(S.site.statuses[s.status])}</dd>
          <dt>Người đăng</dt><dd>${esc(s.uploader ? s.uploader.username : '?')}</dd>
          <dt>Lượt xem</dt><dd>${fmt(s.views)} · ❤️ <span id="fcount">${fmt(s.follows)}</span> theo dõi</dd>
          <dt>Cập nhật</dt><dd>${ago(s.updatedAt)}</dd>
        </dl>
        <div class="chips" style="margin-bottom:14px">${s.genres.map((g) => `<a class="chip" href="/duyet?genre=${g}">${esc(S.site.genres[g])}</a>`).join('')}</div>
        <div class="row">
          ${first ? `<a class="btn primary" href="/doc/${first.id}">▶ Đọc từ đầu</a>` : ''}
          ${d.lastRead ? `<a class="btn" href="/doc/${d.lastRead}">⏩ Đọc tiếp</a>` : ''}
          <button class="btn" id="follow-btn">${d.followed ? '💔 Bỏ theo dõi' : '❤️ Theo dõi'}</button>
          ${d.canManage ? `<a class="btn" href="/dang-truyen/${s.id}">⚙️ Quản lý</a>` : ''}
          <button class="btn ghost" id="report-btn" title="Báo cáo vi phạm">⚑</button>
        </div>
      </div>
    </div>
    <h2>Giới thiệu</h2>
    <div class="desc" id="desc">${esc(s.description || 'Chưa có giới thiệu.')}</div>
    ${(s.description || '').length > 300 ? '<button class="btn sm ghost" id="more-desc">Xem thêm</button>' : ''}
    <h2>Danh sách chương (${d.chapters.length})</h2>
    ${d.chapters.length ? `<div class="chlist">${d.chapters.map((c) => `<a href="/doc/${c.id}" class="${c.id === d.lastRead ? 'read' : ''}">
      <span>${chapNo(c.number)}${c.title ? ` — ${esc(c.title)}` : ''} ${c.hidden ? '<span class="badge red">ẩn</span>' : ''}</span>
      <span class="small">${c.price > 0 ? (c.unlocked ? '<span class="owned">✔ Đã mở</span>' : `<span class="price">🔒 ${fmt(c.price)} xu</span>`) : ''}
      <span class="muted">${ago(c.createdAt)}</span></span></a>`).join('')}</div>` : '<div class="empty card">Truyện chưa có chương nào.</div>'}
    <h2>Bình luận</h2><div id="comments"></div>`;
  const md = $('#more-desc');
  if (md) md.onclick = () => { $('#desc').classList.toggle('open'); md.textContent = $('#desc').classList.contains('open') ? 'Thu gọn' : 'Xem thêm'; };
  $('#follow-btn').onclick = async () => {
    if (!S.me) return go('/dang-nhap?next=' + encodeURIComponent(location.pathname));
    try {
      const r = await api(`/series/${s.id}/follow`, { method: 'POST' });
      $('#follow-btn').textContent = r.followed ? '💔 Bỏ theo dõi' : '❤️ Theo dõi';
      $('#fcount').textContent = fmt(r.follows);
      toast(r.followed ? 'Đã thêm vào tủ truyện' : 'Đã bỏ theo dõi');
    } catch (e) { toastErr(e); }
  };
  $('#report-btn').onclick = () => reportBox('series', s.id);
  mountComments($('#comments'), s.id, null);
}

async function reportBox(type, id) {
  if (!S.me) return go('/dang-nhap?next=' + encodeURIComponent(location.pathname));
  const r = await formBox('Báo cáo vi phạm', `<label class="field"><span>Lý do</span>
    <textarea class="input" name="reason" required minlength="3" maxlength="500" placeholder="VD: nội dung vi phạm bản quyền, ảnh lỗi, spam..."></textarea></label>`, { okText: 'Gửi báo cáo' });
  if (!r) return;
  try { await api('/reports', { method: 'POST', body: { type, id, reason: r.reason } }); toast('Đã gửi báo cáo, cảm ơn bạn!'); } catch (e) { toastErr(e); }
}

/* ================= Bình luận ================= */
function mountComments(box, seriesId, chapterId) {
  box.innerHTML = `${S.me ? `<form id="cform" class="card" style="padding:12px">
      <textarea class="input" name="body" maxlength="1000" placeholder="Viết bình luận..." required></textarea>
      <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="btn primary sm">Gửi</button></div></form>`
    : `<p class="muted"><a href="/dang-nhap?next=${encodeURIComponent(location.pathname)}" style="color:var(--accent2)">Đăng nhập</a> để bình luận.</p>`}
    <div id="clist"></div><div class="row" style="justify-content:center;margin-top:10px"><button class="btn sm hidden" id="cmore">Xem thêm bình luận</button></div>`;
  let before = '';
  const list = $('#clist', box);
  async function load(reset) {
    if (reset) { before = ''; list.innerHTML = ''; }
    const d = await api('/comments' + qs({ series: seriesId, chapter: chapterId, before }));
    if (!d.items.length && reset) list.innerHTML = '<p class="muted small">Chưa có bình luận nào.</p>';
    list.insertAdjacentHTML('beforeend', d.items.map((c) => `<div class="cmt" data-id="${c.id}">
      <div class="row between"><span class="who">${esc(c.user.username)}${c.user.role === 'admin' ? '<span class="badge gold">Admin</span>' : ''}
        ${!chapterId && c.chapterNumber != null ? `<a class="badge" href="/doc/${c.chapterId}">${chapNo(c.chapterNumber)}</a>` : ''}</span>
        <span class="small muted">${ago(c.createdAt)}
        ${S.me ? `<button class="btn sm ghost" data-rep="${c.id}" title="Báo cáo">⚑</button>` : ''}
        ${c.canDelete ? `<button class="btn sm ghost" data-del="${c.id}" title="Xoá">🗑</button>` : ''}</span></div>
      <div class="body">${esc(c.body)}</div></div>`).join(''));
    if (d.items.length) before = d.items[d.items.length - 1].id;
    $('#cmore', box).classList.toggle('hidden', !d.more);
  }
  box.onclick = async (e) => {
    const del = e.target.closest('[data-del]');
    const rep = e.target.closest('[data-rep]');
    if (del && await confirmBox('Xoá bình luận này?', { danger: true, okText: 'Xoá' })) {
      try { await api('/comments/' + del.dataset.del, { method: 'DELETE' }); del.closest('.cmt').remove(); } catch (er) { toastErr(er); }
    }
    if (rep) reportBox('comment', Number(rep.dataset.rep));
    if (e.target.id === 'cmore') load(false).catch(toastErr);
  };
  const f = $('#cform', box);
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('button', f); btn.disabled = true;
    try {
      await api('/comments', { method: 'POST', body: { seriesId, chapterId, body: f.body.value } });
      f.reset(); await load(true);
    } catch (er) { toastErr(er); } finally { btn.disabled = false; }
  };
  load(true).catch(() => { list.innerHTML = '<p class="muted small">Không tải được bình luận.</p>'; });
}

/* ================= Đọc truyện ================= */
async function viewReader(t, id) {
  const d = await api('/chapters/' + id);
  if (t !== navToken) return;
  const c = d.chapter;
  setTitle(`${d.series.title} - ${chapNo(c.number)}`);
  const sel = `<select class="input" id="chsel">${[...d.list].reverse().map((x) => `<option value="${x.id}" ${x.id === c.id ? 'selected' : ''}>${chapNo(x.number)}${x.price > 0 ? ' 🔒' : ''}</option>`).join('')}</select>`;
  const nav = (cls) => `<div class="row ${cls}" style="justify-content:center">
    <a class="btn ${d.prev ? '' : 'disabled'}" ${d.prev ? `href="/doc/${d.prev}"` : 'aria-disabled="true" style="opacity:.4;pointer-events:none"'}>‹ Trước</a>
    ${cls === 'top' ? sel : `<a class="btn" href="/truyen/${esc(d.series.slug)}">☰ Mục lục</a>`}
    <a class="btn ${d.next ? 'primary' : ''}" ${d.next ? `href="/doc/${d.next}"` : 'aria-disabled="true" style="opacity:.4;pointer-events:none"'}>Sau ›</a></div>`;
  let body;
  if (d.unlocked) {
    const saver = localStorage.getItem('tt_gap') === '1';
    body = `<div class="pages ${saver ? 'gap' : ''}">${d.pages.map((p, i) => `<img src="${p.url}" width="${p.w}" height="${p.h}" alt="Trang ${i + 1}" ${i < 2 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`).join('')}</div>`;
  } else {
    body = `<div class="locked card"><div class="big">🔒</div><h2 style="margin-top:6px">Chương trả phí</h2>
      <p>Mở khoá ${chapNo(c.number)} với giá <b class="coins">${fmt(c.price)} xu</b>. Mua một lần, đọc mãi mãi.</p>
      ${S.me ? `<p class="muted small">Bạn đang có ${fmt(d.coins)} xu.</p>
        ${d.coins >= c.price ? `<button class="btn primary" id="buy-btn">Mở khoá ngay</button>` : `<a class="btn primary" href="/nap-xu">Nạp thêm xu</a>`}`
      : `<a class="btn primary" href="/dang-nhap?next=${encodeURIComponent(location.pathname)}">Đăng nhập để mua</a>`}</div>`;
  }
  app.innerHTML = `<div class="reader-bar" id="rbar"><div class="rb">
      <a class="btn sm ghost rb-back" href="/truyen/${esc(d.series.slug)}" title="${esc(d.series.title)}">←<span> ${esc(d.series.title)}</span></a>
      ${nav('top')}</div></div>
    <h1 style="text-align:center;font-size:18px;margin:16px 0">${esc(d.series.title)} — ${chapNo(c.number)}${c.title ? `: ${esc(c.title)}` : ''}</h1>
    ${body}
    <div class="reader-end">${nav('bottom')}
      <div class="row" style="justify-content:center;margin-top:12px">
        <label class="check small muted"><input type="checkbox" id="gap-toggle" ${localStorage.getItem('tt_gap') === '1' ? 'checked' : ''}> Khoảng cách giữa các trang</label>
        <button class="btn sm ghost" id="rep-ch">⚑ Báo lỗi chương</button></div>
      <h2>Bình luận chương</h2><div id="comments"></div></div>`;
  $('#chsel').onchange = (e) => go('/doc/' + e.target.value);
  $('#rep-ch').onclick = () => reportBox('chapter', c.id);
  $('#gap-toggle').onchange = (e) => { localStorage.setItem('tt_gap', e.target.checked ? '1' : '0'); const p = $('.pages'); if (p) p.classList.toggle('gap', e.target.checked); };
  const buy = $('#buy-btn');
  if (buy) buy.onclick = async () => {
    if (!await confirmBox(`Dùng <b>${fmt(c.price)} xu</b> để mở khoá ${chapNo(c.number)}?`, { okText: 'Mua' })) return;
    buy.disabled = true;
    try { const r = await api(`/chapters/${c.id}/buy`, { method: 'POST' }); S.me.coins = r.coins; renderHeader(); toast('Đã mở khoá chương!'); render(); }
    catch (e) { toastErr(e); buy.disabled = false; }
  };
  mountComments($('#comments'), d.series.id, c.id);

  // Ẩn thanh điều hướng khi cuộn xuống, hiện khi cuộn lên; phím ← → chuyển chương
  let lastY = window.scrollY;
  const onScroll = () => { const y = window.scrollY; $('#rbar') && $('#rbar').classList.toggle('hide', y > lastY && y > 200); lastY = y; };
  const onKey = (e) => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    if (e.key === 'ArrowLeft' && d.prev) go('/doc/' + d.prev);
    if (e.key === 'ArrowRight' && d.next) go('/doc/' + d.next);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('keydown', onKey);
  cleanups.push(() => { window.removeEventListener('scroll', onScroll); document.removeEventListener('keydown', onKey); });
}

/* ================= Đăng nhập / đăng ký ================= */
function authView(isReg) {
  setTitle(isReg ? 'Đăng ký' : 'Đăng nhập');
  const next = new URLSearchParams(location.search).get('next') || '/';
  if (S.me && !isReg) return go(next.startsWith('/') ? next : '/', true);
  app.innerHTML = `<div class="card auth-box"><h1>${isReg ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
    ${isReg && !S.site.registrationOpen ? '<p class="err">Website đang tạm đóng đăng ký.</p>' : ''}
    <form id="af">
      <label class="field"><span>Tên đăng nhập</span><input class="input" name="username" autocomplete="username" required minlength="3" maxlength="20" ${isReg ? 'pattern="[A-Za-z0-9_.\\-]{3,20}" title="3–20 ký tự: chữ không dấu, số, _ . -"' : ''}></label>
      <label class="field"><span>Mật khẩu</span><input class="input" type="password" name="password" autocomplete="${isReg ? 'new-password' : 'current-password'}" required minlength="6" maxlength="72"></label>
      ${isReg ? '<label class="field"><span>Nhập lại mật khẩu</span><input class="input" type="password" name="password2" autocomplete="new-password" required></label>' : ''}
      <div class="err" id="aerr"></div>
      <button class="btn primary block">${isReg ? 'Đăng ký' : 'Đăng nhập'}</button>
    </form>
    <p class="small muted" style="text-align:center;margin-bottom:0">${isReg ? 'Đã có tài khoản? <a href="/dang-nhap" style="color:var(--accent2)">Đăng nhập</a>' : 'Chưa có tài khoản? <a href="/dang-ky" style="color:var(--accent2)">Đăng ký miễn phí</a>'}</p></div>`;
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (isReg && f.password.value !== f.password2.value) { $('#aerr').textContent = 'Hai mật khẩu không khớp'; return; }
    const btn = $('button', f); btn.disabled = true; $('#aerr').textContent = '';
    try {
      const r = await api(isReg ? '/auth/register' : '/auth/login', { method: 'POST', body: { username: f.username.value, password: f.password.value } });
      S.site = await api('/site'); S.me = S.site.me || r.user;
      renderHeader();
      toast(isReg ? `Chào mừng ${r.user.username}!${r.user.role === 'admin' ? ' Bạn là admin đầu tiên của website.' : ''}` : 'Đăng nhập thành công');
      go(next.startsWith('/') && !next.startsWith('//') ? next : '/', true);
    } catch (er) { $('#aerr').textContent = er.message; btn.disabled = false; }
  };
}
async function viewLogin() { authView(false); }
async function viewRegister() { authView(true); }

/* ================= Tủ truyện ================= */
async function viewLibrary(t) {
  setTitle('Tủ truyện');
  if (!S.me) { app.innerHTML = needLogin(); return; }
  const d = await api('/me/library');
  if (t !== navToken) return;
  const tab = location.hash === '#lich-su' ? 'h' : 'f';
  app.innerHTML = `<h1>📚 Tủ truyện</h1><div class="tabs"><a href="#theo-doi" class="${tab === 'f' ? 'on' : ''}" data-tab="f">Đang theo dõi (${d.follows.length})</a>
    <a href="#lich-su" class="${tab === 'h' ? 'on' : ''}" data-tab="h">Lịch sử đọc (${d.history.length})</a></div><div id="lib"></div>`;
  const show = (k) => {
    $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === k));
    const items = k === 'f' ? d.follows : d.history;
    $('#lib').innerHTML = items.length ? `<div class="grid">${items.map((s) => k === 'h'
      ? `<div class="sc"><a href="/truyen/${esc(s.slug)}" class="thumb"><img loading="lazy" src="${esc(s.cover)}" alt=""></a>
        <a class="t" href="/truyen/${esc(s.slug)}">${esc(s.title)}</a><div class="m"><span>Đã đọc ${chapNo(s.readChapter.number)}</span><span>${ago(s.readAt)}</span></div>
        <a class="btn sm primary" href="/doc/${s.readChapter.id}">Đọc tiếp ›</a></div>`
      : seriesCard(s)).join('')}</div>`
      : `<div class="empty">${k === 'f' ? 'Bạn chưa theo dõi truyện nào.' : 'Bạn chưa đọc truyện nào.'}</div>`;
  };
  $$('.tabs a').forEach((a) => (a.onclick = (e) => { e.preventDefault(); e.stopPropagation(); history.replaceState({}, '', a.getAttribute('href')); show(a.dataset.tab); }));
  show(tab);
}

/* ================= Tài khoản & ví ================= */
async function viewAccount(t) {
  setTitle('Tài khoản');
  if (!S.me) { app.innerHTML = needLogin(); return; }
  const w = await api('/me/wallet');
  if (t !== navToken) return;
  S.me.coins = w.coins; renderHeader();
  const st = { pending: '<span class="badge yellow">Chờ duyệt</span>', approved: '<span class="badge green">Đã cộng</span>', rejected: '<span class="badge red">Từ chối</span>' };
  app.innerHTML = `<h1>👤 ${esc(S.me.username)} ${isAdmin() ? '<span class="badge gold">Admin</span>' : ''}</h1>
    <div class="stats" style="margin-bottom:18px"><div class="stat"><div class="v coins">🪙 ${fmt(w.coins)}</div><div class="l">Số xu hiện có</div></div>
      <div class="stat"><div class="v">${fmt(w.purchases.length)}</div><div class="l">Chương đã mua</div></div>
      <div class="stat"><div class="v small" style="font-size:15px">${dt(S.me.createdAt)}</div><div class="l">Ngày tham gia</div></div></div>
    <div class="row"><a class="btn primary" href="/nap-xu">🪙 Nạp xu</a><a class="btn" href="/tu-truyen">📚 Tủ truyện</a><button class="btn" id="pw-btn">🔑 Đổi mật khẩu</button></div>
    <h2>Lịch sử xu</h2>
    ${w.transactions.length ? `<div class="table-wrap"><table><tr><th>Thời gian</th><th>Nội dung</th><th>Thay đổi</th><th>Số dư</th></tr>
      ${w.transactions.map((x) => `<tr><td class="small">${dt(x.created_at)}</td><td>${esc(x.reason)}</td>
      <td style="color:${x.delta > 0 ? 'var(--ok)' : 'var(--danger)'};font-weight:700">${x.delta > 0 ? '+' : ''}${fmt(x.delta)}</td><td>${fmt(x.balance)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">Chưa có giao dịch.</p>'}
    <h2>Yêu cầu nạp xu</h2>
    ${w.topups.length ? `<div class="table-wrap"><table><tr><th>Mã</th><th>Xu</th><th>Số tiền</th><th>Trạng thái</th><th>Ngày</th></tr>
      ${w.topups.map((x) => `<tr><td><span class="code">${esc(x.code)}</span></td><td>${fmt(x.coins)}</td><td>${fmt(x.amount)}đ</td><td>${st[x.status]}</td><td class="small">${dt(x.created_at)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">Chưa có yêu cầu nạp.</p>'}
    <h2>Chương đã mua</h2>
    ${w.purchases.length ? `<div class="table-wrap"><table><tr><th>Truyện</th><th>Chương</th><th>Giá</th><th>Ngày mua</th></tr>
      ${w.purchases.map((x) => `<tr><td><a href="/truyen/${esc(x.slug)}">${esc(x.title)}</a></td><td><a href="/doc/${x.chapterId}" style="color:var(--accent2)">${chapNo(x.number)}</a></td><td>${fmt(x.price)} xu</td><td class="small">${dt(x.created_at)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted">Chưa mua chương nào.</p>'}`;
  $('#pw-btn').onclick = async () => {
    const r = await formBox('Đổi mật khẩu', `<label class="field"><span>Mật khẩu hiện tại</span><input class="input" type="password" name="oldPassword" required autocomplete="current-password"></label>
      <label class="field"><span>Mật khẩu mới</span><input class="input" type="password" name="newPassword" required minlength="6" maxlength="72" autocomplete="new-password"></label>`);
    if (!r) return;
    try { await api('/auth/password', { method: 'POST', body: r }); toast('Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.'); } catch (e) { toastErr(e); }
  };
}

/* ================= Nạp xu ================= */
async function viewTopup(t) {
  setTitle('Nạp xu');
  if (!S.me) { app.innerHTML = needLogin(); return; }
  const info = await api('/topup-info');
  if (t !== navToken) return;
  app.innerHTML = `<h1>🪙 Nạp xu</h1>
    <p class="muted">1 xu = ${fmt(info.coinRate)}đ. Xu dùng để mở khoá các chương trả phí. Bạn đang có <b class="coins">${fmt(S.me.coins)} xu</b>.</p>
    <div class="card" style="max-width:560px">
      <h3 style="margin-top:0">1. Chọn số xu</h3>
      <div class="chips" id="packs">${info.packs.map((p) => `<span class="chip" data-c="${p}">${fmt(p)} xu · ${fmt(p * info.coinRate)}đ</span>`).join('')}</div>
      <form id="tf" style="margin-top:14px"><div class="row"><input class="input grow" type="number" name="coins" min="10" max="1000000" step="1" placeholder="Hoặc nhập số xu" required style="width:auto">
        <button class="btn primary">Tạo yêu cầu nạp</button></div><div class="muted small" id="amount" style="margin-top:6px"></div></form>
      <div id="tresult"></div>
    </div>
    <p class="small muted" style="margin-top:14px">Sau khi chuyển khoản đúng nội dung, admin sẽ kiểm tra và cộng xu (thường trong vài phút đến vài giờ). Xem trạng thái ở <a href="/tai-khoan" style="color:var(--accent2)">Tài khoản</a>.</p>`;
  const f = $('#tf');
  const upd = () => { const n = Number(f.coins.value) || 0; $('#amount').textContent = n ? `Số tiền cần chuyển: ${fmt(n * info.coinRate)}đ` : ''; };
  f.coins.oninput = upd;
  $('#packs').onclick = (e) => { const c = e.target.closest('[data-c]'); if (!c) return; f.coins.value = c.dataset.c; $$('#packs .chip').forEach((x) => x.classList.toggle('on', x === c)); upd(); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('/topups', { method: 'POST', body: { coins: Number(f.coins.value) } });
      $('#tresult').innerHTML = `<h3>2. Chuyển khoản</h3><p>Chuyển <b>${fmt(r.amount)}đ</b> với nội dung <span class="code">${esc(r.code)}</span></p>
        <div class="bank">${esc(r.bankInfo)}</div><p class="small muted">⚠️ Ghi đúng nội dung <b>${esc(r.code)}</b> để admin nhận ra giao dịch của bạn.</p>`;
      toast('Đã tạo yêu cầu nạp xu');
    } catch (er) { toastErr(er); }
  };
}

/* ================= Đăng truyện ================= */
async function viewMySeries(t) {
  setTitle('Truyện tôi đăng');
  if (!S.me) { app.innerHTML = needLogin(); return; }
  const d = await api('/me/series');
  if (t !== navToken) return;
  app.innerHTML = `<div class="row between"><h1>⬆️ Truyện tôi đăng</h1>${S.site.uploadsOpen || isAdmin() ? '<a class="btn primary" href="/dang-truyen/moi">+ Đăng truyện mới</a>' : ''}</div>
    ${!S.site.uploadsOpen ? '<p class="err">Admin đang tạm khoá chức năng đăng truyện.</p>' : ''}
    ${S.site.requireApproval ? '<p class="muted small">Truyện mới cần được admin duyệt trước khi hiện công khai.</p>' : ''}
    <p class="muted small">Bạn nhận ${S.site.uploaderShare}% số xu mỗi khi có người mua chương trả phí của bạn.</p>
    ${d.items.length ? `<div class="table-wrap"><table><tr><th>Truyện</th><th>Chương</th><th>Lượt xem</th><th>Trạng thái</th><th></th></tr>
      ${d.items.map((s) => `<tr><td><a href="/truyen/${esc(s.slug)}"><b>${esc(s.title)}</b></a> <span class="badge ${s.type}">${s.type}</span></td>
        <td>${s.chapters}</td><td>${fmt(s.views)}</td>
        <td>${!s.approved ? '<span class="badge yellow">Chờ duyệt</span>' : s.hidden ? '<span class="badge red">Bị ẩn</span>' : '<span class="badge green">Công khai</span>'}</td>
        <td><a class="btn sm" href="/dang-truyen/${s.id}">⚙️ Quản lý / thêm chương</a></td></tr>`).join('')}</table></div>`
      : '<div class="empty card">Bạn chưa đăng truyện nào. Bấm “Đăng truyện mới” để bắt đầu.</div>'}`;
}

function seriesFormHtml(s = {}) {
  const sel = (obj, cur) => Object.entries(obj).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(v)}</option>`).join('');
  const g = new Set(s.genres || []);
  return `<form id="sf" class="card">
    <div class="grid2">
      <label class="field"><span>Tên truyện *</span><input class="input" name="title" required maxlength="150" value="${esc(s.title || '')}"></label>
      <label class="field"><span>Tên khác</span><input class="input" name="altTitle" maxlength="300" value="${esc(s.altTitle || '')}"></label>
      <label class="field"><span>Tác giả</span><input class="input" name="author" maxlength="100" value="${esc(s.author || '')}"></label>
      <div class="grid2" style="gap:0 10px">
        <label class="field"><span>Loại</span><select class="input" name="type">${sel(S.site.types, s.type || 'manhwa')}</select></label>
        <label class="field"><span>Tình trạng</span><select class="input" name="status">${sel(S.site.statuses, s.status || 'ongoing')}</select></label>
      </div>
    </div>
    <div class="field"><span>Thể loại (tối đa 10)</span><div class="chips">${Object.entries(S.site.genres).map(([k, v]) => `<label class="chip"><input type="checkbox" name="genres" value="${k}" ${g.has(k) ? 'checked' : ''}>${esc(v)}</label>`).join('')}</div></div>
    <label class="field"><span>Giới thiệu</span><textarea class="input" name="description" maxlength="5000" rows="5">${esc(s.description || '')}</textarea></label>
    <div class="field"><span>Ảnh bìa ${s.id ? '(để trống nếu không đổi)' : ''}</span>
      <div class="row" style="align-items:flex-start"><img id="cover-prev" src="${esc(s.cover || '/no-cover.svg')}" style="width:100px;aspect-ratio:5/7;object-fit:cover;border-radius:6px" alt="">
      <input type="file" name="cover" accept="image/*" class="input" style="width:auto;flex:1"></div></div>
    <div class="err" id="sf-err"></div>
    <div class="row"><button class="btn primary">${s.id ? 'Lưu thay đổi' : 'Đăng truyện'}</button><span class="muted small" id="sf-prog"></span></div>
  </form>`;
}
function bindSeriesForm(onDone, id) {
  const f = $('#sf');
  f.cover.onchange = () => { const file = f.cover.files[0]; if (file) $('#cover-prev').src = URL.createObjectURL(file); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(f);
    if (!f.cover.files.length) fd.delete('cover');
    const genres = fd.getAll('genres'); fd.delete('genres'); fd.set('genres', genres.join(','));
    if (genres.length > 10) { $('#sf-err').textContent = 'Chọn tối đa 10 thể loại'; return; }
    const btn = $('button', f); btn.disabled = true; $('#sf-err').textContent = '';
    try {
      const r = await uploadForm(id ? `/series/${id}` : '/series', id ? 'PUT' : 'POST', fd, (p) => { const pr = $('#sf-prog'); if (pr) pr.textContent = `Đang tải ${Math.round(p * 100)}%`; });
      onDone(r);
    } catch (er) { $('#sf-err').textContent = er.message; } finally { btn.disabled = false; const pr = $('#sf-prog'); if (pr) pr.textContent = ''; }
  };
}

async function viewNewSeries() {
  setTitle('Đăng truyện mới');
  if (!S.me) { app.innerHTML = needLogin(); return; }
  app.innerHTML = `<h1>Đăng truyện mới</h1>${seriesFormHtml()}`;
  bindSeriesForm((r) => {
    toast(r.pending ? 'Đã đăng! Truyện đang chờ admin duyệt.' : 'Đã đăng truyện! Giờ hãy thêm chương.');
    go(`/dang-truyen/${r.series.id}`, true);
  });
}

async function viewManageSeries(t, id) {
  if (!S.me) { app.innerHTML = needLogin(); return; }
  const d = await api(`/series/${id}/manage`);
  if (t !== navToken) return;
  const s = d.series;
  setTitle('Quản lý: ' + s.title);
  const nextNo = d.chapters.length ? Math.floor(Math.max(...d.chapters.map((c) => c.number))) + 1 : 1;
  app.innerHTML = `<div class="row between"><h1>⚙️ ${esc(s.title)}</h1><div class="row"><a class="btn" href="/truyen/${esc(s.slug)}">👁 Xem trang truyện</a>
      <button class="btn danger" id="del-series">🗑 Xoá truyện</button></div></div>
    ${!s.approved ? '<p class="badge yellow">Truyện đang chờ admin duyệt — chưa hiện công khai.</p>' : ''}
    <h2>➕ Thêm chương mới</h2>
    <form id="cf" class="card">
      <div class="grid2">
        <div class="grid2" style="gap:0 10px">
          <label class="field"><span>Số chương *</span><input class="input" name="number" type="number" step="0.1" min="0" required value="${nextNo}"></label>
          <label class="field"><span>Giá (xu, 0 = miễn phí)</span><input class="input" name="price" type="number" min="0" max="${S.site.maxChapterPrice}" value="0"></label>
        </div>
        <label class="field"><span>Tên chương (không bắt buộc)</span><input class="input" name="title" maxlength="150"></label>
      </div>
      <div class="dropzone" id="dz">📂 Kéo thả ảnh vào đây hoặc <b>bấm để chọn</b> (chọn nhiều ảnh cùng lúc)<br>
        <span class="small">Ảnh tự sắp theo tên file (1, 2, 3… 10). Ảnh tự nén WebP + cắt dải dài cho đọc mượt.</span>
        <input type="file" id="files" accept="image/*" multiple hidden></div>
      <div class="thumbs" id="thumbs"></div>
      <div id="cprog" class="hidden" style="margin-top:12px"><div class="progress"><div></div></div><div class="small muted" id="cprog-t"></div></div>
      <div class="err" id="cf-err"></div>
      <div class="row"><button class="btn primary" id="cf-btn">⬆️ Đăng chương</button><button type="button" class="btn ghost" id="clear-files">Xoá hết ảnh</button><span class="muted small" id="fcount"></span></div>
    </form>
    <h2>Danh sách chương (${d.chapters.length})</h2>
    ${d.chapters.length ? `<div class="table-wrap"><table><tr><th>Chương</th><th>Tên</th><th>Ảnh</th><th>Giá</th><th>Xem</th><th>Trạng thái</th><th></th></tr>
      ${d.chapters.map((c) => `<tr data-id="${c.id}" data-number="${c.number}" data-price="${c.price}" data-title="${esc(c.title)}">
        <td><a href="/doc/${c.id}" style="color:var(--accent2)">${chapNo(c.number)}</a></td><td>${esc(c.title)}</td><td>${c.pages}</td>
        <td>${c.price ? `<span class="coins">${fmt(c.price)} xu</span>` : 'Miễn phí'}</td><td>${fmt(c.views)}</td>
        <td>${c.hidden ? '<span class="badge red">Ẩn</span>' : '<span class="badge green">Hiện</span>'}</td>
        <td><div class="row"><button class="btn sm" data-act="edit">Sửa</button><button class="btn sm" data-act="toggle">${c.hidden ? 'Hiện' : 'Ẩn'}</button>
        <button class="btn sm danger" data-act="del">Xoá</button></div></td></tr>`).join('')}</table></div>` : '<p class="muted">Chưa có chương nào.</p>'}
    <h2>✏️ Sửa thông tin truyện</h2>${seriesFormHtml(s)}`;

  bindSeriesForm(() => { toast('Đã lưu'); render(); }, s.id);
  $('#del-series').onclick = async () => {
    if (!await confirmBox(`Xoá vĩnh viễn truyện <b>${esc(s.title)}</b> cùng toàn bộ chương và ảnh? Không thể hoàn tác!`, { danger: true, okText: 'Xoá vĩnh viễn' })) return;
    try { await api(`/series/${s.id}`, { method: 'DELETE' }); toast('Đã xoá truyện'); go('/dang-truyen', true); } catch (e) { toastErr(e); }
  };

  // ----- Chọn ảnh -----
  let files = [];
  const dz = $('#dz'); const input = $('#files');
  const addFiles = (list) => {
    const imgs = [...list].filter((f) => f.type.startsWith('image/'));
    files = files.concat(imgs).sort((a, b) => natural(a.name, b.name));
    drawThumbs();
  };
  const drawThumbs = () => {
    $$('#thumbs img').forEach((i) => URL.revokeObjectURL(i.src));
    $('#thumbs').innerHTML = files.map((f, i) => `<div class="tb"><img src="${URL.createObjectURL(f)}" alt=""><span>${i + 1}. ${esc(f.name)}</span><button type="button" data-rm="${i}" title="Bỏ ảnh">×</button></div>`).join('');
    const size = files.reduce((n, f) => n + f.size, 0);
    $('#fcount').textContent = files.length ? `${files.length} ảnh · ${bytes(size)}` : '';
  };
  dz.onclick = () => input.click();
  input.onchange = () => { addFiles(input.files); input.value = ''; };
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('over'); };
  dz.ondragleave = () => dz.classList.remove('over');
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove('over'); addFiles(e.dataTransfer.files); };
  $('#thumbs').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(Number(b.dataset.rm), 1); drawThumbs(); } };
  $('#clear-files').onclick = () => { files = []; drawThumbs(); };
  cleanups.push(() => $$('#thumbs img').forEach((i) => URL.revokeObjectURL(i.src)));

  $('#cf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (!files.length) { $('#cf-err').textContent = 'Bạn chưa chọn ảnh nào'; return; }
    if (files.length > 300) { $('#cf-err').textContent = 'Tối đa 300 ảnh mỗi chương'; return; }
    const big = files.find((x) => x.size > 20 * 1024 * 1024);
    if (big) { $('#cf-err').textContent = `Ảnh "${big.name}" lớn hơn 20MB`; return; }
    const fd = new FormData();
    fd.set('number', f.number.value); fd.set('price', f.price.value); fd.set('title', f.title.value);
    for (const file of files) fd.append('pages', file, file.name);
    $('#cf-btn').disabled = true; $('#cf-err').textContent = ''; $('#cprog').classList.remove('hidden');
    const bar = $('#cprog .progress div');
    try {
      const r = await uploadForm(`/series/${s.id}/chapters`, 'POST', fd, (p) => {
        bar.style.width = `${Math.round(p * 100)}%`;
        $('#cprog-t').textContent = p < 1 ? `Đang tải lên ${Math.round(p * 100)}%…` : 'Đang nén và xử lý ảnh trên máy chủ, đợi chút…';
      });
      toast(`Đã đăng chương (${r.pages} ảnh)`);
      render();
    } catch (er) { $('#cf-err').textContent = er.message; $('#cf-btn').disabled = false; $('#cprog').classList.add('hidden'); }
  };

  // ----- Sửa / ẩn / xoá chương -----
  const onAct = async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const tr = b.closest('tr'); const cid = tr.dataset.id;
    try {
      if (b.dataset.act === 'edit') {
        const r = await formBox('Sửa chương', `<label class="field"><span>Số chương</span><input class="input" name="number" type="number" step="0.1" value="${tr.dataset.number}" required></label>
          <label class="field"><span>Tên chương</span><input class="input" name="title" maxlength="150" value="${tr.dataset.title}"></label>
          <label class="field"><span>Giá (xu)</span><input class="input" name="price" type="number" min="0" max="${S.site.maxChapterPrice}" value="${tr.dataset.price}"></label>`);
        if (!r) return;
        await api('/chapters/' + cid, { method: 'PUT', body: { number: Number(r.number), title: r.title, price: Number(r.price) } });
      } else if (b.dataset.act === 'toggle') {
        await api('/chapters/' + cid, { method: 'PUT', body: { hidden: b.textContent === 'Ẩn' } });
      } else if (b.dataset.act === 'del') {
        if (!await confirmBox(`Xoá ${chapNo(tr.dataset.number)}? Ảnh sẽ bị xoá vĩnh viễn.`, { danger: true, okText: 'Xoá' })) return;
        await api('/chapters/' + cid, { method: 'DELETE' });
      }
      toast('Đã cập nhật'); render();
    } catch (er) { toastErr(er); }
  };
  app.addEventListener('click', onAct);
  cleanups.push(() => app.removeEventListener('click', onAct));
}

/* ================= Quản trị ================= */
const ADMIN_TABS = [
  ['', 'Tổng quan'], ['cai-dat', 'Cài đặt & bảo trì'], ['thanh-vien', 'Thành viên'], ['truyen', 'Truyện'],
  ['nap-xu', 'Nạp xu'], ['bao-cao', 'Báo cáo'], ['binh-luan', 'Bình luận'], ['hieu-nang', 'Hiệu năng / chống lag'], ['nhat-ky', 'Nhật ký'],
];
async function viewAdmin(t, tab = '') {
  setTitle('Quản trị');
  if (!S.me) { app.innerHTML = needLogin(); return; }
  if (!isAdmin()) { app.innerHTML = '<div class="empty"><h2>⛔ Chỉ admin mới vào được trang này</h2></div>'; return; }
  const stats = await api('/admin/stats');
  if (t !== navToken) return;
  const badge = { 'nap-xu': stats.pendingTopups, 'bao-cao': stats.openReports, truyen: stats.pendingSeries };
  app.innerHTML = `<h1>🛡️ Quản trị</h1><div class="tabs">${ADMIN_TABS.map(([k, v]) => `<a href="/admin${k ? '/' + k : ''}" class="${k === tab ? 'on' : ''}">${v}${badge[k] ? `<span class="badge">${badge[k]}</span>` : ''}</a>`).join('')}</div><div id="adm"></div>`;
  const box = $('#adm');
  const fn = { '': admOverview, 'cai-dat': admSettings, 'thanh-vien': admUsers, truyen: admSeries, 'nap-xu': admTopups, 'bao-cao': admReports, 'binh-luan': admComments, 'hieu-nang': admPerf, 'nhat-ky': admLogs }[tab];
  if (!fn) { box.innerHTML = '<p>Không có mục này.</p>'; return; }
  await fn(box, t, stats);
}
const reloadAdmin = () => render();

function maintSwitch() {
  const on = S.site.maintenance;
  return `<div class="switch-big ${on ? 'on' : ''}"><div><b style="font-size:17px">🛠️ Chế độ bảo trì: ${on ? '<span style="color:var(--warn)">ĐANG BẬT</span>' : 'đang tắt'}</b>
    <div class="muted small">Khi bật, chỉ admin dùng được website. Người khác thấy thông báo bảo trì.</div></div>
    <button class="btn ${on ? 'primary' : 'warn'}" id="maint-toggle">${on ? 'Tắt bảo trì' : 'Bật bảo trì'}</button></div>`;
}
function bindMaint() {
  $('#maint-toggle').onclick = async () => {
    const on = !S.site.maintenance;
    if (on && !await confirmBox('Bật bảo trì? Mọi người (trừ admin) sẽ không dùng được website cho tới khi bạn tắt.', { okText: 'Bật bảo trì' })) return;
    try { await setSettings({ maintenance: on }); toast(on ? 'Đã BẬT bảo trì' : 'Đã TẮT bảo trì'); reloadAdmin(); } catch (e) { toastErr(e); }
  };
}

async function admOverview(box, t, st) {
  const card = (v, l, cls = '') => `<div class="stat ${cls}"><div class="v">${v}</div><div class="l">${l}</div></div>`;
  box.innerHTML = `${maintSwitch()}<div class="stats">
    ${card(fmt(st.users), `Thành viên (+${st.newUsers24h} trong 24h)`)}
    ${card(fmt(st.readers24h), 'Người đọc trong 24h')}
    ${card(fmt(st.series), 'Truyện')}
    ${card(fmt(st.chapters), `Chương (+${st.newChapters24h} trong 24h)`)}
    ${card(fmt(st.pendingSeries), 'Truyện chờ duyệt', st.pendingSeries ? 'warn' : '')}
    ${card(fmt(st.pendingTopups), 'Yêu cầu nạp chờ duyệt', st.pendingTopups ? 'warn' : '')}
    ${card(fmt(st.openReports), 'Báo cáo chưa xử lý', st.openReports ? 'bad' : '')}
    ${card(fmt(st.lockedUsers), 'Tài khoản bị khoá')}
    ${card(fmt(st.revenue) + 'đ', `Doanh thu nạp (${fmt(st.coinsSold)} xu)`, 'good')}
    ${card(fmt(st.purchases24h), 'Lượt mua chương 24h')}
    ${card(fmt(st.comments), 'Bình luận')}
  </div>`;
  bindMaint();
}

async function admSettings(box, t) {
  const s = await api('/admin/settings');
  if (t !== navToken) return;
  const chk = (k, label) => `<label class="check"><input type="checkbox" name="${k}" ${s[k] === '1' ? 'checked' : ''}> ${label}</label>`;
  box.innerHTML = `${maintSwitch()}<form id="setf" class="card">
    <label class="field"><span>Thông báo khi bảo trì</span><textarea class="input" name="maintenance_msg" maxlength="500" rows="2">${esc(s.maintenance_msg)}</textarea></label>
    <label class="field"><span>Tên website</span><input class="input" name="site_name" maxlength="60" value="${esc(s.site_name)}"></label>
    <label class="field"><span>Dòng thông báo đầu trang (để trống = ẩn)</span><input class="input" name="announce" maxlength="300" value="${esc(s.announce)}"></label>
    <h3>Thành viên & đăng truyện</h3>
    ${chk('registration_open', 'Cho phép đăng ký tài khoản mới')}
    ${chk('uploads_open', 'Cho phép thành viên đăng truyện / chương')}
    ${chk('require_approval', 'Truyện mới phải được admin duyệt mới hiện công khai')}
    <h3>Xu & mua chương</h3>
    <div class="grid2">
      <label class="field"><span>Tỉ giá: 1 xu = ? VND</span><input class="input" type="number" min="1" name="coin_rate" value="${esc(s.coin_rate)}"></label>
      <label class="field"><span>Người đăng nhận bao nhiêu % khi bán chương</span><input class="input" type="number" min="0" max="100" name="uploader_share" value="${esc(s.uploader_share)}"></label>
      <label class="field"><span>Giá tối đa mỗi chương (xu)</span><input class="input" type="number" min="0" name="max_chapter_price" value="${esc(s.max_chapter_price)}"></label>
    </div>
    <label class="field"><span>Thông tin chuyển khoản (hiện ở trang nạp xu)</span><textarea class="input" name="bank_info" rows="4" maxlength="1000">${esc(s.bank_info)}</textarea></label>
    <button class="btn primary">💾 Lưu cài đặt</button></form>`;
  bindMaint();
  $('#setf').onsubmit = async (e) => {
    e.preventDefault();
    const o = Object.fromEntries(new FormData(e.target));
    for (const c of $$('#setf input[type=checkbox]')) o[c.name] = c.checked;
    try { await setSettings(o); toast('Đã lưu cài đặt'); } catch (er) { toastErr(er); }
  };
}

async function admUsers(box, t) {
  const p = Object.fromEntries(new URLSearchParams(location.search));
  const d = await api('/admin/users' + qs(p));
  if (t !== navToken) return;
  box.innerHTML = `<form class="filters" id="uf"><input class="input" name="q" placeholder="Tìm tên đăng nhập" value="${esc(p.q || '')}">
    <select class="input" name="filter"><option value="">Tất cả</option><option value="locked" ${p.filter === 'locked' ? 'selected' : ''}>Đang bị khoá</option><option value="admin" ${p.filter === 'admin' ? 'selected' : ''}>Admin</option></select>
    <button class="btn primary">Tìm</button></form><p class="muted small">${fmt(d.total)} tài khoản</p>
    <div class="table-wrap"><table><tr><th>ID</th><th>Tên</th><th>Quyền</th><th>Xu</th><th>Truyện</th><th>Trạng thái</th><th>Đăng nhập gần nhất</th><th>Thao tác</th></tr>
    ${d.items.map((u) => `<tr data-id="${u.id}" data-name="${esc(u.username)}">
      <td>${u.id}</td><td><b>${esc(u.username)}</b></td><td>${u.role === 'admin' ? '<span class="badge gold">Admin</span>' : 'Thành viên'}</td>
      <td class="coins">${fmt(u.coins)}</td><td>${u.series}</td>
      <td>${u.locked ? `<span class="badge red" title="${esc(u.lockReason)}">Bị khoá${u.lockedUntil ? ' đến ' + new Date(u.lockedUntil).toLocaleDateString('vi-VN') : ''}</span><div class="small muted">${esc(u.lockReason || '')}</div>` : '<span class="badge green">Hoạt động</span>'}</td>
      <td class="small">${dt(u.lastLogin)}</td>
      <td><div class="row">${u.locked ? '<button class="btn sm primary" data-a="unlock">Mở khoá</button>' : '<button class="btn sm danger" data-a="lock">Khoá</button>'}
        <button class="btn sm" data-a="coins">± Xu</button>
        <button class="btn sm" data-a="role">${u.role === 'admin' ? 'Bỏ admin' : 'Cho admin'}</button>
        <button class="btn sm" data-a="logout" title="Đăng xuất khỏi mọi thiết bị">Đá phiên</button>
        <button class="btn sm" data-a="pw">Đặt lại MK</button></div></td></tr>`).join('')}</table></div>
    ${pager(d.page, d.pages, (n) => '/admin/thanh-vien' + qs({ ...p, page: n }))}`;
  $('#uf').onsubmit = (e) => { e.preventDefault(); go('/admin/thanh-vien' + qs(Object.fromEntries(new FormData(e.target)))); };
  box.onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const tr = b.closest('tr'); const id = tr.dataset.id; const name = tr.dataset.name;
    try {
      if (b.dataset.a === 'lock') {
        const r = await formBox(`Khoá tài khoản ${esc(name)}`, `<label class="field"><span>Lý do</span><input class="input" name="reason" maxlength="300" placeholder="VD: spam, đăng nội dung vi phạm" required></label>
          <label class="field"><span>Thời hạn</span><select class="input" name="days"><option value="1">1 ngày</option><option value="3">3 ngày</option><option value="7">7 ngày</option><option value="30">30 ngày</option><option value="0" selected>Vĩnh viễn</option></select></label>`, { okText: 'Khoá', danger: true });
        if (!r) return;
        await api(`/admin/users/${id}/lock`, { method: 'POST', body: { reason: r.reason, days: Number(r.days) } });
      } else if (b.dataset.a === 'unlock') {
        await api(`/admin/users/${id}/unlock`, { method: 'POST' });
      } else if (b.dataset.a === 'coins') {
        const r = await formBox(`Cộng / trừ xu: ${esc(name)}`, `<label class="field"><span>Số xu (số âm để trừ)</span><input class="input" type="number" name="delta" required></label>
          <label class="field"><span>Lý do</span><input class="input" name="reason" maxlength="200" placeholder="VD: tặng sự kiện, hoàn xu"></label>`);
        if (!r) return;
        await api(`/admin/users/${id}/coins`, { method: 'POST', body: { delta: Number(r.delta), reason: r.reason } });
      } else if (b.dataset.a === 'role') {
        const toAdmin = b.textContent === 'Cho admin';
        if (!await confirmBox(toAdmin ? `Cấp quyền ADMIN cho <b>${esc(name)}</b>? Người này sẽ có toàn quyền quản trị.` : `Bỏ quyền admin của <b>${esc(name)}</b>?`)) return;
        await api(`/admin/users/${id}/role`, { method: 'POST', body: { role: toAdmin ? 'admin' : 'user' } });
      } else if (b.dataset.a === 'logout') {
        await api(`/admin/users/${id}/logout-all`, { method: 'POST' });
      } else if (b.dataset.a === 'pw') {
        const r = await formBox(`Đặt lại mật khẩu: ${esc(name)}`, `<label class="field"><span>Mật khẩu mới</span><input class="input" name="password" minlength="6" maxlength="72" required></label>`);
        if (!r) return;
        await api(`/admin/users/${id}/password`, { method: 'POST', body: { password: r.password } });
      }
      toast('Đã cập nhật'); reloadAdmin();
    } catch (er) { toastErr(er); }
  };
}

async function admSeries(box, t) {
  const p = Object.fromEntries(new URLSearchParams(location.search));
  const d = await api('/admin/series' + qs(p));
  if (t !== navToken) return;
  box.innerHTML = `<form class="filters" id="sf2"><input class="input" name="q" placeholder="Tìm tên truyện" value="${esc(p.q || '')}">
    <select class="input" name="filter"><option value="">Tất cả</option><option value="pending" ${p.filter === 'pending' ? 'selected' : ''}>Chờ duyệt</option><option value="hidden" ${p.filter === 'hidden' ? 'selected' : ''}>Đã ẩn</option></select>
    <button class="btn primary">Tìm</button></form><p class="muted small">${fmt(d.total)} truyện</p>
    <div class="table-wrap"><table><tr><th>Truyện</th><th>Người đăng</th><th>Chương</th><th>Xem</th><th>Trạng thái</th><th>Thao tác</th></tr>
    ${d.items.map((s) => `<tr data-id="${s.id}" data-title="${esc(s.title)}"><td><a href="/truyen/${esc(s.slug)}"><b>${esc(s.title)}</b></a> <span class="badge ${s.type}">${s.type}</span></td>
      <td>${esc(s.uploader)}</td><td>${s.chapters}</td><td>${fmt(s.views)}</td>
      <td>${!s.approved ? '<span class="badge yellow">Chờ duyệt</span>' : ''}${s.hidden ? '<span class="badge red">Ẩn</span>' : ''}${s.approved && !s.hidden ? '<span class="badge green">Công khai</span>' : ''}</td>
      <td><div class="row">${!s.approved ? '<button class="btn sm primary" data-a="approve">Duyệt</button>' : ''}
        <button class="btn sm" data-a="hide">${s.hidden ? 'Hiện' : 'Ẩn'}</button>
        <a class="btn sm" href="/dang-truyen/${s.id}">Sửa</a><button class="btn sm danger" data-a="del">Xoá</button></div></td></tr>`).join('')}</table></div>
    ${pager(d.page, d.pages, (n) => '/admin/truyen' + qs({ ...p, page: n }))}`;
  $('#sf2').onsubmit = (e) => { e.preventDefault(); go('/admin/truyen' + qs(Object.fromEntries(new FormData(e.target)))); };
  $('#sf2 select').onchange = () => $('#sf2').requestSubmit();
  box.onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const tr = b.closest('tr'); const id = tr.dataset.id;
    try {
      if (b.dataset.a === 'approve') await api(`/admin/series/${id}/approve`, { method: 'POST', body: {} });
      if (b.dataset.a === 'hide') await api(`/admin/series/${id}/hide`, { method: 'POST', body: { hidden: b.textContent === 'Ẩn' } });
      if (b.dataset.a === 'del') {
        if (!await confirmBox(`Xoá vĩnh viễn <b>${esc(tr.dataset.title)}</b> và mọi chương?`, { danger: true, okText: 'Xoá' })) return;
        await api(`/series/${id}`, { method: 'DELETE' });
      }
      toast('Đã cập nhật'); reloadAdmin();
    } catch (er) { toastErr(er); }
  };
}

async function admTopups(box, t) {
  const p = Object.fromEntries(new URLSearchParams(location.search));
  if (p.status === undefined) p.status = 'pending';
  const d = await api('/admin/topups' + qs(p));
  if (t !== navToken) return;
  const st = { pending: '<span class="badge yellow">Chờ duyệt</span>', approved: '<span class="badge green">Đã duyệt</span>', rejected: '<span class="badge red">Từ chối</span>' };
  box.innerHTML = `<form class="filters" id="tf2"><input class="input" name="q" placeholder="Mã nạp hoặc tên" value="${esc(p.q || '')}">
    <select class="input" name="status"><option value="pending" ${p.status === 'pending' ? 'selected' : ''}>Chờ duyệt</option><option value="approved" ${p.status === 'approved' ? 'selected' : ''}>Đã duyệt</option>
    <option value="rejected" ${p.status === 'rejected' ? 'selected' : ''}>Từ chối</option><option value="all" ${p.status === 'all' ? 'selected' : ''}>Tất cả</option></select>
    <button class="btn primary">Tìm</button></form>
    <p class="muted small">Đối chiếu sao kê ngân hàng: thấy tiền vào đúng <b>số tiền</b> và <b>nội dung (mã nạp)</b> thì bấm Duyệt để cộng xu.</p>
    ${d.items.length ? `<div class="table-wrap"><table><tr><th>Mã nạp</th><th>Thành viên</th><th>Xu</th><th>Số tiền</th><th>Ghi chú</th><th>Ngày tạo</th><th>Trạng thái</th><th></th></tr>
    ${d.items.map((x) => `<tr data-id="${x.id}"><td><span class="code">${esc(x.code)}</span></td><td>${esc(x.username)}</td><td class="coins">${fmt(x.coins)}</td><td><b>${fmt(x.amount)}đ</b></td>
      <td class="small">${esc(x.note)}</td><td class="small">${dt(x.created_at)}</td><td>${st[x.status]}${x.handler ? `<div class="small muted">bởi ${esc(x.handler)}</div>` : ''}</td>
      <td>${x.status === 'pending' ? '<div class="row"><button class="btn sm primary" data-a="approve">Duyệt</button><button class="btn sm danger" data-a="reject">Từ chối</button></div>' : ''}</td></tr>`).join('')}</table></div>`
      : '<div class="empty">Không có yêu cầu nào.</div>'}
    ${pager(d.page, d.pages, (n) => '/admin/nap-xu' + qs({ ...p, page: n }))}`;
  $('#tf2').onsubmit = (e) => { e.preventDefault(); go('/admin/nap-xu' + qs(Object.fromEntries(new FormData(e.target)))); };
  $('#tf2 select').onchange = () => $('#tf2').requestSubmit();
  box.onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const id = b.closest('tr').dataset.id;
    if (b.dataset.a === 'reject' && !await confirmBox('Từ chối yêu cầu nạp này?', { danger: true, okText: 'Từ chối' })) return;
    try { await api(`/admin/topups/${id}/${b.dataset.a}`, { method: 'POST' }); toast(b.dataset.a === 'approve' ? 'Đã cộng xu' : 'Đã từ chối'); reloadAdmin(); } catch (er) { toastErr(er); }
  };
}

async function admReports(box, t) {
  const status = new URLSearchParams(location.search).get('status') === 'done' ? 'done' : 'open';
  const d = await api('/admin/reports?status=' + status);
  if (t !== navToken) return;
  const tl = { series: 'Truyện', chapter: 'Chương', comment: 'Bình luận' };
  box.innerHTML = `<div class="row" style="margin-bottom:12px"><a class="chip ${status === 'open' ? 'on' : ''}" href="/admin/bao-cao">Chưa xử lý</a><a class="chip ${status === 'done' ? 'on' : ''}" href="/admin/bao-cao?status=done">Đã xử lý</a></div>
    ${d.items.length ? `<div class="table-wrap"><table><tr><th>Loại</th><th>Nội dung bị báo cáo</th><th>Lý do</th><th>Người báo</th><th>Ngày</th><th></th></tr>
    ${d.items.map((r) => `<tr data-id="${r.id}"><td>${tl[r.target_type]}</td><td>${r.link ? `<a href="${esc(r.link)}" style="color:var(--accent2)">${esc(r.label)}</a>` : esc(r.label)}</td>
      <td>${esc(r.reason)}</td><td>${esc(r.username)}</td><td class="small">${dt(r.created_at)}</td>
      <td>${r.status === 'open' ? '<button class="btn sm primary" data-a="done">Đã xử lý</button>' : ''}</td></tr>`).join('')}</table></div>` : '<div class="empty">Không có báo cáo nào 🎉</div>'}`;
  box.onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try { await api(`/admin/reports/${b.closest('tr').dataset.id}/resolve`, { method: 'POST' }); reloadAdmin(); } catch (er) { toastErr(er); }
  };
}

async function admComments(box, t) {
  const d = await api('/admin/comments');
  if (t !== navToken) return;
  box.innerHTML = d.items.length ? `<div class="table-wrap"><table><tr><th>Thành viên</th><th>Bình luận</th><th>Truyện</th><th>Lúc</th><th></th></tr>
    ${d.items.map((c) => `<tr data-id="${c.id}"><td><b>${esc(c.username)}</b></td><td style="max-width:420px;word-break:break-word">${esc(c.body)}</td>
      <td><a href="/truyen/${esc(c.slug)}">${esc(c.title)}</a></td><td class="small">${ago(c.created_at)}</td>
      <td><button class="btn sm danger" data-a="del">Xoá</button></td></tr>`).join('')}</table></div>` : '<div class="empty">Chưa có bình luận.</div>';
  box.onclick = async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try { await api('/comments/' + b.closest('tr').dataset.id, { method: 'DELETE' }); b.closest('tr').remove(); toast('Đã xoá'); } catch (er) { toastErr(er); }
  };
}

async function admPerf(box, t) {
  async function draw() {
    const p = await api('/admin/perf');
    if (t !== navToken) return;
    const lag = p.loopDelay.p99;
    const lagCls = lag > 100 ? 'bad' : lag > 40 ? 'warn' : 'good';
    const memCls = p.memory.rss > 450 * 1024 * 1024 ? 'bad' : p.memory.rss > 300 * 1024 * 1024 ? 'warn' : 'good';
    const diskCls = p.disk && p.disk.free < p.disk.total * 0.1 ? 'bad' : '';
    const max = Math.max(1, ...p.perMinute.map((x) => x.n));
    const card = (v, l, cls = '') => `<div class="stat ${cls}"><div class="v">${v}</div><div class="l">${l}</div></div>`;
    const totalImg = p.storage.pages.bytes + p.storage.covers.bytes;
    $('#perf').innerHTML = `<div class="stats">
      ${card(lag + ' ms', 'Độ trễ xử lý (p99) — dưới 40ms là mượt', lagCls)}
      ${card(p.avgMs + ' ms', 'Thời gian phản hồi trung bình')}
      ${card(bytes(p.memory.rss), 'RAM đang dùng', memCls)}
      ${card(dur(p.uptime), 'Đã chạy liên tục')}
      ${card(fmt(p.requests), `Request (${fmt(p.errors)} lỗi)`, p.errors ? 'warn' : '')}
      ${card(`${p.cache.hits}/${p.cache.hits + p.cache.misses}`, 'Cache trúng / tổng')}
      ${card(bytes(totalImg), `Ảnh (${fmt(p.storage.pages.files + p.storage.covers.files)} file)`)}
      ${card(bytes(p.storage.db), 'Cơ sở dữ liệu')}
      ${p.disk ? card(bytes(p.disk.free), `Ổ đĩa còn trống / ${bytes(p.disk.total)}`, diskCls) : ''}
      ${card(fmt(p.sessions), 'Phiên đăng nhập')}
    </div>
    <h3>Lượt truy cập mỗi phút (60 phút gần nhất)</h3>
    <div class="card"><div class="bars">${p.perMinute.map((x) => `<div style="height:${(x.n / max) * 100}%" title="${x.n} request"></div>`).join('') || '<span class="muted small">Chưa có dữ liệu</span>'}</div></div>
    <h3>Request chậm nhất gần đây</h3>
    ${p.slow.length ? `<div class="table-wrap"><table><tr><th>Thời gian xử lý</th><th>Đường dẫn</th><th>Mã</th><th>Lúc</th></tr>
      ${p.slow.map((x) => `<tr><td><b style="color:${x.ms > 1000 ? 'var(--danger)' : 'var(--warn)'}">${fmt(x.ms)} ms</b></td><td class="small">${esc(x.method)} ${esc(x.url)}</td><td>${x.status}</td><td class="small">${ago(x.at)}</td></tr>`).join('')}</table></div>`
      : '<p class="muted small">Không có request nào chậm (&gt; 200ms). Tuyệt vời!</p>'}
    <p class="small muted">Node ${esc(p.node)} · tự làm mới mỗi 5 giây</p>`;
  }
  box.innerHTML = `<div class="card" style="margin-bottom:16px"><b>🧹 Công cụ sửa lag</b>
    <p class="muted small" style="margin:4px 0 12px">Website đã tự nén ảnh WebP, cache trang chủ, lazy-load ảnh và giới hạn spam. Khi thấy chậm, bấm lần lượt các nút dưới đây:</p>
    <div class="row">
      <button class="btn" data-tool="clear-cache" title="Làm mới dữ liệu cache trong RAM">♻️ Xoá cache</button>
      <button class="btn" data-tool="optimize-db" title="Dồn & sắp xếp lại cơ sở dữ liệu">⚡ Tối ưu cơ sở dữ liệu</button>
      <button class="btn" data-tool="clean-sessions">🔑 Dọn phiên hết hạn</button>
      <button class="btn" data-tool="clean-files" title="Xoá ảnh của truyện/chương đã xoá, file tải lên dở">🗑️ Dọn file rác</button>
    </div></div><div id="perf"><div class="loading">Đang đo…</div></div>`;
  box.onclick = async (e) => {
    const b = e.target.closest('[data-tool]'); if (!b) return;
    b.disabled = true;
    try { const r = await api('/admin/perf/' + b.dataset.tool, { method: 'POST' }); toast(r.message); await draw(); } catch (er) { toastErr(er); } finally { b.disabled = false; }
  };
  await draw();
  const timer = setInterval(() => draw().catch(() => {}), 5000);
  cleanups.push(() => clearInterval(timer));
}

async function admLogs(box, t) {
  const d = await api('/admin/logs');
  if (t !== navToken) return;
  box.innerHTML = d.items.length ? `<div class="table-wrap"><table><tr><th>Lúc</th><th>Admin</th><th>Hành động</th><th>Chi tiết</th></tr>
    ${d.items.map((l) => `<tr><td class="small">${dt(l.created_at)}</td><td>${esc(l.username || '—')}</td><td><span class="badge">${esc(l.action)}</span></td><td class="small">${esc(l.detail)}</td></tr>`).join('')}</table></div>`
    : '<div class="empty">Chưa có hoạt động nào.</div>';
}

/* ================= Khởi động ================= */
(async function boot() {
  $('#year').textContent = new Date().getFullYear();
  for (let i = 0; ; i++) {
    try { S.site = await (await fetch('/api/site', { credentials: 'same-origin' })).json(); break; }
    catch { if (i > 3) { app.innerHTML = '<div class="empty"><h2>Không kết nối được máy chủ</h2><a class="btn" href="/">Thử lại</a></div>'; return; } await new Promise((r) => setTimeout(r, 1500)); }
  }
  S.me = S.site.me;
  renderHeader();
  render();
})();
