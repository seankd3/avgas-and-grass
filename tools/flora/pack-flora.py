#!/usr/bin/env python3
"""Compose the plant atlas from scanned leaves, needles, moss, grass and bark.

Downloads CC0 scans from Poly Haven and ambientCG, cuts out each leaf or
sprig, and lays them along procedural twigs. Writes public/textures/flora/:

  leaves.webp  sRGB colour + alpha, a 4 x 4 grid (see `tile` in flora/atlas.ts)
  relief.webp  R,G = tangent normal (GL), B = live tissue (0 for wood)

The grid, the root of each spray and its extent match the cards built in
src/env/boughs.ts: tree sprays leave the middle of the left edge, ground
plants stand on the bottom edge.

Usage: python3 -I tools/flora/pack-flora.py [cell pixels, default 768]
"""
import io
import json
import math
import multiprocessing
import os
import random
import sys
import urllib.request
import zipfile

import numpy as np
from PIL import Image
from scipy import ndimage

CELL = int(sys.argv[1]) if len(sys.argv) > 1 else 768
WORK = CELL * 2  # compose at twice the size, then filter down
S = WORK / 512  # the layouts below use a 512 unit cell
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "public", "textures", "flora")
CACHE = os.environ.get("FLORA_CACHE", "/tmp/gg-flora-cache")
os.makedirs(OUT, exist_ok=True)
os.makedirs(CACHE, exist_ok=True)


# ---- sources -------------------------------------------------------------
def fetch(url, name):
    path = os.path.join(CACHE, name)
    if not os.path.exists(path):
        request = urllib.request.Request(url, headers={"User-Agent": "texture-pack/1.0"})
        with urllib.request.urlopen(request, timeout=300) as r:
            data = r.read()
        with open(path + ".part", "wb") as f:
            f.write(data)
        os.replace(path + ".part", path)
    return path


def haven(asset, key, res="2k"):
    index = json.load(open(fetch(f"https://api.polyhaven.com/files/{asset}", f"{asset}.json")))
    formats = index[key][res]
    entry = formats.get("png") or formats["jpg"]
    return Image.open(fetch(entry["url"], f"{asset}-{key}-{res}"))


def ambient(asset, res="2K"):
    path = fetch(f"https://ambientcg.com/get?file={asset}_{res}-PNG.zip", f"{asset}-{res}.zip")
    archive = zipfile.ZipFile(path)
    return lambda key: Image.open(io.BytesIO(archive.read(f"{asset}_{res}-PNG_{key}.png")))


def grey(image):
    a = np.asarray(image)
    if a.ndim == 3:
        a = a[..., 0]
    return a.astype(np.float32) / (65535 if a.max() > 255 else 255)


def rgb(image):
    return np.asarray(image.convert("RGB")).astype(np.float32) / 255


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def display(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)


