"""Redraws the car on the home page from the design's CSV files. Not needed to run the site.

    python tools/draw_car.py ~/SkunkWorksRacing/shared-design/frame-v2

Rewrites the block between the car:start and car:end marks in index.html,
the shadow in img/favicon.svg, and js/shapes.js. Page x = -y of the car, page y = x of the car,
so the nose points up. Units are mm. The two shadow outlines are typed in below.
"""
import csv, json, re, sys
from math import dist
from pathlib import Path

src, root = Path(sys.argv[1]).expanduser(), Path(__file__).resolve().parent.parent
read = lambda n: list(csv.DictReader(open(src / n, encoding="utf-8")))
node = {r["node"]: (-float(r["y_mm"]), float(r["x_mm"])) for r in read("frame_nodes.csv")}
corner = {}
for r in read("suspension_points.csv"):
    corner.setdefault(r["corner"], {})[r["point"]] = (-float(r["y_mm"]), float(r["x_mm"]))

tubes = [[node[n.strip()] for n in t["nodes"].split(">")] for t in read("frame_tubes.csv")]
frame = [t for t in tubes if max(dist(t[0], p) for p in t) > 5]  # upright posts are dots from above
flip = lambda pts: [(-x, y) for x, y in pts]
both = lambda pts: [pts, flip(pts)]
F, R = corner["front left"], corner["rear left"]
susp = []
for c in (F, R):
    for line in ([c["LF"], c["LBJ"], c["LR"]], [c["UF"], c["UBJ"], c["UR"]], [c["TI"], c["TO"]], [c["DT"], c["DB"]]):
        susp += both(line)
bar, link = R["ARB arm on bar"], R["ARB link top (upright link hole)"]
susp.append([link, bar, flip([bar])[0], flip([link])[0]])

def tyre(c):
    x, y = c["WC"]
    return [(x - 95, y - 228), (x + 95, y - 228), (x + 95, y + 228), (x - 95, y + 228)]
tyres = both(tyre(F)) + both(tyre(R))
axle = [R["WC"], flip([R["WC"]])[0]]
seat = [(-190, 1043), (190, 1043), (165, 1468), (-165, 1468)]
head = [(-120, 1594), (120, 1594), (120, 1635), (-120, 1635)]
engine = [(-190, 1680), (190, 1680), (190, 1930), (-190, 1930)]

# --- right half of each shadow, head to foot; point i of one becomes point i of the other
MAN = "0,290 30,290 100,335 100,340 100,450 75,485 65,540 75,555 80,560 130,580 200,575 245,590 385,535 535,400 630,335 660,325 650,345 645,350 670,355 860,245 870,235 900,250 965,215 1095,115 1220,0 1230,15 1220,25 1190,80 1015,245 1030,250 1155,180 1280,95 1310,75 1300,110 1205,210 1035,315 1070,315 1305,210 1330,210 1225,310 1105,365 1075,365 1045,390 1070,400 1265,360 1230,395 1140,440 1135,440 1025,460 1030,480 1175,485 1110,520 995,545 1085,565 1085,580 1065,585 1065,590 905,605 995,650 965,660 870,660 865,670 895,695 890,705 770,700 765,715 780,735 770,745 730,740 685,730 690,760 660,770 645,800 615,790 580,755 560,790 585,795 585,830 540,830 520,865 490,855 465,890 425,865 410,895 365,905 340,890 310,920 280,885 260,915 225,890 200,900 190,885 180,860 180,855 155,845 140,925 160,1015 160,1115 150,1145 120,1250 120,1325 125,1415 125,1440 125,1445 125,1450 125,1465 125,1470 120,1480 115,1555 105,1635 85,1830 80,1830 75,1830 75,1830 75,1830 75,1830 75,1830 70,1825"
CAR = "0,-10 45,-10 185,-10 190,-15 210,155 215,225 220,310 225,345 230,345 300,380 315,390 330,400 370,425 415,450 445,470 455,475 460,480 460,480 470,480 530,470 530,465 530,455 530,430 530,380 530,325 530,320 530,315 550,315 625,315 625,315 670,315 720,315 720,325 720,340 720,380 720,445 720,455 720,535 720,545 720,590 720,630 720,640 720,650 720,660 720,725 720,740 720,775 720,775 680,775 675,775 630,775 610,775 570,775 540,775 535,775 530,775 530,770 530,720 530,690 530,675 530,650 530,645 530,630 530,630 530,590 530,590 520,585 515,585 510,580 500,580 490,590 480,595 475,600 465,605 455,615 445,625 435,630 425,635 415,640 405,650 400,655 390,665 375,670 370,680 355,685 350,690 340,700 330,705 320,710 310,720 305,720 300,720 255,755 255,770 260,835 275,1015 295,1240 310,1455 320,1525 280,1780 255,1945 415,2040 470,2040 480,2050 485,2055 475,2080 490,2085 505,2080 505,1895 695,1895 695,2355 505,2355 505,2225 420,2250 420,2310 440,2310 440,2330 0,2330"
points = lambda text: [tuple(int(v) for v in p.split(",")) for p in text.split()]
man, car = points(MAN), points(CAR)
wing = man[9:96]
detail = (root / "img/car-shadow.txt").read_text().strip()  # made by top_shadow.py

def d(pts, close=False):
    return "M" + "L".join(f"{x:.0f} {y:.0f}" for x, y in pts) + ("Z" if close else "")
whole = lambda h: d(h + flip(h)[::-1], True)
def group(name, paths, extra=""):
    return f'<g id="p-{name}"{extra}>' + "".join(f'<path pathLength="1" d="{p}"/>' for p in paths) + "</g>"
svg = "\n".join([
    f'<path id="detail" fill-rule="evenodd" d="{detail}"/>',
    '<path id="shadow"/>',
    '<g id="lines">',
    group("wheels", [d(t, True) for t in tyres] + [d(axle)]),
    group("suspension", [d(s) for s in susp]),
    group("seat", [d(seat, True), d(head, True)]),
    group("frame", [d(t) for t in frame]),
    group("steering", [d([(-234, 500), (234, 500)]), d([(0, 521), (0, 900)]), "M-130 920A130 48 0 1 0 130 920A130 48 0 1 0 -130 920Z"]),
    group("engine", [d(engine, True)]),
    "</g>",
    f'<defs><g id="p-wings"><path d="{d(wing)}"/><path d="{d(flip(wing))}"/></g></defs>'])
page = root / "index.html"
if page.exists():
    html = page.read_text()
    page.write_text(re.sub(r"(<!-- car:start -->).*?(<!-- car:end -->)", lambda m: m[1] + "\n" + svg + "\n" + m[2], html, flags=re.S))
icon = f'<path d="{whole(man)}"/>'
(root / "js/shapes.js").write_text("// Made by tools/draw_car.py. Right half of each shadow, head to foot: x, y, x, y...\n"
    f"window.SHAPES={json.dumps({'man': [v for p in man for v in p], 'car': [v for p in car for v in p]}, separators=(',', ':'))};\n")
(root / "img/favicon.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1450 -520 2900 2900"><path fill="#141619" d="M-1450-520h2900v2900h-2900z"/>'
    f'<path fill="#E8EAED" d="{whole(man)}"/></svg>\n')
(root / "img/wings.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1340 0 2680 1840" fill="#E8EAED">{icon}</svg>\n')
print(len(tubes), "tubes;", len(svg), "bytes of drawing")
