"""Slice the already-transparent sheets: monster, skin2 (purple, 4 directions), skin3 (spear), skin3 VFX.

Frames are grouped by connected components (dilated so trails/glow stay attached), assigned to rows by y,
sorted by x, then pasted into uniform cells anchored on a stable point of the body so animations don't jitter.
"""
import json
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

SRC = '/home/claude/horror-game/tools/src/'
OUT = '/home/claude/horror-game/public/assets/'


def components(a, dil, minarea, thr=24):
    al = a[..., 3]
    m = al > thr
    md = ndi.binary_dilation(m, iterations=dil)
    lab, n = ndi.label(md)
    out = []
    for i, sl in enumerate(ndi.find_objects(lab)):
        sub = (lab[sl] == i + 1) & m[sl]
        area = int(sub.sum())
        if area < minarea:
            continue
        ys, xs = np.nonzero(sub)
        out.append(dict(i=i + 1, box=(sl[1].start, sl[0].start, sl[1].stop, sl[0].stop), area=area,
                        cx=float(xs.mean() + sl[1].start), cy=float(ys.mean() + sl[0].start), lab=lab))
    return out, lab


def rows_of(comps, gap=0.6):
    """cluster components into rows by vertical centre."""
    cs = sorted(comps, key=lambda c: c['cy'])
    hs = np.median([c['box'][3] - c['box'][1] for c in cs])
    rows, cur = [], [cs[0]]
    for c in cs[1:]:
        if c['cy'] - np.mean([k['cy'] for k in cur]) > hs * gap:
            rows.append(cur); cur = [c]
        else:
            cur.append(c)
    rows.append(cur)
    return [sorted(r, key=lambda c: c['cx']) for r in rows]


if __name__ == '__main__':
    name = sys.argv[1]; dil = int(sys.argv[2]); minarea = int(sys.argv[3])
    a = np.array(Image.open(SRC + name + '.png'))
    comps, lab = components(a, dil, minarea)
    rows = rows_of(comps)
    print(name, a.shape, 'components', len(comps), 'rows', [len(r) for r in rows])
    for ri, r in enumerate(rows):
        print(' row', ri, [(c['box'][0], c['box'][1], c['box'][2] - c['box'][0], c['box'][3] - c['box'][1]) for c in r])
