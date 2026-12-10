# Cắt khung HUD (avatar + thanh máu + sức bền) từ ảnh gốc nền xám -> PNG trong suốt, mép sạch
# Dùng: python3 tools/build_hud_frame.py <anh_goc.png> public/assets/ui_hud.png
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
src, out = sys.argv[1], sys.argv[2]
im = np.array(Image.open(src).convert('RGB')).astype(np.float32)[0:330, 0:830]
L = im.mean(-1); sat = im.max(-1) - im.min(-1)
# 1) ước lượng màu nền xám tại từng điểm (nền có vân, sáng tối không đều)
sure_bg = (L > 112) & (sat < 22)
idx = ndi.distance_transform_edt(~sure_bg, return_distances=False, return_indices=True)
bg = im[idx[0], idx[1]]
bg = np.stack([ndi.uniform_filter(bg[..., c], 25) for c in range(3)], -1)
bgL = bg.mean(-1)
# 2) alpha: càng tối hơn nền / càng đỏ đậm -> càng đục
dark = np.clip((bgL - L - 24) / 46, 0, 1)
red = np.clip((sat - 45) / 35, 0, 1)
a = np.maximum(dark, red)
# bỏ đốm lẻ, làm mép mịn một chút
a = np.where(ndi.uniform_filter(a, 3) < 0.12, 0, a)
# 2b) vành tròn kim loại phải đục hẳn dù có màu xám giống nền
yy, xx = np.mgrid[0:im.shape[0], 0:im.shape[1]]
r = np.hypot(xx - 167, yy - 165)
solid = ndi.binary_fill_holes(ndi.binary_closing(a > 0.45, iterations=3))
core = (r > 66) & (r < 99)
force = ndi.binary_erosion(solid & core, iterations=1)
a = np.where(force, 1.0, a)
# 3) khử màu nền lẫn ở mép: C = (I - (1-a)*bg) / a
aa = np.maximum(a, 1e-3)[..., None]
col = np.clip((im - (1 - aa) * bg) / aa, 0, 255)
col = np.where(a[..., None] > 0.97, im, col)
# 4) lỗ avatar (vùng đen tròn) -> trong suốt
hole = ((xx - 167) ** 2 + (yy - 165) ** 2 < 74 ** 2) & (L < 30)
hl, _ = ndi.label(hole); hole = ndi.binary_dilation(hl == hl[165, 167], iterations=1)
a[hole] = 0
rgba = np.dstack([col, a * 255]).clip(0, 255).astype(np.uint8)
img = Image.fromarray(rgba, 'RGBA')
bbox = img.getbbox(); print('bbox', bbox)
img = img.crop(bbox); img.save(out, optimize=True); print(img.size)
