"""Draws every Moolah logo file. Run it from this folder: python make-logo.py .

Every cow coordinate sits on a 16-unit grid of a 256 canvas, so the mark is
pixel-exact at 16, 32, 48 and 64 px."""
import os, sys

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)

BLUE = "#12205a"    # the app's board
YELLOW = "#ffcf3f"  # the app's "this one" mark
WHITE = "#ffffff"
BLACK = "#000000"

def fmt(v):
    return f"{round(v, 2):g}"

def poly(pts, s=1.0, dx=0.0, dy=0.0):
    return "M" + " L".join(f"{fmt(x*s+dx)} {fmt(y*s+dy)}" for x, y in pts) + " Z"

def rect(x0, y0, x1, y1, **k):
    return poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], **k)

def path(d, fill):
    return f'<path fill="{fill}" fill-rule="evenodd" d="{d}"/>'

def svg(w, h, title, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {fmt(w)} {fmt(h)}" width="{fmt(w)}" height="{fmt(h)}" '
            f'role="img"><title>{title}</title>{body}</svg>\n')

# ---------- the cow (grid unit 16) ----------
HEAD = [(32,32),(48,32),(48,64),(208,64),(208,32),(224,32),(224,80),(192,80),(192,96),(224,96),(224,128),(192,128),
        (192,144),(64,144),(64,128),(32,128),(32,96),(64,96),(64,80),(32,80)]
EYES = [(96,96,112,112), (144,96,160,112)]
MUZZLE = (48,160,208,224)
NOSTRILS = [(80,176,112,208), (144,176,176,208)]

def cow(head, muzzle, nostrils=None, s=1.0, dx=0.0, dy=0.0):
    """nostrils=None cuts them out of the muzzle; a colour fills them instead."""
    k = dict(s=s, dx=dx, dy=dy)
    h = poly(HEAD, **k) + " " + " ".join(rect(*e, **k) for e in EYES)
    m = rect(*MUZZLE, **k)
    n = " ".join(rect(*r, **k) for r in NOSTRILS)
    out = path(h, head)
    if nostrils is None:
        out += path(m + " " + n, muzzle)
    else:
        out += path(m, muzzle) + path(n, nostrils)
    return out

# The color logo always sits on its deep blue tile, so the yellow muzzle only ever touches deep blue
# (10:1). On white, yellow is only 1.5:1. The other versions are the cow alone.
# Schemes for the cow alone: (head, muzzle, wordmark)
SCHEMES = {
    "reversed": (WHITE, YELLOW, WHITE),   # on the deep blue board or any dark background
    "blue":     (BLUE, BLUE, BLUE),       # one colour
    "black":    (BLACK, BLACK, BLACK),
    "white":    (WHITE, WHITE, WHITE),
}

def tile(dx=0.0, dy=0.0):
    """The deep blue square with the white cow and yellow muzzle. Its eyes and nostrils show the tile."""
    return path(rect(0, 0, 256, 256, dx=dx, dy=dy), BLUE) + cow(WHITE, YELLOW, dx=dx, dy=dy)

# ---------- the wordmark: squared lowercase, ascender 0, x-height 56, baseline 176 ----------
# Verticals 28, horizontals 24 (thinner, so they look the same weight).
def wordmark(fill, s=1.0, dx=0.0, dy=0.0):
    k = dict(s=s, dx=dx, dy=dy)
    p = [poly([(0,56),(168,56),(168,176),(140,176),(140,80),(98,80),(98,176),(70,176),(70,80),(28,80),(28,176),(0,176)], **k)]
    for x in (188, 320):
        p.append(rect(x,56,x+112,176,**k) + " " + rect(x+28,80,x+84,152,**k))
    p.append(rect(452,0,480,176,**k))
    x = 500
    p.append(poly([(x,56),(x+112,56),(x+112,176),(x,176),(x,100),(x+84,100),(x+84,80),(x,80)], **k) + " " + rect(x+28,124,x+84,152,**k))
    x = 632
    p.append(poly([(x,0),(x+28,0),(x+28,56),(x+112,56),(x+112,176),(x+84,176),(x+84,80),(x+28,80),(x+28,176),(x,176)], **k))
    return path(" ".join(p), fill)
WM_W, WM_H = 744, 176

def write(name, content):
    open(os.path.join(OUT, name), "w", newline="\n").write(content)

for key, (head, muz, wm) in SCHEMES.items():
    write(f"moolah-symbol-{key}.svg", svg(256, 256, "Moolah", cow(head, muz)))

    # Horizontal: the ascenders line up with the top of the head (y 64), the baseline with the muzzle's bottom (y 224).
    s = 160 / WM_H
    x0 = 224 + 48
    w = round(x0 + WM_W * s + 32)
    write(f"moolah-horizontal-{key}.svg", svg(w, 256, "Moolah", cow(head, muz) + wordmark(wm, s, x0, 64)))

    # Stacked: cow above, wordmark below, centred.
    s2 = 0.5
    W = 448
    body = cow(head, muz, dx=(W-256)/2, dy=-16) + wordmark(wm, s2, (W - WM_W*s2)/2, 208 + 40)
    write(f"moolah-stacked-{key}.svg", svg(W, 208 + 40 + WM_H*s2 + 16, "Moolah", body))

    if key != "reversed":
        write(f"moolah-wordmark-{key}.svg", svg(WM_W, WM_H, "Moolah", wordmark(wm)))

# Color: the tile. Its files are cropped to the tile's edges, so leave clear space around them.
write("moolah-symbol-color.svg", svg(256, 256, "Moolah", tile()))
s = 160 / WM_H
x0 = 256 + 48
write("moolah-horizontal-color.svg", svg(round(x0 + WM_W * s), 256, "Moolah", tile() + wordmark(BLUE, s, x0, 48)))
s2 = 0.5
W = round(WM_W * s2)
write("moolah-stacked-color.svg", svg(W, 256 + 40 + WM_H * s2, "Moolah", tile(dx=(W - 256) / 2) + wordmark(BLUE, s2, 0, 256 + 40)))
print("ok")
