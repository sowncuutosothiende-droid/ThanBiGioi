import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

def probe(path, thr=18, dil=9, minarea=1500):
    a = np.array(Image.open(path).convert('RGB')).astype(int)
    h, w, _ = a.shape
    # background estimate: median of border pixels
    border = np.concatenate([a[:6].reshape(-1, 3), a[-6:].reshape(-1, 3)])
    bg = np.median(border, axis=0)
    d = np.abs(a - bg).sum(axis=2)
    mask = d > thr
    mask = ndi.binary_dilation(mask, iterations=dil)
    lab, n = ndi.label(mask)
    objs = ndi.find_objects(lab)
    boxes = []
    for i, sl in enumerate(objs):
        ys, xs = sl
        area = (lab[sl] == i + 1).sum()
        if area < minarea:
            continue
        boxes.append((xs.start, ys.start, xs.stop, ys.stop, int(area)))
    return bg, boxes

if __name__ == '__main__':
    p = sys.argv[1]
    thr = int(sys.argv[2]) if len(sys.argv) > 2 else 18
    dil = int(sys.argv[3]) if len(sys.argv) > 3 else 9
    bg, boxes = probe(p, thr, dil)
    print('bg', bg, 'objects', len(boxes))
    boxes.sort(key=lambda b: ((b[1] + b[3]) // 2 // 120, b[0]))
    for b in boxes:
        print(b, 'w', b[2] - b[0], 'h', b[3] - b[1])
