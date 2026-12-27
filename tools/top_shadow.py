"""Makes img/car-shadow.txt, the filled top view of the 3D model, holes kept. Not needed to run the site.

    cad step export car_v2.step car.stl
    python tools/top_shadow.py car.stl          (needs numpy, Pillow, contourpy)
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import contourpy

KEEP, STEP, SMALLEST = 3.0, 2.0, 500   # mm off the true edge, mm per pixel, mm2 of the smallest hole kept
raw = Path(sys.argv[1]).read_bytes()
n = int.from_bytes(raw[80:84], "little")
tri = np.frombuffer(raw, np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), n, 84)["v"]
xy = np.stack([-tri[..., 1], tri[..., 0]], -1)          # page x, page y in mm
lo, hi = xy.min((0, 1)) - 20, xy.max((0, 1)) + 20
print("x", lo[0] + 20, hi[0] - 20, " y", lo[1] + 20, hi[1] - 20)
img = Image.new("L", tuple(int(v) for v in np.ceil((hi - lo) / STEP)), 0)
draw = ImageDraw.Draw(img)
for t in (xy - lo) / STEP:
    draw.polygon([tuple(p) for p in t], fill=255, outline=255)
field = np.asarray(img.filter(ImageFilter.GaussianBlur(0.8)), float)

def simplify(p, tol):
    """Douglas-Peucker."""
    if len(p) < 3:
        return p
    a, b = p[0], p[-1]
    d = b - a
    L = np.hypot(*d)
    off = np.hypot(*(p - a).T) if L == 0 else np.abs(d[0] * (p[:, 1] - a[1]) - d[1] * (p[:, 0] - a[0])) / L
    k = int(off.argmax())
    if off[k] <= tol:
        return np.array([a, b])
    return np.vstack([simplify(p[:k + 1], tol)[:-1], simplify(p[k:], tol)])

sys.setrecursionlimit(10000)
out = []
for line in contourpy.contour_generator(z=field).lines(127):
    p = line * STEP + lo + STEP / 2
    area = abs(np.dot(p[:-1, 0], p[1:, 1]) - np.dot(p[1:, 0], p[:-1, 1])) / 2
    if area < SMALLEST:
        continue
    q = np.rint(simplify(p, KEEP)).astype(int)[:-1]
    if len(q) > 2:
        out.append("M" + "L".join(f"{x} {y}" for x, y in q) + "Z")
path = "".join(out)
(Path(__file__).resolve().parent.parent / "img/car-shadow.txt").write_text(path + "\n")
print(len(out), "outlines;", len(path), "bytes")
