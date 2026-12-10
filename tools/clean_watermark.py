"""Remove the Gemini sparkle watermark (white 4-point star, ~30% alpha, at x 914-950 / y 466-502 of a 1024x576 render).

The character sheet has the star over empty background, so its alpha channel is the exact watermark mask.
On the VFX sheet the same star sits over glow/particles, so the white overlay is inverted instead of just erased:
    observed = W*white + (1-W)*under   ->   under = (observed - W) / (1 - W)   (premultiplied)
"""
import numpy as np
from PIL import Image

SRC = '/home/claude/horror-game/tools/src/'

A = np.array(Image.open(SRC + 'skin4_char_raw.png').convert('RGBA')).astype(float)
B = np.array(Image.open(SRC + 'skin4_vfx_raw.png').convert('RGBA')).astype(float)
mask = A[..., 3].copy(); mask[:, :880] = 0; mask[:440] = 0
W = mask / 255.0

A2 = A.copy(); A2[mask > 0] = 0

B2 = B.copy()
ao = B[..., 3] / 255.0
m = W > 0
ap = np.zeros_like(ao)
ap[m] = np.clip((ao[m] - W[m]) / np.maximum(1 - W[m], 1e-3), 0, 1)
co = B[..., :3] / 255.0
ok = m & (ap > 0.03)
cp = np.zeros_like(co)
cp[ok] = np.clip((co[ok] * ao[ok, None] - W[ok, None]) / np.maximum(ao[ok] - W[ok], 1e-3)[:, None], 0, 1)
B2[m, 3] = np.where(ap[m] > 0.03, ap[m] * 255, 0)
B2[ok, :3] = cp[ok] * 255
B2[m & ~ok, :3] = 0

Image.fromarray(A2.astype(np.uint8)).save(SRC + 'skin4_char.png')
Image.fromarray(B2.round().astype(np.uint8)).save(SRC + 'skin4_vfx.png')
print('cleaned: char', int((mask > 0).sum()), 'px erased; vfx', int(ok.sum()), 'px restored under the star')
