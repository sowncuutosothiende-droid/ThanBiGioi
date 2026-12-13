"""Skin 3 "Trừ Tà Sư" (exclusive: silver-haired chibi in black coat / white robe).

Sources (tools/src/truta/*_raw.png are the originals; the Gemini sparkle watermark is erased from each into *.png):
  sheet.png   1024x1024 sheet already on transparent bg: idle/walk/run x (front, back, left, right) x 6,
              cast 6, burst 8, slash 8, hurt 4, dash 5, death 6
  burst.png / slash.png  clean 8-frame pose sheets (character + baked skill effect), 128 px pitch
  vfx1.png / vfx2.png    VFX-only 8-frame sheets (ground burst / moon swords / slash arcs)
Output: public/assets/char_e.png (movement cells) + char_ea.png (action cells) + vfx_e.png, tables merged into skins2.json
        keys 'e' (movement), 'ea' (action), 'vfxe'.
"""
import json
import numpy as np
from PIL import Image
from build_new_assets import cut_row, pack, SRC, OUT

T = SRC + 'truta/'


def clean_star():
    a = np.array(Image.open(T + 'sheet_raw.png').convert('RGBA')); a[870:, 870:] = 0
    Image.fromarray(a).save(T + 'sheet.png')
    for n in ['burst', 'slash', 'vfx1', 'vfx2']:
        a = np.array(Image.open(T + n + '_raw.png').convert('RGBA')); a[400:] = 0   # sheets only hold art in y 225-372; the star sits at 466-502
        Image.fromarray(a).save(T + n + '.png')


GROUPS = [10, 268, 522, 780]          # x of first frame in each of the 4 direction groups (front, back, left-facing, right-facing)
PITCH = 39.8
MV_ROWS = [('idle', (22, 109)), ('walk', (135, 221)), ('run', (250, 333))]
DIRS = ['Down', 'Up', 'L', 'R']
CW, CH, FOOTY = 56, 100, 94
ACW, ACH, AFOOTY = 160, 176, 136


def head_x(a, g0, k, y0, y1):
    x0 = int(g0 + PITCH * k); x1 = int(g0 + PITCH * (k + 1))
    sub = a[y0:y1 + 1, x0:x1, 3] > 100
    ys, xs = np.nonzero(sub)
    top = ys.min()
    sel = xs[ys < top + 18]
    return x0 + float(sel.mean())


def grid(c0=64, n=8, pitch=128):
    return [c0 + pitch * k for k in range(n)]


if __name__ == '__main__':
    clean_star()
    a = np.array(Image.open(T + 'sheet.png').convert('RGBA'))
    # ---- movement atlas
    rows = {}
    for name, (y0, y1) in MV_ROWS:
        centers = [head_x(a, g0, k, y0, y1) for g0 in GROUPS for k in range(6)]
        cells = cut_row(a, y0, y1, centers, CW, CH, FOOTY, dil=2, foot=y1)
        for gi, d in enumerate(DIRS):
            rows[name + d] = cells[gi * 6:(gi + 1) * 6]
    atlas, table = pack(rows, CW, CH, 6)
    atlas.save(OUT + 'char_e.png', optimize=True)
    meta = json.load(open(OUT + 'skins2.json'))
    meta['e'] = {'file': 'char_e.png', 'cell': [CW, CH], 'ax': CW // 2, 'fy': FOOTY, 'sc': 1.0, 'anims': table}
    print('char_e', atlas.size)

    # ---- action atlas: cast row of the main sheet + the clean burst / slash sheets + hurt / dash / death rows
    burst = np.array(Image.open(T + 'burst.png').convert('RGBA'))
    slash = np.array(Image.open(T + 'slash.png').convert('RGBA'))
    arows = {}
    arows['cast'] = cut_row(a, 361, 452, grid(n=6), ACW, ACH, AFOOTY, dil=1, foot=450)
    arows['burst'] = cut_row(burst, 222, 392, grid(), ACW, ACH, AFOOTY, dil=1, foot=363)
    arows['slash'] = cut_row(slash, 240, 360, grid(), ACW, ACH, AFOOTY, dil=1, foot=342)
    arows['hurt'] = cut_row(a, 700, 795, grid(n=4), ACW, ACH, AFOOTY, dil=1, foot=792)
    arows['dash'] = cut_row(a, 815, 908, grid(n=5), ACW, ACH, AFOOTY, dil=1, foot=903)
    arows['death'] = cut_row(a, 925, 1020, grid(n=6), ACW, ACH, AFOOTY, dil=1, foot=1014)
    atlas, table = pack(arows, ACW, ACH, 8)
    atlas.save(OUT + 'char_ea.png', optimize=True)
    meta['ea'] = {'file': 'char_ea.png', 'cell': [ACW, ACH], 'ax': ACW // 2, 'fy': AFOOTY, 'sc': 1.0, 'anims': table}
    print('char_ea', atlas.size)

    # ---- vfx atlas (2 rows x 8): 'ground' (burst sheet) and 'arc' (slash arcs), centred cells
    VW, VH = 128, 160
    v1 = np.array(Image.open(T + 'vfx1.png').convert('RGBA')); v2 = np.array(Image.open(T + 'vfx2.png').convert('RGBA'))
    vat = Image.new('RGBA', (8 * VW, 2 * VH), (0, 0, 0, 0))
    for r, (arr, yc) in enumerate([(v1, 300), (v2, 296)]):
        for c in range(8):
            cell = arr[yc - VH // 2:yc + VH // 2, c * VW:(c + 1) * VW]
            vat.paste(Image.fromarray(cell, 'RGBA'), (c * VW, r * VH))
    vat.save(OUT + 'vfx_e.png', optimize=True)
    meta['vfxe'] = {'file': 'vfx_e.png', 'cell': [VW, VH], 'rows': ['ground', 'arc']}
    json.dump(meta, open(OUT + 'skins2.json', 'w'))
    print('vfx_e', vat.size)
