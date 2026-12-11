"""Boss Tiêu Dao Tử: cắt sprite 4 hướng (đứng + đi) và 4 dải skill -> public/assets/mon_t.png, vfx_t.png, tdt.json
Nguồn (đã tách nền): tools/src/tdt_*.png (1024x576). Chạy: python3 tools/build_tdt.py"""
import json, os
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__)); SRC = os.path.join(HERE, 'src'); OUT = os.path.join(HERE, '..', 'public', 'assets')

def load(n):
    a = np.array(Image.open(os.path.join(SRC, n)).convert('RGBA')).astype(np.float32)
    # xoá logo watermark góc dưới phải (ngôi sao trắng mờ)
    box = a[458:510, 906:960]; lum = box[..., :3].mean(-1); box[..., 3][lum > 170] = 0
    return a

# ---------------- nhân vật: 4 hàng (front, right, back, left) x 4 frame
CW, CH, SC = 200, 150, 1.0
COLS = [(113, 330), (330, 540), (540, 752), (752, 975)]
ROWS = [(2, 156), (154, 294), (292, 438), (436, 576)]
def cut_char(a):
    cells = []
    for (y0, y1) in ROWS:
        row = []
        for (x0, x1) in COLS:
            c = a[y0:y1, x0:x1].copy(); al = c[..., 3] > 25
            ys, xs = np.nonzero(al)
            bot = ys.max(); top = ys.min()
            low = al[int(top + (bot - top) * 0.62):bot + 1]          # phần chân/váy -> căn giữa theo chân
            lx = np.nonzero(low)[1]; cx = (lx.min() + lx.max()) / 2
            im = Image.fromarray(c.astype(np.uint8))
            cell = Image.new('RGBA', (CW, CH))
            cell.alpha_composite(im, (int(round(CW / 2 - cx)), int(CH - 4 - bot)), (0, 0)) if False else None
            ox, oy = int(round(CW / 2 - cx)), int(CH - 4 - bot)
            tmp = Image.new('RGBA', (CW, CH)); tmp.paste(im, (ox, oy), im); row.append(tmp)
        cells.append(row)
    return cells
stand = cut_char(load('tdt_stand.png')); walk = cut_char(load('tdt_walk.png'))
atlas = Image.new('RGBA', (CW * 4, CH * 8))
for r in range(4):
    for f in range(4):
        atlas.paste(walk[r][f], (f * CW, r * CH)); atlas.paste(stand[r][f], (f * CW, (r + 4) * CH))
atlas.save(os.path.join(OUT, 'mon_t.png'), optimize=True)

# ---------------- skill vfx: 4 dải x 6 frame, đổi màu mực -> màu phát sáng
FX = [  # name, file, ranh giới cột, màu, căn dưới?
    ('frenzy', 'tdt_fx_frenzy.png', [0, 176, 338, 510, 678, 845, 1024], (255, 60, 50), True),
    ('sniff',  'tdt_fx_sniff.png',  [0, 175, 347, 513, 678, 843, 1024], (120, 255, 190), True),
    ('pounce', 'tdt_fx_pounce.png', [0, 177, 342, 511, 679, 844, 1024], (255, 120, 70), True),
    ('roar',   'tdt_fx_roar.png',   [0, 120, 263, 456, 656, 852, 1024], (215, 170, 255), False),
]
VW, VH = 200, 300; VS = 0.75
vfx = Image.new('RGBA', (int(VW * VS) * 6, int(VH * VS) * 4)); meta = []
for r, (name, fn, bnd, tint, bottom) in enumerate(FX):
    a = load(fn); a[440:, :, 3] = 0
    al = a[..., 3] > 25; ys = np.nonzero(al.any(1))[0]; y0, y1 = ys.min(), ys.max() + 1
    lum = a[..., :3].mean(-1) / 255.0; dark = np.clip(1 - lum, 0, 1)[..., None]
    t = np.array(tint, np.float32)[None, None]
    a[..., :3] = 255 * (1 - dark) * 0.85 + t * dark + 0.0
    a[..., 3] = np.clip(a[..., 3] * (0.55 + 0.6 * dark[..., 0]), 0, 255)
    for f in range(6):
        x0, x1 = bnd[f], bnd[f + 1]; c = Image.fromarray(np.clip(a[y0:y1, x0:x1], 0, 255).astype(np.uint8))
        cell = Image.new('RGBA', (VW, VH)); oy = VH - (y1 - y0) if bottom else (VH - (y1 - y0)) // 2
        cell.paste(c, ((VW - (x1 - x0)) // 2, oy), c)
        cell = cell.resize((int(VW * VS), int(VH * VS)), Image.LANCZOS)
        vfx.paste(cell, (f * int(VW * VS), r * int(VH * VS)))
    meta.append({'n': name, 'bottom': bottom})
vfx.save(os.path.join(OUT, 'vfx_t.png'), optimize=True)
json.dump({'char': {'cell': [CW, CH], 'ax': CW // 2, 'fy': CH - 4, 'dirs': ['front', 'right', 'back', 'left'], 'walkRow': 0, 'standRow': 4},
           'vfx': {'cell': [int(VW * VS), int(VH * VS)], 'rows': [m['n'] for m in meta], 'bottom': [m['bottom'] for m in meta]}},
          open(os.path.join(OUT, 'tdt.json'), 'w'))
print('ok', atlas.size, vfx.size)
