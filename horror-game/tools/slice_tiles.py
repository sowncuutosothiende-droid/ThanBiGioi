"""Cut the horror tileset sheet into ground tiles + individual transparent props.

Outputs (public/assets):
  tiles.png / tiles.json   - 21 ground+wall tiles, each 64x64, 7 columns
  props.png / props.json   - props packed in a shelf layout, with names we choose later
  contact.png (scratchpad) - labelled preview so ids can be mapped to names
"""
import json
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

SRC = '/mnt/user-data/uploads/horror_tileset_no_logo.png'
OUT = '/home/claude/horror-game/public/assets/'
SCR = '/tmp/claude-0/-home-claude/f99cb35b-cd20-5cd3-9b10-7b87f0f93da9/scratchpad/'

img = Image.open(SRC).convert('RGB')
a = np.array(img).astype(int)
BG = np.array([23, 33, 41])
d = np.abs(a - BG).sum(axis=2)


def comps(region, thr=45, minarea=600, minw=0, dil=2):
    x0, y0, x1, y1 = region
    m = d[y0:y1, x0:x1] > thr
    m = ndi.binary_opening(m, iterations=1)
    m = ndi.binary_dilation(m, iterations=dil)
    lab, n = ndi.label(m)
    out = []
    for i, sl in enumerate(ndi.find_objects(lab)):
        area = int((lab[sl] == i + 1).sum())
        w = sl[1].stop - sl[1].start
        if area < minarea or w < minw:
            continue
        out.append((x0 + sl[1].start, y0 + sl[0].start, x0 + sl[1].stop, y0 + sl[0].stop))
    return out


def cutout(box, thr=34):
    x0, y0, x1, y1 = box
    sub = a[y0:y1, x0:x1]
    dd = np.abs(sub - BG).sum(axis=2)
    m = dd > thr
    m = ndi.binary_closing(m, iterations=2)
    m = ndi.binary_fill_holes(m)
    m = ndi.binary_opening(m, iterations=1)
    rgba = np.dstack([sub, np.where(m, 255, 0)]).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA')


# ---------- ground / wall tiles ----------
ground = comps((60, 255, 1320, 750), thr=45, minarea=5000, dil=1)
ground.sort(key=lambda b: (round((b[1] + b[3]) / 2 / 160), b[0]))
tiles = Image.new('RGBA', (7 * 64, 3 * 64))
for k, (x0, y0, x1, y1) in enumerate(ground[:21]):
    w, h = x1 - x0, y1 - y0
    s = min(w, h)
    cx = (x0 + x1) // 2
    cy = (y0 + y1) // 2
    crop = img.crop((cx - s // 2 + 4, cy - s // 2 + 4, cx + s // 2 - 4, cy + s // 2 - 4)).resize((64, 64), Image.LANCZOS)
    tiles.paste(crop.convert('RGBA'), ((k % 7) * 64, (k // 7) * 64))
tiles.save(OUT + 'tiles.png')
print('ground tiles', len(ground))

# ---------- props ----------
props = []
regions = {
    'door': (1380, 262, 2610, 640),
    'interior': (70, 840, 1300, 1430),
    'grave': (1380, 740, 1960, 1430),
}
for name, reg in regions.items():
    cs = comps(reg, thr=45, minarea=900, dil=3)
    cs.sort(key=lambda b: (round((b[1] + b[3]) / 2 / 110), b[0]))
    for b in cs:
        props.append((name, b))

# deco + ui are small sprites on a regular grid -> slice per cell
def grid(name, x0, y0, x1, y1, cols, rows):
    cw, ch = (x1 - x0) / cols, (y1 - y0) / rows
    for r in range(rows):
        for c in range(cols):
            cx0, cy0 = int(x0 + c * cw), int(y0 + r * ch)
            cell = (cx0 + 9, cy0 + 9, int(cx0 + cw) - 9, int(cy0 + ch) - 9)
            sub = ndi.binary_opening(d[cell[1]:cell[3], cell[0]:cell[2]] > 60, iterations=2)
            if sub.sum() < 80:
                continue
            ys, xs = np.nonzero(ndi.binary_dilation(sub, iterations=2))
            props.append((name, (cell[0] + xs.min(), cell[1] + ys.min(), cell[0] + xs.max() + 1, cell[1] + ys.max() + 1)))

grid('deco', 2016, 743, 2604, 1163, 7, 5)
grid('ui', 2016, 1262, 2604, 1422, 7, 2)

props.append(('grave', (1745, 758, 1925, 968)))  # mausoleum (touches panel frame, so cut by hand)

# pack into atlas
items = []
for i, (name, b) in enumerate(props):
    im = cutout(b)
    items.append((name, b, im))
shelf_w = 2048
x = y = rowh = 0
placed = []
atlas = Image.new('RGBA', (shelf_w, 4096), (0, 0, 0, 0))
for i, (name, b, im) in enumerate(items):
    w, h = im.size
    if x + w + 2 > shelf_w:
        x = 0
        y += rowh + 2
        rowh = 0
    atlas.paste(im, (x, y))
    placed.append({'id': i, 'group': name, 'x': x, 'y': y, 'w': w, 'h': h})
    x += w + 2
    rowh = max(rowh, h)
atlas = atlas.crop((0, 0, shelf_w, y + rowh + 2))
atlas.save(OUT + 'props.png')
json.dump(placed, open(OUT + 'props.json', 'w'))
print('props', len(placed), 'atlas', atlas.size)

# contact sheet with ids
cs_img = Image.new('RGB', (1600, 1500), (40, 40, 60))
dr = ImageDraw.Draw(cs_img)
cx = cy = rh = 0
for p in placed:
    im = atlas.crop((p['x'], p['y'], p['x'] + p['w'], p['y'] + p['h']))
    sc = 0.85
    im = im.resize((max(1, int(p['w'] * sc)), max(1, int(p['h'] * sc))))
    if cx + im.size[0] + 10 > 1600:
        cx = 0
        cy += rh + 22
        rh = 0
    if cy + im.size[1] + 22 > 1500:
        break
    cs_img.paste(im, (cx, cy + 14), im)
    dr.text((cx, cy), '%s%d' % (p['group'][0], p['id']), fill=(255, 255, 0))
    cx += im.size[0] + 10
    rh = max(rh, im.size[1] + 8)
cs_img.save(SCR + 'contact.png')
