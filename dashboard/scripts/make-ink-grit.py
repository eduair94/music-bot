"""Build public/dash/ink-grit.webp: the screen-print wear mask for bill lettering.

A 256px tile that repeats without seams (all noise is generated with wrap-around),
used as a CSS alpha mask on the condensed caps, sign arrows and pictograms of the
public site (`.ink-print` in globals.css). Opaque almost everywhere; small voids
where ink did not take, and a faint mottle so large letters do not read as flat
vector fills. Deterministic (fixed seed): rerunning yields the same bytes.

    python scripts/make-ink-grit.py
"""

from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 256
rng = np.random.default_rng(20261211)


def wrap_blur(a: np.ndarray, radius: int) -> np.ndarray:
    """Box blur with wrap-around edges, so the result still tiles."""
    out = a.copy()
    for axis in (0, 1):
        acc = np.zeros_like(out)
        for d in range(-radius, radius + 1):
            acc += np.roll(out, d, axis=axis)
        out = acc / (2 * radius + 1)
    return out


def norm(a: np.ndarray) -> np.ndarray:
    return (a - a.min()) / (a.max() - a.min())


# Voids: blurred noise thresholded hard gives irregular specks of 1-4px.
fine = norm(wrap_blur(rng.random((SIZE, SIZE)), 1))
coarse = norm(wrap_blur(rng.random((SIZE, SIZE)), 6))
voids = (fine > 0.73) & (coarse > 0.6)
# A few lone pinholes everywhere.
voids |= rng.random((SIZE, SIZE)) > 0.9965

# Mottle: ink density varies a little over larger areas.
# Quantised to four levels: smooth gradients would not be seen and cost bytes.
mottle = 0.93 + 0.07 * np.round(norm(wrap_blur(rng.random((SIZE, SIZE)), 10)) * 3) / 3

# Void edges stay crisp (no blur after thresholding): worn ink breaks cleanly.
alpha = np.where(voids, 0.0, mottle)
img = np.zeros((SIZE, SIZE, 4), dtype=np.uint8)
img[..., :3] = 0
img[..., 3] = np.clip(alpha * 255, 0, 255).astype(np.uint8)

out = Path(__file__).resolve().parent.parent / "public" / "dash" / "ink-grit.webp"
Image.fromarray(img, "RGBA").save(out, "WEBP", lossless=True, quality=100, method=6)
print(out, out.stat().st_size, "bytes; void share", round(float(voids.mean()) * 100, 2), "%")
