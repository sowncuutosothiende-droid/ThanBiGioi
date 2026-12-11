"""Repack props at half size, dropping the panel-frame junk, with readable names."""
import json
from PIL import Image

A = '/home/claude/horror-game/public/assets/'
atlas = Image.open(A + 'props.png')
raw = {p['id']: p for p in json.load(open(A + 'props.json'))}

NAMES = {
    0: 'frame_wood', 1: 'frame_rust', 2: 'gate_iron', 3: 'door_wood', 4: 'window_boarded', 5: 'window_broken',
    6: 'bars', 7: 'arch_stone', 9: 'arch_gate', 10: 'bars_gate', 11: 'stairs', 12: 'arch_stairs',
    13: 'trapdoor', 14: 'trapdoor_open', 15: 'cave', 16: 'crypt_entrance',
    17: 'clock', 18: 'table_bloody', 19: 'bookshelf', 20: 'bed', 21: 'cage', 22: 'cage_open', 23: 'chain_hang',
    25: 'cabinet', 26: 'cart_med', 27: 'armchair', 28: 'wardrobe', 29: 'crates', 30: 'chest_big', 31: 'barrel',
    32: 'barrel2', 33: 'altar_candles', 34: 'pentagram_stand', 35: 'rug_pentagram', 36: 'rug_rune',
    37: 'table_ritual', 38: 'fence_broken', 39: 'planks',
    40: 'tomb1', 41: 'cross_moss', 42: 'sarcophagus', 43: 'tomb2', 44: 'cross_celtic', 45: 'fence_iron',
    47: 'tree_dead', 48: 'tree_bare', 49: 'bush_dead', 50: 'well', 51: 'cross_small', 52: 'tomb_moss', 53: 'rocks',
    54: 'torch', 55: 'torch_off', 56: 'candelabra', 57: 'candle', 58: 'lantern_a', 61: 'candle2', 62: 'candle3',
    63: 'lantern', 64: 'blood_small', 65: 'blood_big', 66: 'rat_dead', 67: 'spider', 68: 'scratch', 69: 'blood_splat',
    70: 'web', 71: 'web_corner', 72: 'ribs', 73: 'bones', 74: 'skull', 75: 'bone', 76: 'arm', 77: 'candle_stub',
    78: 'key_old', 79: 'doll1', 80: 'doll2', 81: 'doll3', 82: 'mirror', 83: 'vines', 84: 'vines2', 85: 'chest_small',
    86: 'key_silver', 87: 'key_gold', 88: 'lever_off', 89: 'lever_on', 90: 'wisp_grey', 91: 'wisp_red',
    92: 'skull_trap', 93: 'blood_tile', 94: 'rune_tile', 95: 'crate_door', 96: 'pit', 97: 'wisp_blue', 98: 'wisp_green',
    99: 'mausoleum',
}
S = 0.5
items = []
for pid, name in NAMES.items():
    p = raw[pid]
    im = atlas.crop((p['x'], p['y'], p['x'] + p['w'], p['y'] + p['h']))
    nw, nh = max(1, round(p['w'] * S)), max(1, round(p['h'] * S))
    if p['group'] in ('deco', 'ui'):
        nw, nh = p['w'], p['h']  # already small
    else:
        im = im.resize((nw, nh), Image.LANCZOS)
    items.append((name, im))

W = 1024
x = y = rowh = 0
out = Image.new('RGBA', (W, 2048), (0, 0, 0, 0))
meta = {}
for name, im in items:
    w, h = im.size
    if x + w + 2 > W:
        x = 0
        y += rowh + 2
        rowh = 0
    out.paste(im, (x, y))
    meta[name] = [x, y, w, h]
    x += w + 2
    rowh = max(rowh, h)
out = out.crop((0, 0, W, y + rowh + 2))
out.save(A + 'props.png', optimize=True)
json.dump(meta, open(A + 'props.json', 'w'))
print(out.size, len(meta))
