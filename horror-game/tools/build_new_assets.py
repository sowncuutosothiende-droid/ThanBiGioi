"""Cut the pre-matted sheets in tools/src into game atlases.

  char_p2.png  purple coat, front/back idle (skin 2)
  char_r.png   red spear skin (skin 3): idle/back/walk/run/attack
  mon_g/s/b    shadow monster (ghoul / stalker tint / boss tint)
  vfx_r.png    skin-3 attack effects, 6 rows x 6 frames
  skins2.json  frame tables for all of the above
"""
import json
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

SRC = '/home/claude/horror-game/tools/src/'
OUT = '/home/claude/horror-game/public/assets/'


def load(n):
    return np.array(Image.open(SRC + n + '.png').convert('RGBA'))


def resize_rgba(arr, scale):
    """Premultiplied resize so glows don't get dark fringes."""
    h, w = arr.shape[:2]
    nw, nh = max(1, round(w * scale)), max(1, round(h * scale))
    f = arr.astype(np.float32)
    al = f[..., 3:4] / 255.0
    pm = np.concatenate([f[..., :3] * al, f[..., 3:4]], axis=2)
    ch = [np.array(Image.fromarray(pm[..., i]).resize((nw, nh), Image.LANCZOS)) for i in range(4)]
    pm = np.stack(ch, axis=2)
    a = np.clip(pm[..., 3:4], 0, 255)
    rgb = np.where(a > 1, pm[..., :3] / np.maximum(a / 255.0, 1e-3), 0)
    return np.clip(np.concatenate([rgb, a], axis=2), 0, 255).astype(np.uint8)


def label_band(a, y0, y1, dil):
    m = np.zeros(a.shape[:2], bool)
    m[y0:y1 + 1] = a[y0:y1 + 1, :, 3] > 24
    lab, n = ndi.label(ndi.binary_dilation(m, iterations=dil))
    return m, lab, n


def auto_centers(a, y0, y1, n, dil=5):
    """bbox centres + bottoms of the n frames in a band; None if components don't match n."""
    m, lab, k = label_band(a, y0, y1, dil)
    boxes = []
    for i, sl in enumerate(ndi.find_objects(lab)):
        sub = m[sl] & (lab[sl] == i + 1)
        if sub.sum() < 400:
            continue
        boxes.append(((sl[1].start + sl[1].stop) / 2, sl[0].stop))
    if len(boxes) != n:
        return None
    boxes.sort()
    return [b[0] for b in boxes]


def head_centers(a, y0, y1, n):
    """monster: centroid of the white eyes + teeth per frame."""
    al = a[..., 3]
    white = (al > 240) & (a[..., :3].min(axis=2) > 222)
    white[:y0] = False; white[y1 + 1:] = False
    lab, k = ndi.label(ndi.binary_dilation(white, iterations=70))
    cs = []
    for i in range(1, k + 1):
        ys, xs = np.nonzero(white & (lab == i))
        if len(xs) > 300:
            cs.append(float(xs.mean()))
    cs.sort()
    return cs if len(cs) == n else None


def cut_row(a, y0, y1, centers, cw, ch, footy, dil=5, foot=None):
    """Return list of RGBA cells (ch x cw) with the foot line at row footy."""
    m, lab, k = label_band(a, y0, y1, dil)
    owner = np.full(a.shape[:2], -1, np.int32)
    cx = np.array(centers)
    for i, sl in enumerate(ndi.find_objects(lab)):
        reg = lab[sl] == i + 1
        yy, xx = np.nonzero(reg)
        xx = xx + sl[1].start; yy = yy + sl[0].start
        x0, x1 = sl[1].start, sl[1].stop
        inside = [j for j, c in enumerate(cx) if x0 - 6 <= c <= x1 + 6]
        if not inside:
            inside = [int(np.argmin(np.abs(cx - (x0 + x1) / 2)))]
        if len(inside) == 1:
            owner[yy, xx] = inside[0]
        else:
            ic = cx[inside]
            owner[yy, xx] = np.array(inside)[np.argmin(np.abs(xx[:, None] - ic[None, :]), axis=1)]
    # foot line = median bottom of the frames' solid pixels
    bottoms = []
    for j in range(len(centers)):
        ys = np.nonzero(((owner == j) & (a[..., 3] > 128)).any(axis=1))[0]
        bottoms.append(ys.max() if len(ys) else y1)
    fy = int(np.median(bottoms)) if foot is None else foot
    cells = []
    for j, c in enumerate(centers):
        cell = np.zeros((ch, cw, 4), np.uint8)
        sx0 = int(round(c - cw / 2)); sy0 = fy - footy
        for dy in range(0, ch):
            pass
        ys0, ys1 = max(sy0, 0), min(sy0 + ch, a.shape[0])
        xs0, xs1 = max(sx0, 0), min(sx0 + cw, a.shape[1])
        sub = a[ys0:ys1, xs0:xs1].copy()
        sub[owner[ys0:ys1, xs0:xs1] != j] = 0
        cell[ys0 - sy0:ys1 - sy0, xs0 - sx0:xs1 - sx0] = sub
        cells.append(cell)
    return cells


