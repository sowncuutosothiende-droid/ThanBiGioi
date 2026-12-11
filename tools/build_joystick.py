"""Tách ảnh joystick (vòng gai + núm hồng ngọc) thành 2 PNG trong suốt và xoá logo Gemini.

Logo Gemini = tia 4 cánh trắng mờ (alpha <= ~77) nằm lẻ loi ở góc dưới phải, nằm trên nền trong suốt,
nên chỉ cần bỏ các thành phần liên thông nhỏ / mờ, không đụng tới vòng và núm.
Dùng: python3 tools/build_joystick.py <ảnh_gốc.png>
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

src = sys.argv[1] if len(sys.argv) > 1 else 'tools/src/joystick_raw.png'
out = 'public/assets/'
a = np.array(Image.open(src).convert('RGBA'))
lab, n = ndi.label(a[..., 3] > 0)
sizes = ndi.sum(np.ones_like(lab), lab, range(1, n + 1))
keep = [i + 1 for i in np.argsort(sizes)[::-1][:2]]          # 2 mảng lớn nhất: vòng ngoài + núm giữa
mask = np.isin(lab, keep)
a[~mask] = 0                                                    # xoá logo Gemini + bụi mờ
ring_lab = keep[0]
ys, xs = np.where(lab == ring_lab); cx = (xs.min() + xs.max()) / 2; cy = (ys.min() + ys.max()) / 2
print('ring center', cx, cy)

def piece(lbl):
    m = lab == lbl
    b = a.copy(); b[~m] = 0
    return b

ring, knob = piece(keep[0]), piece(keep[1])

def crop_sq(arr, cx, cy, half):
    img = Image.fromarray(arr)
    return img.crop((int(round(cx - half)), int(round(cy - half)), int(round(cx + half)), int(round(cy + half))))

ring_img = crop_sq(ring, 512, 512, 512).resize((512, 512), Image.LANCZOS)
ys, xs = np.where(lab == keep[1])
kcx, kcy = (xs.min() + xs.max()) / 2, (ys.min() + ys.max()) / 2
knob_img = crop_sq(knob, kcx, kcy, 206).resize((256, 256), Image.LANCZOS)   # bbox núm ~402px
ring_img.save(out + 'ui_joy_ring.png', optimize=True)
knob_img.save(out + 'ui_joy_knob.png', optimize=True)
print('saved; removed pixels:', int((a[..., 3] == 0).sum()))
