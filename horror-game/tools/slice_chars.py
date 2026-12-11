"""Slice the two character sprite sheets into transparent frames.

Frames are anchored on the glowing visor so every frame of the character lines up
no matter how far its attack effect extends. Output: one packed PNG atlas per
animation plus a JSON manifest the game reads.
"""
import json
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

UP = '/mnt/user-data/uploads/'
OUT = '/home/claude/horror-game/public/assets/'


def load(path):
    return np.array(Image.open(path).convert('RGB')).astype(np.int32)


def bg_of(a):
    border = np.concatenate([a[:6].reshape(-1, 3), a[-6:].reshape(-1, 3)])
    return np.median(border, axis=0)


def find_visors(a, rows_hint):
    """Return list of rows; each row is a list of (x, y) visor anchors sorted by x."""
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    vis = (g > 170) & (b > 140) & (r < 190) & (g - r > 40)
    vis = ndi.binary_dilation(vis, iterations=6)
    lab, n = ndi.label(vis)
    cents = []
    for i in range(1, n + 1):
        ys, xs = np.nonzero(lab == i)
        if len(xs) < 150:
            continue
        cents.append((float(xs.mean()), float(ys.mean())))
    rows = [[] for _ in rows_hint]
    for c in cents:
        k = int(np.argmin([abs(c[1] - ry) for ry in rows_hint]))
        rows[k].append(c)
    merged = []
    for row in rows:
        row.sort()
        out_row = []
        for c in row:
            if out_row and c[0] - out_row[-1][-1][0] < 110:
                out_row[-1].append(c)
            else:
                out_row.append([c])
        merged.append([(sum(p[0] for p in grp) / len(grp), sum(p[1] for p in grp) / len(grp)) for grp in out_row])
    return merged


def matte(a, bg):
    """Return RGBA by differencing against the flat background."""
    d = np.abs(a - bg).sum(axis=2)
    solid = d > 16
    solid = ndi.binary_closing(solid, iterations=2)
    solid = ndi.binary_fill_holes(solid)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    purple = ((r - g) > 22) & ((b - g) > 22)
    purple_halo = ndi.binary_dilation(purple, iterations=2) & (d > 8)
    alpha = np.where(solid, 255.0, 0.0)
    # glows fade out: translucent alpha from brightness above bg
    glow_a = np.clip(d / 150.0, 0, 1) * 255.0
    alpha = np.where(purple_halo, np.maximum(glow_a, np.where(purple, 0, 0)), alpha)
    alpha = np.where(purple_halo & (d > 150), 255.0, alpha)
    # unpremultiply colour for translucent px
    af = np.clip(alpha / 255.0, 0.05, 1)[..., None]
    col = np.where(alpha[..., None] < 255, bg + (a - bg) / af, a)
    col = np.clip(col, 0, 255)
    rgba = np.dstack([col, alpha]).astype(np.uint8)
    return rgba, solid | purple_halo


def split_sheet(path, rows_hint, ncols, tag, pad=(70, 120, 230, 40)):
    """pad = (left, up, right, down) around the visor anchor for the output cell."""
    a = load(path)
    bg = bg_of(a)
    rows = find_visors(a, rows_hint)
    rgba, fg = matte(a, bg)
    # connected pieces of foreground
    lab, n = ndi.label(ndi.binary_dilation(fg, iterations=3))
    anchors = []
    for ri, row in enumerate(rows):
        for ci, (x, y) in enumerate(row):
            anchors.append((ri, ci, x, y))
    ax = np.array([[p[2], p[3]] for p in anchors])
    # assign every component (or slice of one) to an anchor
    owner = np.full(a.shape[:2], -1, np.int32)
    H, W = owner.shape
    ys_all, xs_all = np.mgrid[0:H, 0:W]
    for comp in range(1, n + 1):
        sl = ndi.find_objects((lab == comp).astype(np.uint8))[0]
        m = lab[sl] == comp
        yy, xx = np.nonzero(m)
        yy = yy + sl[0].start
        xx = xx + sl[1].start
        # which anchors lie inside this component's visor?
        inside = [i for i, p in enumerate(anchors) if lab[int(p[3]), int(p[2])] == comp]
        if len(inside) == 1:
            owner[yy, xx] = inside[0]
        elif len(inside) > 1:
            # split by nearest anchor in x among those inside (same row bands)
            for py, px in zip(yy, xx):
                best = min(inside, key=lambda i: (abs(px - anchors[i][2]) + 0.5 * abs(py - anchors[i][3])))
                owner[py, px] = best
        else:
            cx, cy = xx.mean(), yy.mean()
            best = int(np.argmin(np.hypot(ax[:, 0] - cx, (ax[:, 1] - cy) * 0.6)))
            owner[yy, xx] = best
    frames = []
    L, U, R, D = pad
    cw, ch = L + R, U + D
    for i, (ri, ci, x, y) in enumerate(anchors):
        x, y = int(round(x)), int(round(y))
        cell = np.zeros((ch, cw, 4), np.uint8)
        x0, y0 = x - L, y - U
        sx0, sy0 = max(x0, 0), max(y0, 0)
        sx1, sy1 = min(x0 + cw, W), min(y0 + ch, H)
        sub_owner = owner[sy0:sy1, sx0:sx1] == i
        sub = rgba[sy0:sy1, sx0:sx1].copy()
        sub[~sub_owner] = 0
        cell[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = sub
        frames.append((ri, ci, cell))
    return frames, (cw, ch), anchors


def pack(frames, size, name, order):
    cw, ch = size
    cols = 8
    rows = (len(order) + cols - 1) // cols
    atlas = Image.new('RGBA', (cols * cw, rows * ch), (0, 0, 0, 0))
    meta = []
    for k, idx in enumerate(order):
        cell = Image.fromarray(frames[idx][2], 'RGBA')
        atlas.paste(cell, ((k % cols) * cw, (k // cols) * ch))
        meta.append([(k % cols) * cw, (k // cols) * ch])
    atlas.save(OUT + name + '.png')
    return meta


if __name__ == '__main__':
    out = {}
    # ---- attack sheet: 3 rows x 8
    f, size, anc = split_sheet(UP + 'Sprite_no_logo.png', [130, 350, 580], 8, 'atk',
                               pad=(160, 90, 250, 130))
    idx_by_row = {r: [i for i, p in enumerate(anc) if p[0] == r] for r in range(3)}
    order = idx_by_row[0] + idx_by_row[1] + idx_by_row[2]
    meta = pack(f, size, 'attacks', order)
    out['attacks'] = {'cell': list(size), 'frames': meta,
                      'rows': [len(idx_by_row[r]) for r in range(3)], 'anchor': [160, 90]}
    # ---- move sheet: idle(6) / walk(8) / run(8)
    f2, size2, anc2 = split_sheet(UP + '1000753774_no_logo.png', [235, 675, 1115], 8, 'mv',
                                  pad=(260, 130, 260, 300))
    idx2 = {r: [i for i, p in enumerate(anc2) if p[0] == r] for r in range(3)}
    order2 = idx2[0] + idx2[1] + idx2[2]
    meta2 = pack(f2, size2, 'moves', order2)
    out['moves'] = {'cell': list(size2), 'frames': meta2,
                    'rows': [len(idx2[r]) for r in range(3)], 'anchor': [260, 130]}
    json.dump(out, open(OUT + 'sprites.json', 'w'))
    print('attacks rows', out['attacks']['rows'], 'moves rows', out['moves']['rows'])
