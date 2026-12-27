"""Packs the 3D model for the home page. Not needed to run the site.

    cad step export car_v2.step car.glb
    python tools/pack_car.py car.glb

Writes data/car.bin.gz: every part of the car, sorted into the groups named in data/parts.json.
Positions are in steps of 0.2 mm; normals are worked out in the browser.
"""
import gzip, json, re, struct, sys
from pathlib import Path
import numpy as np

STEP = 0.2
raw = Path(sys.argv[1]).read_bytes()
n = struct.unpack("<I", raw[12:16])[0]
g = json.loads(raw[20:20 + n])
blob = raw[28 + n:]
def read(i):
    a, t = g["accessors"][i], {5126: "<f4", 5125: "<u4", 5123: "<u2"}
    v, k = g["bufferViews"][a["bufferView"]], {"SCALAR": 1, "VEC3": 3}[a["type"]]
    out = np.frombuffer(blob, t[a["componentType"]], a["count"] * k, v.get("byteOffset", 0) + a.get("byteOffset", 0))
    return out.reshape(-1, 3) if k == 3 else out

# first match wins: pattern, group, material
RULES = [(r"tyre", "wheels", "rubber"), (r"rim|hub", "wheels", "dark"), (r"disc", "wheels", "steel"), (r"caliper", "wheels", "dark"),
         (r"frame_v2/", "frame", "tube"), (r"steering_wheel", "steering", "rubber"),
         (r"steering_rack|shaft$|joint_[12]|column|rack_cover", "steering", "steel"),
         (r"belt|lap_", "seat", "belt"), (r"seat|head_|firewall", "seat", "carbon"),
         (r"pedal|accelerator|master|pivot|lever", "pedals", "steel"),
         (r"engine_", "engine", "dark"), (r"drive_shaft|cv_joint|rear_end", "drive", "steel"),
         (r"damper", "suspension", "dark"), (r"suspension_v2|anti_roll|brackets", "suspension", "steel")]
SKIP = r"brackets_v2/.*bolt|rear_end_v2/bolt|collar"        # fasteners, too small to see

def spots(i, m=np.eye(4)):
    node = g["nodes"][i]
    t = np.eye(4)
    if "matrix" in node:
        t = np.array(node["matrix"], float).reshape(4, 4).T
    elif i:                                                  # the root only turns the car upright for viewers
        if "rotation" in node:
            x, y, z, w = node["rotation"]
            t[:3, :3] = [[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)]]
        t[:3, 3] = node.get("translation", [0, 0, 0])
    m = m @ t
    if "mesh" in node:
        yield node["name"], node["mesh"], m
    for c in node.get("children", []):
        yield from spots(c, m)

parts, P, I = [], [], []
for name, mesh, m in spots(g["scenes"][0]["nodes"][0]):
    if re.search(SKIP, name):
        continue
    group, mat = next((b, c) for a, b, c in RULES if re.search(a, name))
    vs, ix, at = [], [], 0
    for p in g["meshes"][mesh]["primitives"]:
        v = read(p["attributes"]["POSITION"])
        vs.append(v); ix.append(read(p["indices"]).astype(int) + at); at += len(v)
    v = np.vstack(vs) @ m[:3, :3].T + m[:3, 3]
    q, back = np.unique(np.rint(v / STEP).astype(int), axis=0, return_inverse=True)
    t = back.reshape(-1)[np.concatenate(ix)].reshape(-1, 3)
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    c = (v.min(0) + v.max(0)) / 2
    side = [int(np.sign(c[0] - 1335)), 0 if abs(c[1]) < 60 else int(np.sign(c[1]))]
    parts.append([group, mat, side[0], side[1], len(q), len(t)])
    P.append(np.diff(q, axis=0, prepend=0)); I.append(np.diff(t.reshape(-1), prepend=0))
P, I = np.vstack(P), np.concatenate(I)
planes = lambda a: np.frombuffer(a.astype("<i2").tobytes(), np.uint8).reshape(-1, 2).T.tobytes()   # low bytes, then high
assert abs(P).max() < 32768 and abs(I).max() < 32768
head = json.dumps({"step": STEP, "parts": parts}, separators=(",", ":")).encode()
body = struct.pack("<I", len(head)) + head + b"".join(planes(P[:, k]) for k in range(3)) + planes(I)
out = Path(__file__).resolve().parent.parent / "data/car.bin.gz"
out.write_bytes(gzip.compress(body, 9, mtime=0))
print(len(parts), "parts;", len(I) // 3, "triangles;", len(P), "points;", out.stat().st_size, "bytes")
from collections import Counter
c = Counter()
for a in parts: c[a[0]] += a[5]
print(dict(c))