def pack(rows, cell_w, cell_h, cols):
    """rows: dict name -> list of cells. Each anim starts on a new atlas row. Returns image, table."""
    table = {}
    nrows = sum((len(v) + cols - 1) // cols for v in rows.values())
    atlas = Image.new('RGBA', (cols * cell_w, nrows * cell_h), (0, 0, 0, 0))
    r = 0
    for name, cells in rows.items():
        pos = []
        for k, c in enumerate(cells):
            x, y = (k % cols) * cell_w, (r + k // cols) * cell_h
            atlas.paste(Image.fromarray(c, 'RGBA'), (x, y)); pos.append([x, y])
        table[name] = pos
        r += (len(cells) + cols - 1) // cols
    return atlas, table


def build_char(name, sheets, scale, cw=170, ch=172, footy=160):
    """sheets: list of (anim, array, y0, y1, n, centers|None, grid=(c0,stride))"""
    rows = {}
    for anim, a, y0, y1, n, grid in sheets:
        cs = auto_centers(a, y0, y1, n)
        if cs is None:
            c0, st = grid
            cs = [c0 + st * k for k in range(n)]
            print('  ', name, anim, 'using grid centres')
        cells = cut_row(a, y0, y1, cs, cw, ch, footy)
        rows[anim] = [resize_rgba(c, scale) for c in cells]
    w, h = round(cw * scale), round(ch * scale)
    atlas, table = pack(rows, w, h, 8)
    atlas.save(OUT + name + '.png', optimize=True)
    print(name, atlas.size, {k: len(v) for k, v in table.items()})
    return {'file': name + '.png', 'cell': [w, h], 'ax': round(cw / 2 * scale), 'fy': round(footy * scale), 'anims': table}


if __name__ == '__main__':
    meta = {}
    s2 = load('skin2'); s3a = load('skin3_a'); s3b = load('skin3_b')
    # ---- skin 2: purple coat, front/back idle
    meta['p2'] = build_char('char_p2', [
        ('idleDown', s2, 40, 210, 6, (293, 149.6)),
        ('idleUp', s2, 212, 380, 6, (300, 149.6)),
    ], 0.58)
    # ---- skin 3: red spear
    meta['r'] = build_char('char_r', [
        ('idleDown', s3b, 20, 176, 6, (147.5, 149.4)),
        ('idleFront2', s3b, 177, 318, 6, (139, 149.4)),
        ('idleUp', s3a, 229, 390, 6, (145.5, 149.6)),
        ('walkUp', s3b, 319, 461, 6, (161, 149.4)),
        ('walkSide', s3a, 548, 715, 6, (145.5, 149.6)),
        ('runSide', s3b, 462, 600, 6, (153, 149.4)),
        ('attack', s3b, 604, 740, 8, (146, 150.3)),
    ], 0.6)

    # ---- monster
    m = load('monster')
    rowspec = [('idle', 140, 540, 6), ('move', 570, 960, 8), ('attack', 1000, 1400, 8)]
    mrows = {}
    CW, CH, FY = 440, 460, 420
    for anim, y0, y1, n in rowspec:
        hc = head_centers(m, y0, y1, n)
        assert hc, 'monster heads ' + anim
        cells = cut_row(m, y0, y1, hc, CW, CH, FY, dil=10)
        mrows[anim] = [resize_rgba(c, 0.4) for c in cells]
    w, h = round(CW * 0.4), round(CH * 0.4)
    atlas, table = pack(mrows, w, h, 8)
    arr = np.array(atlas).astype(np.float32)

    def tint(mult, add):
        o = arr.copy()
        o[..., :3] = np.clip(o[..., :3] * np.array(mult) + np.array(add) * (o[..., 3:4] / 255.0), 0, 255)
        return Image.fromarray(o.astype(np.uint8), 'RGBA')
    atlas.save(OUT + 'mon_g.png', optimize=True)
    tint([0.85, 0.55, 1.3], [26, 0, 46]).save(OUT + 'mon_s.png', optimize=True)
    tint([1.4, 0.5, 0.5], [40, 0, 0]).save(OUT + 'mon_b.png', optimize=True)
    meta['mon'] = {'cell': [w, h], 'ax': round(CW / 2 * 0.4), 'fy': round(FY * 0.4), 'anims': table}
    print('monster', atlas.size, {k: len(v) for k, v in table.items()})

    # ---- skin-3 vfx (6 x 6 grid of 448 x 252)
    v = load('skin3_vfx')
    cwv, chv, sc = 448, 252, 0.6
    cells = []
    for r in range(6):
        row = []
        for c in range(6):
            row.append(resize_rgba(v[r * chv:(r + 1) * chv, c * cwv:(c + 1) * cwv], sc))
        cells.append(row)
    w, h = round(cwv * sc), round(chv * sc)
    atlas = Image.new('RGBA', (6 * w, 6 * h), (0, 0, 0, 0))
    for r in range(6):
        for c in range(6):
            atlas.paste(Image.fromarray(cells[r][c], 'RGBA'), (c * w, r * h))
    atlas.save(OUT + 'vfx_r.png', optimize=True)
    names = ['crescent', 'lily', 'beam', 'pillar', 'vortex', 'dash']
    meta['vfx'] = {'file': 'vfx_r.png', 'cell': [w, h], 'rows': names}
    print('vfx', atlas.size)

    json.dump(meta, open(OUT + 'skins2.json', 'w'))
