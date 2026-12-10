"""Skin 4 ("Kim Tiền", gold-coin mask + koi/coin VFX): cut the two cleaned sheets into game atlases.

  tools/src/skin4_char.png  5 rows x 6 frames: front idle, front idle 2, back idle, walk (faces left), walk (faces right)
  tools/src/skin4_run.png   4 rows x 6 frames of running: toward camera, away, facing left, facing right
  tools/src/skin4_vfx.png   6 rows x 6 frames: crescent, koi, coin ring, eruption, coin spear, coin mandala

The sheets were generated with the Gemini star watermark removed beforehand (see tools/clean_watermark.py).
Writes public/assets/char_c.png + vfx_c.png and merges the 'c' / 'vfxc' tables into skins2.json.
"""
import json
import numpy as np
from PIL import Image
from build_new_assets import cut_row, pack, SRC, OUT

CHAR_BANDS = [(12, 132), (133, 242), (243, 351), (352, 462), (463, 570)]
CHAR_ANIMS = ['idleDown', 'idleFront2', 'idleUp', 'walkL', 'walkR']
# head x of frame 0 per row (frames sit on a fixed 113.8 px grid, so the anchor never jitters)
CHAR_HEAD0 = [113.3, 113.2, 113.3, 115.1, 110.8]
CHAR_STRIDE = 113.8
RUN_BANDS = [(20, 140), (141, 270), (271, 420), (421, 575)]
RUN_ANIMS = ['runDown', 'runUp', 'runL', 'runR']
RUN_HEAD0 = [113.1, 113.1, 115.0, 110.9]
CW, CH, FOOTY = 124, 112, 106

VFX_BANDS = [(12, 105), (106, 202), (203, 289), (290, 386), (387, 479), (480, 575)]
VFX_ROWS = ['crescent', 'koi', 'ring', 'pillar', 'spear', 'mandala']
VCW, VCH = 180, 96
V0, VSTRIDE = 85.3, 170.6

if __name__ == '__main__':
    a = np.array(Image.open(SRC + 'skin4_char.png').convert('RGBA'))
    rows = {}
    for name, (y0, y1), h0 in zip(CHAR_ANIMS, CHAR_BANDS, CHAR_HEAD0):
        centers = [h0 + CHAR_STRIDE * k for k in range(6)]
        rows[name] = cut_row(a, y0, y1, centers, CW, CH, FOOTY, dil=4)
    # run cycles (second sheet, same 113.8 px grid): toward camera, away, left-facing, right-facing
    r = np.array(Image.open(SRC + 'skin4_run.png').convert('RGBA'))
    for name, (y0, y1), h0 in zip(RUN_ANIMS, RUN_BANDS, RUN_HEAD0):
        centers = [h0 + CHAR_STRIDE * k for k in range(6)]
        rows[name] = cut_row(r, y0, y1, centers, CW, CH, FOOTY, dil=4)
    atlas, table = pack(rows, CW, CH, 6)
    atlas.save(OUT + 'char_c.png', optimize=True)
    print('char_c', atlas.size)
    meta = json.load(open(OUT + 'skins2.json'))
    meta['c'] = {'file': 'char_c.png', 'cell': [CW, CH], 'ax': CW // 2, 'fy': FOOTY, 'sc': 0.88, 'anims': table}

    v = np.array(Image.open(SRC + 'skin4_vfx.png').convert('RGBA'))
    vat = Image.new('RGBA', (6 * VCW, 6 * VCH), (0, 0, 0, 0))
    for r, (y0, y1) in enumerate(VFX_BANDS):
        centers = [V0 + VSTRIDE * k for k in range(6)]
        footy = VCH / 2 + (y1 - y0) / 2          # band centre -> cell centre
        cells = cut_row(v, y0, y1, centers, VCW, VCH, int(round(footy)), dil=8, foot=y1)
        if VFX_ROWS[r] == 'pillar':               # source pillar is clipped flat at the top of its band: fade it out
            ramp = np.clip(np.arange(VCH) / 22.0, 0, 1)[:, None]
            for cell in cells:
                cell[..., 3] = (cell[..., 3] * ramp).astype(np.uint8)
        for c, cell in enumerate(cells):
            vat.paste(Image.fromarray(cell, 'RGBA'), (c * VCW, r * VCH))
    vat.save(OUT + 'vfx_c.png', optimize=True)
    print('vfx_c', vat.size)
    meta['vfxc'] = {'file': 'vfx_c.png', 'cell': [VCW, VCH], 'rows': VFX_ROWS}
    json.dump(meta, open(OUT + 'skins2.json', 'w'))
