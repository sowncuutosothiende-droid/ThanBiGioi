'use strict';
/* Xử lý ảnh bằng sharp: mọi ảnh tải lên được đổi sang WebP, thu nhỏ về chiều ngang hợp lý
 * và cắt các dải dài (manhwa) thành nhiều đoạn -> trang tải nhanh hơn rất nhiều, đỡ lag. */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { DATA_DIR } = require('./db');
const { randomToken, HttpError } = require('./util');

sharp.cache(false);          // không giữ ảnh trong RAM
sharp.concurrency(2);        // máy chủ nhỏ: đừng ăn hết CPU

const PAGE_WIDTH = 1000;     // chiều ngang tối đa của trang truyện
const SLICE_HEIGHT = 3000;   // dải cao hơn mức này sẽ bị cắt thành nhiều ảnh
const QUALITY = 80;

async function readMeta(file) {
  try {
    const m = await sharp(file, { limitInputPixels: 300e6 }).metadata();
    if (!m.width || !m.height) throw new Error('bad');
    // ảnh xoay theo EXIF: hoán đổi kích thước
    if (m.orientation && m.orientation >= 5) return { width: m.height, height: m.width };
    return { width: m.width, height: m.height };
  } catch {
    throw new HttpError(400, `File "${path.basename(file)}" không phải ảnh hợp lệ`);
  }
}

async function processCover(tmpFile) {
  await readMeta(tmpFile);
  const name = `${randomToken(9)}.webp`;
  await sharp(tmpFile, { limitInputPixels: 300e6 }).rotate()
    .resize(360, 504, { fit: 'cover', position: 'attention' })
    .webp({ quality: 82 }).toFile(path.join(DATA_DIR, 'covers', name));
  return name;
}

/* Trả về [{f, w, h}] theo đúng thứ tự file truyền vào. */
async function processPages(tmpFiles, dir) {
  const outDir = path.join(DATA_DIR, 'pages', dir);
  fs.mkdirSync(outDir, { recursive: true });
  const pages = [];
  let n = 0;
  for (const file of tmpFiles) {
    const { width, height } = await readMeta(file);
    const tw = Math.min(width, PAGE_WIDTH);
    const scale = tw / width;
    const th = Math.max(1, Math.round(height * scale));
    // số đoạn cần cắt (theo chiều cao sau khi thu nhỏ)
    const slices = Math.max(1, Math.ceil(th / SLICE_HEIGHT));
    const srcSlice = Math.ceil(height / slices);
    for (let i = 0; i < slices; i++) {
      const top = i * srcSlice;
      const h = Math.min(srcSlice, height - top);
      if (h <= 0) break;
      const f = `${String(++n).padStart(3, '0')}-${randomToken(6)}.webp`;
      let img = sharp(file, { limitInputPixels: 300e6 }).rotate();
      if (slices > 1) img = img.extract({ left: 0, top, width, height: h });
      const info = await img.resize({ width: tw, withoutEnlargement: true })
        .webp({ quality: QUALITY, effort: 4 }).toFile(path.join(outDir, f));
      pages.push({ f, w: info.width, h: info.height });
    }
  }
  return pages;
}

function removeChapterDir(dir) {
  if (!dir || !/^[A-Za-z0-9_-]+$/.test(dir)) return;
  fs.rmSync(path.join(DATA_DIR, 'pages', dir), { recursive: true, force: true });
}
function removeCover(name) {
  if (!name || !/^[A-Za-z0-9_-]+\.webp$/.test(name)) return;
  fs.rmSync(path.join(DATA_DIR, 'covers', name), { force: true });
}
function cleanupTmp(files) {
  for (const f of files || []) fs.rm(f.path || f, { force: true }, () => {});
}

module.exports = { processCover, processPages, removeChapterDir, removeCover, cleanupTmp };