class Piece:
    """One cut-out, in linear light, with its root and growth direction."""

    def __init__(self, colour, alpha, normal, root, grow):
        self.c, self.a, self.n = colour, alpha, normal
        self.root = np.array(root, np.float32)  # x, y in pixels
        self.grow = grow  # radians in image space, y down
        ys, xs = np.nonzero(alpha > 0.4)
        along = (xs - root[0]) * math.cos(grow) + (ys - root[1]) * math.sin(grow)
        self.length = float(np.percentile(along, 99.5)) if len(along) else 1.0
        self.level = float((self.c @ LUMA)[alpha > 0.5].mean())
        self.mips = {}

    def at(self, scale):
        """The same piece, box filtered near to the size it is drawn at."""
        level = max(0, int(math.floor(math.log2(1 / max(scale, 1e-6)))))
        if level not in self.mips:
            f = 2**level
            h, w = (self.a.shape[0] + f - 1) // f * f, (self.a.shape[1] + f - 1) // f * f
            pad = [(0, h - self.a.shape[0]), (0, w - self.a.shape[1])]
            a = np.pad(self.a, pad)
            block = lambda v: v.reshape(h // f, f, w // f, f, -1).mean((1, 3))
            c = np.pad(self.c, pad + [(0, 0)]) * a[..., None]
            n = np.pad(self.n, pad + [(0, 0)]) * a[..., None]
            self.mips[level] = np.concatenate([block(c), block(n), block(a)], -1).astype(np.float32), f
        return self.mips[level]


def cut(colour, alpha, normal, grow, least=1500, box=None, most=1e9):
    """Split a scan into its separate leaves. `grow` points from the petiole
    towards the tip, in degrees with y down."""
    a = alpha.copy()
    if box:
        mask = np.zeros_like(a)
        x0, y0, x1, y1 = [int(v * a.shape[0]) for v in box]
        mask[y0:y1, x0:x1] = 1
        a *= mask
    labels, count = ndimage.label(a > 0.35)
    g = math.radians(grow)
    pieces = []
    for i, where in enumerate(ndimage.find_objects(labels), 1):
        own = labels[where] == i
        if not least < own.sum() < most:
            continue
        where = tuple(slice(max(0, s.start - 3), s.stop + 3) for s in where)
        own = ndimage.binary_dilation(labels[where] == i, iterations=2)
        piece = a[where] * own
        ys, xs = np.nonzero(piece > 0.4)
        along = xs * math.cos(g) + ys * math.sin(g)
        foot = along <= np.percentile(along, 0.6)
        pieces.append(Piece(linear(colour[where]), piece, normal[where] * 2 - 1, (xs[foot].mean(), ys[foot].mean()), g))
    assert pieces, "no cut-outs found"
    return pieces


def leafset(asset, grow, **kw):
    read = ambient(asset)
    return cut(rgb(read("Color")), grey(read("Opacity")), rgb(read("NormalGL")), grow, **kw)


# ---- composing -----------------------------------------------------------
class Sheet:
    def __init__(self, seed):
        self.c = np.zeros((WORK, WORK, 3), np.float32)  # premultiplied linear
        self.n = np.zeros((WORK, WORK, 3), np.float32)  # premultiplied normal
        self.t = np.zeros((WORK, WORK), np.float32)  # premultiplied live tissue
        self.a = np.zeros((WORK, WORK), np.float32)
        self.rng = random.Random(seed)

    def over(self, x0, y0, c, n, t, a, shadow=0.0):
        h, w = a.shape
        if shadow > 0:
            # Shade what lies directly under this leaf.
            r = max(1, int(2.6 * S))
            sx, sy = x0 - r // 2, y0 + r
            X0, Y0, X1, Y1 = max(0, sx), max(0, sy), min(WORK, sx + w), min(WORK, sy + h)
            if X1 > X0 and Y1 > Y0:
                m = ndimage.uniform_filter(a, r)[Y0 - sy : Y1 - sy, X0 - sx : X1 - sx]
                self.c[Y0:Y1, X0:X1] *= (1 - shadow * m)[..., None]
        X0, Y0, X1, Y1 = max(0, x0), max(0, y0), min(WORK, x0 + w), min(WORK, y0 + h)
        if X1 <= X0 or Y1 <= Y0:
            return
        s = np.s_[Y0 - y0 : Y1 - y0, X0 - x0 : X1 - x0]
        d = np.s_[Y0:Y1, X0:X1]
        k = 1 - a[s]
        self.c[d] = self.c[d] * k[..., None] + c[s]
        self.n[d] = self.n[d] * k[..., None] + n[s]
        self.t[d] = self.t[d] * k + t[s]
        self.a[d] = self.a[d] * k + a[s]

    def put(self, piece, x, y, angle, length, tint=(1, 1, 1), width=1.0, tilt=(0, 0), flip=False, shadow=0.3, live=1.0):
        """Lay a piece with its root at x, y, growing toward `angle`."""
        scale = length * S / piece.length
        image, f = piece.at(scale)
        k = scale * f
        root = piece.root / f
        turn = angle
        # Texture space offset from the root -> along/across growth.
        cg, sg = math.cos(piece.grow), math.sin(piece.grow)
        ct, st = math.cos(turn), math.sin(turn)
        flipper = -1 if flip else 1
        # sheet = R(turn) * diag(1, width*flip) * R(-grow) * (p - root) * k
        forward = np.array([[ct, -st], [st, ct]]) @ np.diag([1, width * flipper]) @ np.array([[cg, sg], [-sg, cg]]) * k
        inverse = np.linalg.inv(forward)
        h, w = image.shape[:2]
        corners = (forward @ (np.array([[0, w, 0, w], [0, 0, h, h]]) - root[:, None])) + np.array([[x * S], [y * S]])
        x0, y0 = np.floor(corners.min(1)).astype(int) - 1
        x1, y1 = np.ceil(corners.max(1)).astype(int) + 1
        if x1 < 0 or y1 < 0 or x0 > WORK or y0 > WORK:
            return
        gx, gy = np.meshgrid(np.arange(x0, x1) + 0.5 - x * S, np.arange(y0, y1) + 0.5 - y * S)
        u = inverse[0, 0] * gx + inverse[0, 1] * gy + root[0] - 0.5
        v = inverse[1, 0] * gx + inverse[1, 1] * gy + root[1] - 0.5
        out = np.stack([ndimage.map_coordinates(image[..., i], [v, u], order=1, mode="constant") for i in range(7)], -1)
        a = np.clip(out[..., 6], 0, 1)
        c = out[..., :3] * np.asarray(tint, np.float32)
        # Normals turn with the leaf. Image y runs down, normal y runs up.
        R = np.array([[ct, -st], [st, ct]]) @ np.diag([1, flipper]) @ np.array([[cg, sg], [-sg, cg]])
        nx, ny, nz = out[..., 3], -out[..., 4], out[..., 5]
        mx = R[0, 0] * nx + R[0, 1] * ny + tilt[0] * a
        my = R[1, 0] * nx + R[1, 1] * ny + tilt[1] * a
        self.over(x0, y0, c, np.stack([mx, -my, nz], -1), a * live, a, shadow)

    def twig(self, points, w0, w1, colour, live=0.0):
        """A round tapering stem through points, shaded across its width."""
        P = np.array(points, np.float32) * S
        steps = np.linalg.norm(np.diff(P, axis=0), axis=1)
        total = steps.sum()
        n = max(2, int(total / max(1.0, 0.35 * min(w0, w1) * S)))
        d = np.concatenate([[0], np.cumsum(steps)])
        s = np.linspace(0, total, n)
        X, Y = np.interp(s, d, P[:, 0]), np.interp(s, d, P[:, 1])
        W = np.maximum(0.62, 0.5 * S * (w0 + (w1 - w0) * s / total))
        pad = int(W.max()) + 3
        x0, y0 = int(X.min()) - pad, int(Y.min()) - pad
        gx, gy = np.meshgrid(np.arange(x0, int(X.max()) + pad), np.arange(y0, int(Y.max()) + pad))
        best = np.full(gx.shape, 9.0, np.float32)
        nx, ny = np.zeros_like(best), np.zeros_like(best)
        for px, py, w in zip(X, Y, W):
            r = int(w) + 2
            a, b = int(px) - x0, int(py) - y0
            box = np.s_[max(0, b - r) : b + r + 1, max(0, a - r) : a + r + 1]
            dx, dy = (gx[box] + 0.5 - px) / w, (gy[box] + 0.5 - py) / w
            q = np.hypot(dx, dy)
            near = q < best[box]
            best[box] = np.where(near, q, best[box])
            nx[box] = np.where(near, dx, nx[box])
            ny[box] = np.where(near, dy, ny[box])
        a = np.clip((1 - best) * max(1.0, W.mean()) + 0.5, 0, 1)
        grain = np.random.default_rng(int(abs(P).sum())).normal(1, 0.13, a.shape).astype(np.float32)
        shade = np.clip(1.06 - 0.42 * ny - 0.3 * best**2, 0.35, 1.4) * grain
        c = np.asarray(colour, np.float32) * shade[..., None] * a[..., None]
        z = np.sqrt(np.clip(1 - best**2, 0.05, 1))
        self.over(x0, y0, c, np.stack([nx, -ny, z], -1) * a[..., None], a * live, a, 0.25)

    def finish(self, target=None, clamp=None):
        """Filter down, match the mean light level, and bleed colour outwards."""
        block = lambda v: v.reshape(CELL, 2, CELL, 2, -1).mean((1, 3))
        c, n, t, a = block(self.c), block(self.n), block(self.t)[..., 0], block(self.a)[..., 0]
        # Close hairline gaps so thin needles survive their first mips.
        solid = np.maximum(a, 1e-4)
        c, n, t = c / solid[..., None], n / solid[..., None], t / solid
        if target:
            mean = ((c @ LUMA) * a).sum() / a.sum()
            c *= target / mean
        inside = a > 0.12
        index = ndimage.distance_transform_edt(~inside, return_distances=False, return_indices=True)
        c, n, t = c[tuple(index)], n[tuple(index)], t[tuple(index)]
        n /= np.maximum(1e-3, np.linalg.norm(n, axis=-1, keepdims=True))
        return c, n, t, a


def curve(x, y, angle, length, bend, n=10, droop=0.0):
    points = [(x, y)]
    for i in range(n):
        f = i / (n - 1)
        a = angle + bend * f
        x += math.cos(a) * length / n
        y += math.sin(a) * length / n + droop * f * length / n
        points.append((x, y))
    return points


def on(points, f):
    f = min(0.9999, max(0, f)) * (len(points) - 1)
    i = int(f)
    (x, y), (u, v) = points[i], points[i + 1]
    k = f - i
    return x + (u - x) * k, y + (v - y) * k, math.atan2(v - y, u - x)


def jitter(rng, base, spread):
    g = 1 + rng.gauss(0, spread)
    return [max(0.05, b * g * (1 + rng.gauss(0, spread * 0.35))) for b in base]


WOOD = (0.155, 0.107, 0.072)
RED_WOOD = (0.19, 0.072, 0.045)


# ---- plants --------------------------------------------------------------
def spruce(black):
    """A flat bough: opposite laterals along a leader, each a chain of real
    needle sprigs, shortest at the tip and drooping with age."""
    a = grey(haven("fir_tree_01", "twig_alpha"))
    sprigs = cut(rgb(haven("fir_tree_01", "twig_diff")), a, rgb(haven("fir_tree_01", "twig_nor_gl")), -90, box=(0.2, 0.02, 0.99, 0.86), least=4000)
    sprigs = [p for p in sprigs if p.c[p.a > 0.5][:, 1].mean() > 1.15 * p.c[p.a > 0.5][:, 0].mean()]
    sprigs.sort(key=lambda p: -p.a.sum())
    big, small = sprigs[:4], sprigs[2:]
    s = Sheet(656 + black)
    r = s.rng
    leader = [(x, 256 + 9 * math.sin(x / 473 * 6.28) - 8 * (x / 473) ** 2) for x in range(0, 474, 12)]
    count = 30 if black else 27
    laterals = []
    for i in range(count):
        f = 0.035 + 0.93 * (i + r.random() * 0.6) / count
        for side in (-1, 1):
            reach = (112 if black else 150) * (1 - f) ** 0.7 * (0.72 + 0.42 * r.random()) + 25
            # Young wood sits at a sharper angle to the leader.
            laterals.append((f, side, reach, side * (1.13 - 0.5 * f + r.gauss(0, 0.1))))
    # The leader's own wood and the oldest laterals lie underneath.
    s.twig(leader, 8.5, 2.2, WOOD)
    for f, side, reach, lean in sorted(laterals, key=lambda v: v[0] + 0.12 * r.random()):
        x, y, a = on(leader, f)
        stem = curve(x, y, a + lean, reach, -side * 0.42 * (0.6 + r.random() * 0.7), 9)
        s.twig(stem, 3.4, 1.3, WOOD)
        shade = 0.74 + 0.2 * f
        step = 15 if black else 17
        links = max(2, int(reach / step))
        for j in range(links):
            q = (j + 0.25) / links
            u, v, b = on(stem, q)
            tip = j >= links - 1
            piece = r.choice(big if not tip and reach > 60 else small)
            length = (43 if black else 50) * (0.78 + 0.4 * r.random()) * (1 - 0.3 * q)
            warm = 0.93 + 0.32 * q
            base = [shade * warm * 0.98, shade * warm * 1.0, shade * (1.04 if black else 0.9)]
            swing = (r.random() - 0.5) * 0.5 + (0 if tip else (1 if j % 2 else -1) * 0.34)
            s.put(piece, u, v, b + swing, length, jitter(r, base, 0.09), 0.85 + 0.25 * r.random(),
                  (0.35 * math.cos(b), -0.35 * math.sin(b) - 0.1), r.random() < 0.5, 0.36)
    for f in (0.86, 0.93, 0.985):
        x, y, a = on(leader, f)
        for side in (-1, 1, 0):
            s.put(r.choice(small), x, y, a + side * 0.45, 48, jitter(r, [1.12, 1.16, 0.9], 0.06), shadow=0.3, flip=side > 0)
    return s


def branch(seed, leaves, size, density, tints, droop=0.0, aspect=1.0, ribs=19, wood=WOOD, spread=1.0, squash=1.0, middle=256, swing=1.1, x1=452):
    """A leafy shoot. Twigs leave a zigzag leader and hold their leaves on
    short petioles, each turned a little differently to the light."""
    s = Sheet(seed)
    r = s.rng
    leader = [(x, middle - 30 * squash * math.sin(x / x1 * 2.7) + (r.random() - 0.5) * 5) for x in np.linspace(0, x1, 20)]
    s.twig(leader, 7.5, 1.8, wood)
    held = []
    for i in range(ribs):
        f = 0.07 + 0.9 * (i + 0.5 * r.random()) / ribs
        x, y, a = on(leader, f)
        side = 1 if i % 2 else -1
        for k in range(3):
            way = side if k != 1 else -side
            reach = (78 + 128 * r.random()) * (1 - 0.7 * f) * spread * (1, 0.8, 0.6)[k]
            stem = curve(x, y, a + way * (0.95 - 0.4 * f) * squash + r.gauss(0, 0.13), reach, -way * 0.35, 8, droop)
            s.twig(stem, 2.5, 1.05, wood)
            number = max(2, int(reach * density / size))
            for j in range(number):
                q = 0.14 + 0.88 * (j + 0.4 * r.random()) / number
                u, v, b = on(stem, q)
                held.append((q + r.random() * 0.8, u, v, b, j % 2 * 2 - 1, q, f))
    for j in range(int(9 * density)):
        u, v, b = on(leader, 0.72 + 0.28 * r.random())
        held.append((1 + r.random(), u, v, b, j % 2 * 2 - 1, 1, 1))
    for order, u, v, b, side, q, f in sorted(held):
        piece = r.choice(leaves)
        angle = b + side * swing * (0.45 + 0.75 * r.random()) + droop * 0.5
        petiole = size * (0.12 + 0.2 * r.random())
        x, y = u + math.cos(angle) * petiole, v + math.sin(angle) * petiole + droop * petiole
        s.twig([(u, v), (x, y)], 1.05, 0.85, [w * 1.5 for w in wood], 0.4)
        # Foreshorten each blade as if it hung at its own angle.
        width = aspect * (0.5 + 0.55 * r.random() ** 0.6)
        tint = jitter(r, r.choice(tints), 0.13)
        # Leaves low in the pile stand in the shade of the rest.
        depth = 0.62 + 0.42 * min(1, order / 1.5)
        s.put(piece, x, y, angle + r.gauss(0, 0.25), size * (0.72 + 0.5 * r.random()), [t * depth for t in tint], width,
              (r.gauss(0, 0.36), r.gauss(0, 0.36)), r.random() < 0.5, 0.34)
    return s


def hue(pieces, colour):
    """Repaint a leaf set around another mean colour, keeping its veins."""
    out = []
    for p in pieces:
        level = (p.c @ LUMA)[..., None] / p.level
        own = p.c / np.maximum(1e-4, p.c @ LUMA)[..., None] * p.level
        mean = own[p.a > 0.5].mean(0)
        c = np.asarray(colour, np.float32) * level * np.clip(p.c / np.maximum(1e-4, mean * level), 0.4, 1.8) ** 0.5
        q = Piece(c, p.a, p.n, p.root, p.grow)
        out.append(q)
    return out


def tufts(seed, sedge):
    """Whole scanned tussocks, with single blades and seed heads around them."""
    s = Sheet(seed)
    r = s.rng
    a = grey(haven("grass_medium_01", "Alpha"))
    n = rgb(haven("grass_medium_01", "nor_gl"))
    box = (0.0, 0.76, 0.75, 1.0)
    fresh = cut(rgb(haven("grass_medium_01", "Diffuse")), a, n, -90, box=box, least=9000)
    dry = cut(rgb(haven("grass_medium_01", "dry_diff")), a, n, -90, box=box, least=9000)
    blade_a = grey(haven("grass_medium_02", "Alpha"))
    blades = cut(rgb(haven("grass_medium_02", "Diffuse")), blade_a, rgb(haven("grass_medium_02", "nor_gl")), -90, box=(0, 0, 1, 0.98), least=9000)
    blades = [p for p in blades if p.a.shape[0] > 1.6 * p.a.shape[1]]
    single = leafset("Foliage001", -90) + blades
    heads = leafset("Foliage002", -90, least=4000) if not sedge else leafset("Foliage003", -90, least=4000)
    straw, green = [1.25, 1.0, 0.62], [0.82, 1.0, 0.62]
    for layer in range(3):
        for i in range(34):
            side = max(-1.7, min(1.7, r.gauss(0, 1)))
            x = 256 + 52 * side + (r.random() - 0.5) * 44
            lean = 0.12 * side + r.gauss(0, 0.1)
            tall = (205 + 190 * r.random()) * (1 - 0.1 * min(2, abs(side))) * (0.8 + 0.1 * layer)
            dead = r.random() < (0.52 if sedge else 0.36)
            piece = r.choice(single)
            tint = jitter(r, straw if dead else green, 0.16)
            if dead:
                g = piece.level * 1.5
                tint = [tint[0] * g / max(0.01, float(piece.c[piece.a > 0.5][:, k].mean())) * w for k, w in enumerate((1.25, 1.02, 0.52))]
            depth = 0.55 + 0.2 * layer
            blade(s, piece, x, 516, -math.pi / 2 + lean, tall, (5.6 if sedge else 6.8) * (0.7 + 0.6 * r.random()), [t * depth for t in tint], lean * 1.1 + r.gauss(0, 0.3))
        for i in range(2):
            pool = dry if r.random() < (0.6 if sedge else 0.4) else fresh
            p = r.choice(pool)
            x = 256 + max(-75, min(75, r.gauss(0, 52)))
            s.put(p, x, 520, -math.pi / 2 + r.gauss(0, 0.08), 95 + 45 * r.random(), [t * (0.7 + 0.16 * layer) for t in jitter(r, [1, 1, 1], 0.1)], 0.9, flip=r.random() < 0.5, shadow=0.2)
    for i in range(4 if sedge else 5):
        x = 256 + max(-80, min(80, r.gauss(0, 60)))
        lean = (x - 256) * 0.0022 + r.gauss(0, 0.1)
        s.put(r.choice(heads), x, 514, -math.pi / 2 + lean, 330 + 130 * r.random(), jitter(r, [1.5, 1.32, 1.0], 0.1), 0.8, shadow=0.1, flip=r.random() < 0.5)
    return s


def blade(s, piece, x, y, angle, length, width, tint, bend):
    """Bend a straight scanned blade along an arc by drawing it in slices."""
    points = curve(x, y, angle, length, bend, 12)
    light = float(piece.level)
    mean = piece.c[piece.a > 0.5].mean(0)
    colour = mean * np.asarray(tint, np.float32)
    colour *= min(1, 0.42 / float(colour @ LUMA))
    P = np.array(points, np.float32) * S
    n = int(length * S * 2.2)
    t = np.linspace(0, 1, n)
    X = np.interp(t, np.linspace(0, 1, len(P)), P[:, 0])
    Y = np.interp(t, np.linspace(0, 1, len(P)), P[:, 1])
    W = np.maximum(0.7, 0.5 * S * width * np.minimum(1, 0.55 + 1.6 * t) * np.clip((1 - t) * 1.5, 0, 1) ** 0.8)
    dx, dy = np.gradient(X), np.gradient(Y)
    m = np.hypot(dx, dy)
    ax, ay = -dy / m, dx / m
    pad = int(W.max()) + 3
    x0, y0 = int(X.min()) - pad, int(Y.min()) - pad
    w, h = int(X.max()) + pad - x0, int(Y.max()) + pad - y0
    c, nn = np.zeros((h, w, 3), np.float32), np.zeros((h, w, 3), np.float32)
    a = np.zeros((h, w), np.float32)
    # Take the lengthwise streaks and age spots from the scan.
    ys, xs = np.nonzero(piece.a > 0.6)
    rows = {}
    top, bottom = ys.min(), ys.max()
    k = int(W.max() * 1.6) + 2
    for j in np.linspace(-1, 1, 2 * k + 1):
        px, py = X + ax * W * j - x0, Y + ay * W * j - y0
        ix, iy = np.clip(px.astype(int), 0, w - 1), np.clip(py.astype(int), 0, h - 1)
        sy = np.clip((bottom + (top - bottom) * t).astype(int), top, bottom)
        if not rows:
            for v in np.unique(sy):
                line = np.nonzero(piece.a[v] > 0.6)[0]
                rows[v] = (line.min(), line.max()) if len(line) else (0, 0)
        lo = np.array([rows[v][0] for v in sy])
        hi = np.array([rows[v][1] for v in sy])
        sx = (lo + (hi - lo) * (0.12 + 0.76 * (j * 0.5 + 0.5))).astype(int)
        streak = (piece.c[sy, sx] @ LUMA) / max(1e-3, light)
        fold = 1.12 - 0.34 * (j > 0) - 0.2 * abs(j)
        c[iy, ix] = colour * (np.clip(streak, 0.45, 1.8) * fold * (0.5 + 0.62 * t))[:, None]
        a[iy, ix] = 1
        nn[iy, ix] = np.stack([ax * j * 0.8, -ay * j * 0.8, np.full(n, 0.75)], -1)
    s.over(x0, y0, c * a[..., None], nn * a[..., None], a, a, 0.12)


def bush(seed, leaves, stems, size, tints, wood, twiggy=1.0, tall=(300, 460), extra=None):
    """A low clump of upright stems with small alternate leaves."""
    s = Sheet(seed)
    r = s.rng
    for i in range(stems):
        spread = r.uniform(-1, 1)
        x = 256 + spread * 72
        length = r.uniform(*tall) * (1 - 0.28 * abs(spread))
        stem = curve(x, 514, -math.pi / 2 + spread * 0.42 + r.gauss(0, 0.07), length, r.gauss(0, 0.3) - spread * 0.18, 12)
        s.twig(stem, 3.6, 1.3, wood)
        colour = r.choice(tints)
        held = [(q, *on(stem, q), 1) for q in np.linspace(0.18, 1, int(length / (size * 0.62)))]
        for k in range(int(5 * twiggy)):
            q = r.uniform(0.2, 0.85)
            x, y, a = on(stem, q)
            side = r.choice((-1, 1))
            limb = curve(x, y, a + side * r.uniform(0.5, 0.95), length * r.uniform(0.16, 0.36) * (1.15 - q), -side * 0.4, 8)
            s.twig(limb, 2.0, 1.0, wood)
            held += [(q, *on(limb, z), 0.92) for z in np.linspace(0.2, 1, max(3, int(length * 0.25 / (size * 0.6))))]
        for j, (q, x, y, a, scale) in enumerate(held):
            side = 1 if j % 2 else -1
            depth = 0.55 + 0.5 * min(1, (514 - y) / 330)
            s.put(r.choice(leaves), x, y, a + side * r.uniform(0.4, 1.35), size * scale * r.uniform(0.7, 1.2),
                  [t * depth for t in jitter(r, colour, 0.16)], r.uniform(0.55, 1.05), (r.gauss(0, 0.35), r.gauss(0, 0.35)), r.random() < 0.5, 0.32)
        if extra:
            extra(s, r, stem, length)
    return s


def fireweed():
    willow = [p for p in narrow_leaves()]
    petals = hue(leafset("LeafSet014", -90), (0.5, 0.15, 0.32))
    s = Sheet(668)
    r = s.rng
    for i in range(7):
        spread = (i - 3) / 3 + r.gauss(0, 0.12)
        stem = curve(256 + spread * 58, 514, -math.pi / 2 + spread * 0.3, r.uniform(330, 455) * (1 - 0.2 * abs(spread)), r.gauss(0, 0.16), 14)
        s.twig(stem, 3.6, 1.3, (0.27, 0.07, 0.045))
        for j in range(40):
            q = 0.08 + 0.6 * j / 40
            x, y, a = on(stem, q)
            side = 1 if j % 2 else -1
            colour = r.choice([(0.72, 1.05, 0.55), (0.8, 1.0, 0.6), (0.95, 1.0, 0.5), (1.7, 0.62, 0.45)])
            s.put(r.choice(willow), x, y, a + side * r.uniform(0.75, 1.35), 74 * (1.1 - 0.75 * q) * r.uniform(0.8, 1.15), jitter(r, colour, 0.13), r.uniform(0.55, 1), (r.gauss(0, 0.3), r.gauss(0, 0.3)), side < 0, 0.3)
        for j in range(44):
            q = 0.66 + 0.34 * j / 44
            x, y, a = on(stem, q)
            open_ = max(0.16, 1 - (q - 0.66) / 0.3)
            side = 1 if j % 2 else -1
            u = x + side * (4 + 15 * open_) * r.uniform(0.5, 1.1)
            v = y - 3 + r.gauss(0, 2)
            s.twig([(x, y), (u, v)], 1.2, 1.0, (0.3, 0.06, 0.09))
            for k in range(4 if open_ > 0.3 else 1):
                s.put(r.choice(petals), u, v, k * 1.57 + r.gauss(0, 0.35), (6 + 10 * open_), jitter(r, [1.1, 1, 1.05] if open_ > 0.3 else [0.6, 0.5, 0.6], 0.16), r.uniform(0.6, 1.05), (r.gauss(0, 0.3), r.gauss(0, 0.3)), shadow=0.25)
    return s


def narrow_leaves():
    # The scan's mask trails threads across the sheet. Open it to drop them.
    a = grey(haven("shrub_02", "Alpha"))
    core = ndimage.binary_opening(a > 0.5, np.hypot(*np.mgrid[-11:12, -11:12]) < 11.5)
    a = a * ndimage.binary_dilation(core, iterations=5)
    leaves = cut(rgb(haven("shrub_02", "Diffuse")), a, rgb(haven("shrub_02", "nor_gl")), -90, box=(0.23, 0.02, 1, 0.9), least=9000)
    return [p for p in leaves if p.a.shape[0] > 2.4 * p.a.shape[1]]


def cushion(seed, tint, count, size, wide=False):
    a = grey(haven("moss_01", "Alpha"))
    fronds = cut(rgb(haven("moss_01", "Diffuse")), a, rgb(haven("moss_01", "nor_gl")), -90, least=5000)
    fronds = [p for p in fronds if p.a.shape[0] < 2.6 * p.a.shape[1]]
    if tint is not None:
        fronds = hue(fronds, tint)
    s = Sheet(seed)
    r = s.rng
    spots = []
    for i in range(count):
        x = 256 + r.uniform(-1, 1) * 212
        spots.append((x, 512 - r.random() * (400 - (x - 256) ** 2 * 0.0072)))
    # Far fronds first: the pile leans toward the reader.
    for x, y in sorted(spots, key=lambda p: p[1]):
        depth = 0.72 + 0.4 * r.random()
        s.put(r.choice(fronds), x, y + size * 0.4, -math.pi / 2 + r.gauss(0, 0.5), size * r.uniform(0.7, 1.25), jitter(r, [depth] * 3, 0.1), r.uniform(0.8, 1.3) if not wide else r.uniform(1.1, 1.6), (r.gauss(0, 0.3), r.gauss(0, 0.3)), r.random() < 0.5, 0.4)
    return s


def bark(asset_colour, asset_normal, target, contrast=1.0):
    size = (CELL, CELL)
    c = linear(rgb(asset_colour.convert("RGB").resize(size, Image.LANCZOS)))
    n = rgb(asset_normal.convert("RGB").resize(size, Image.LANCZOS)) * 2 - 1
    target = np.asarray(target, np.float32)
    mean = c.reshape(-1, 3).mean(0)
    c = target * np.clip(c / mean, 0.02, 4) ** contrast
    c *= target / c.reshape(-1, 3).mean(0)
    n /= np.maximum(1e-3, np.linalg.norm(n, axis=-1, keepdims=True))
    return c, n, np.zeros(size, np.float32), np.ones(size, np.float32)


def birch_bark():
    """Cherry bark has the same raised horizontal breathing pores as paper
    birch. Bleach it, then add the black scars under old branches."""
    c, n, t, a = bark(haven("sakura_bark", "Diffuse", "1k"), haven("sakura_bark", "nor_gl", "1k"), (0.585, 0.54, 0.44), 0.62)
    r = random.Random(5)
    yy, xx = np.mgrid[0:CELL, 0:CELL].astype(np.float32) * (512 / CELL)
    rough = ndimage.gaussian_filter(np.random.default_rng(3).normal(0, 1, (CELL, CELL)), CELL / 190).astype(np.float32)
    rough /= rough.std()

    def stain(mask, colour):
        c[:] = c * (1 - mask[..., None]) + np.asarray(colour, np.float32) * mask[..., None]

    def clear(x, y):
        # Flaps, grass blades and broken ends sample these plain strips.
        return not (0 < x < 240 and y < 180)

    for _ in range(230):
        x, y, w, h = r.uniform(0, 512), r.uniform(0, 512), r.uniform(4, 25), r.uniform(0.8, 1.9)
        if clear(x, y):
            q = np.hypot((xx - x) / w, (yy - y) / h) + 0.16 * rough
            stain(np.clip((1.1 - q) * 2.2, 0, 1) * 0.74, (0.09, 0.066, 0.052))

    def scar(x, y, w, h):
        dx, dy = np.abs(xx - x) / (w / 2), (yy - y) / h
        arm = np.abs(dy - dx * 0.9) - 0.2 * (1 - 0.45 * dx) + 0.07 * rough
        stain(np.clip(-arm * 7, 0, 1) * (dx < 1), (0.028, 0.022, 0.019))
        q = np.hypot((xx - x) / (w * 0.13), (yy - y - h * 0.14) / (h * 0.2)) + 0.1 * rough
        stain(np.clip((1 - q) * 3, 0, 1), (0.016, 0.012, 0.011))

    for _ in range(9):
        x, y = r.uniform(30, 480), r.uniform(20, 460)
        if clear(x, y) and clear(x + 30, y + 30) and clear(x - 30, y + 30):
            scar(x, y, r.uniform(24, 50), r.uniform(15, 32))
    return c, n, t, a


def aspen():
    round_ = leafset("LeafSet009", -90) + leafset("LeafSet024", -90)
    gold = hue(round_, (0.60, 0.37, 0.045))
    # The sheet's top quarter is held clear for a single trembling leaf.
    s = branch(659, gold, 25, 2.2, [(1, 1, 1), (1.12, 0.92, 0.7), (0.82, 1.02, 0.9), (1.05, 1.08, 1)], ribs=16, squash=0.8, middle=330, aspect=1.05, spread=0.86)
    cut_ = int(0.262 * WORK)
    for v in (s.c, s.n, s.t, s.a):
        v[:cut_] = 0
    s.put(gold[1], 448, 125, -math.pi / 2, 118, shadow=0)
    return s


def cells():
    yellow = leafset("LeafSet007", 0)
    olive = leafset("LeafSet006", 0)
    alder = leafset("LeafSet001", -90) + leafset("LeafSet024", -90)
    oval_a = grey(haven("shrub_04", "Alpha"))
    oval = cut(rgb(haven("shrub_04", "Diffuse")), oval_a, rgb(haven("shrub_04", "nor_gl")), -90, box=(0.05, 0.05, 0.7, 0.98), least=9000)
    narrow = narrow_leaves()
    small = hue(alder, (0.115, 0.14, 0.04))
    red = hue(leafset("LeafSet015", -90, most=520000), (0.2, 0.062, 0.032))
    # Mean light levels keep the exposure the rest of the valley was set to.
    yield "white", lambda: spruce(False).finish(0.072)
    yield "black", lambda: spruce(True).finish(0.055)
    yield "birch", lambda: branch(658, yellow * 2 + olive, 22, 2.1, [(0.86, 0.86, 0.9), (0.95, 0.8, 0.6), (0.7, 0.86, 0.9)], droop=0.3).finish(0.2)
    yield "aspen", lambda: aspen().finish(0.25)
    yield "bark", lambda: bark(ambient("Bark014", "1K")("Color"), ambient("Bark014", "1K")("NormalGL"), (0.158, 0.118, 0.088), 1.05)
    yield "paper", birch_bark
    yield "alder", lambda: branch(662, hue(alder, (0.085, 0.13, 0.034)), 29, 2.0, [(1, 1, 1), (1.3, 1.12, 0.8), (0.85, 1, 1)]).finish(0.12)
    yield "willow", lambda: branch(663, hue(narrow, (0.25, 0.2, 0.045)), 33, 2.5, [(1, 1, 1), (1.2, 0.95, 0.7), (0.75, 1.05, 1)], swing=0.8, aspect=1.0).finish(0.19)
    yield "grass", lambda: tufts(664, False).finish(0.2)
    yield "sedge", lambda: tufts(665, True).finish(0.21)
    yield "dwarf", lambda: bush(666, red, 19, 19, [(1, 0.9, 1), (1.05, 1.6, 0.9), (0.72, 0.7, 0.9), (0.5, 1.8, 1.0), (0.75, 1.5, 0.9)], RED_WOOD, 1.5).finish(0.088)
    yield "berry", lambda: bush(667, small + hue(oval, (0.115, 0.14, 0.04)), 20, 17, [(1, 1, 1), (1.25, 1.05, 0.8), (2.3, 0.6, 0.55), (0.85, 1.1, 1)], RED_WOOD, 1.7).finish(0.12)
    yield "fireweed", lambda: fireweed().finish(0.15)
    yield "moss", lambda: cushion(669, None, 760, 40).finish(0.2)
    yield "lichen", lambda: cushion(670, (0.29, 0.30, 0.19), 700, 32, True).finish(0.27)
    yield "reindeer", lambda: cushion(671, (0.33, 0.34, 0.235), 900, 38).finish(0.29)


JOBS = []


def run(i):
    return JOBS[i][1]()


if __name__ == "__main__":
    only = os.environ.get("ONLY")
    JOBS.extend(cells())
    wanted = [i for i, (name, _) in enumerate(JOBS) if not only or name in only.split(",")]
    big = CELL * 4
    colour, relief = np.zeros((big, big, 4), np.float32), np.zeros((big, big, 3), np.float32)
    relief[..., 2] = 0.5
    # Fork after the scans are cut so the workers share them.
    with multiprocessing.get_context("fork").Pool(4) as pool:
        sheets = pool.map(run, wanted, chunksize=1)
    for i, (c, n, t, a) in zip(wanted, sheets):
        y, x = i // 4 * CELL, i % 4 * CELL
        colour[y : y + CELL, x : x + CELL, :3] = display(c)
        colour[y : y + CELL, x : x + CELL, 3] = a
        relief[y : y + CELL, x : x + CELL] = np.stack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, t], -1)
        print(f"{JOBS[i][0]}: coverage {a.mean():.3f}", flush=True)
    out = os.environ.get("OUT_DIR", OUT)
    q = lambda v: Image.fromarray((np.clip(v, 0, 1) * 255 + 0.5).astype(np.uint8))
    q(colour).save(os.path.join(out, "leaves.webp"), quality=86, alpha_quality=92, method=6, exact=True)
    q(relief).save(os.path.join(out, "relief.webp"), quality=84, method=6)
    print({f: os.path.getsize(os.path.join(out, f)) for f in ("leaves.webp", "relief.webp")})
