"""Down-scale the sliced character atlases and make recoloured enemy variants.

Reads  public/assets/{attacks,moves}.png + sprites.json (from slice_chars.py)
Writes public/assets/{attacks,moves}_{p,g,r}.png  (p = player purple, g = ghoul green, r = stalker red)
       public/assets/sprites.json updated with final cell sizes / frame offsets.
"""
import json
import numpy as np
from PIL import Image

A = '/home/claude/horror-game/public/assets/'
meta = json.load(open(A + 'sprites.json'))
FACTOR = {'attacks': 0.5, 'moves': 0.25}


def hue_shift(img, shift):
    rgba = np.array(img)
    rgb = Image.fromarray(rgba[..., :3], 'RGB').convert('HSV')
    hsv = np.array(rgb).astype(int)
    sat = hsv[..., 1]
    # only shift saturated pixels (glow, flames, visor); body greys stay grey
    shifted = (hsv[..., 0] + shift) % 256
    hsv[..., 0] = np.where(sat > 40, shifted, hsv[..., 0])
    out = Image.fromarray(hsv.astype(np.uint8), 'HSV').convert('RGB')
    res = np.dstack([np.array(out), rgba[..., 3]])
    return Image.fromarray(res, 'RGBA')


for name in ('attacks', 'moves'):
    f = FACTOR[name]
    src = Image.open(A + name + '.png')
    m = meta[name]
    cw, ch = m['cell']
    ncw, nch = round(cw * f), round(ch * f)
    cols = 8
    n = sum(m['rows'])
    rows = (n + cols - 1) // cols
    atlas = Image.new('RGBA', (cols * ncw, rows * nch), (0, 0, 0, 0))
    for k in range(n):
        ox, oy = m['frames'][k]
        cell = src.crop((ox, oy, ox + cw, oy + ch)).resize((ncw, nch), Image.LANCZOS)
        atlas.paste(cell, ((k % cols) * ncw, (k // cols) * nch))
    atlas.save(A + name + '_p.png', optimize=True)
    hue_shift(atlas, -106).save(A + name + '_g.png', optimize=True)
    hue_shift(atlas, 64).save(A + name + '_r.png', optimize=True)
    m['cell'] = [ncw, nch]
    m['frames'] = [[(k % cols) * ncw, (k // cols) * nch] for k in range(n)]
    m['anchor'] = [round(m['anchor'][0] * f), round(m['anchor'][1] * f)]
    print(name, 'cell', m['cell'], 'anchor', m['anchor'])

# distance from visor to the feet (post-downscale), measured from the first idle frame
for name in ('attacks', 'moves'):
    im = np.array(Image.open(A + name + '_p.png'))
    m = meta[name]
    ox, oy = m['frames'][0]
    cw, ch = m['cell']
    a = im[oy:oy + ch, ox:ox + cw, 3]
    ys = np.nonzero(a.max(axis=1) > 128)[0]
    feet = int(ys.max())
    m['feet'] = feet - m['anchor'][1]
    print(name, 'feet below visor', m['feet'])

json.dump(meta, open(A + 'sprites.json', 'w'))
# originals are no longer needed
import os
for n in ('attacks', 'moves'):
    os.remove(A + n + '.png')
