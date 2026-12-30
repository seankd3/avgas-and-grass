#!/usr/bin/env python3
"""Grow spruce shoots needle by needle and photograph them from above.

A scan of a twig stretched over a bough gives needles as long as a finger.
Here every needle has its real length, so the same shoots serve a bough seen
from ten metres and a twig at arm's length. pack-flora.py takes the boughs
from here. Run alone, this writes public/textures/flora/:

  shoots.webp         sRGB colour + alpha, a 2 x 2 grid of single shoots over
                      a strip of twig bark: white spruce above black, short
                      shoots on the left and older, wider ones on the right
  shoots-relief.webp  R,G = tangent normal (GL), B = live tissue

Shoots leave the middle of the left edge. With LEAVES=1 it also lays the
boughs into the first two cells of the packed plant sheet.

Usage: python3 -I tools/flora/spruce.py
"""
import os

import numpy as np
from PIL import Image
from scipy import ndimage

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "public", "textures", "flora")
LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)

# Needle length and width, needles to a centimetre, and their colour in linear
# light. White spruce is blue-green under a bloom of wax, black spruce duller.
KINDS = {
    "white": dict(length=0.0165, width=0.00125, dense=15, leaf=(0.050, 0.078, 0.036), young=(0.082, 0.118, 0.042), bark=(0.21, 0.135, 0.08)),
    "black": dict(length=0.0105, width=0.00105, dense=17, leaf=(0.040, 0.060, 0.030), young=(0.062, 0.088, 0.036), bark=(0.13, 0.078, 0.052)),
}


def unit(v):
    return v / np.maximum(1e-9, np.linalg.norm(v, axis=-1, keepdims=True))


def linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def display(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


class Shoot:
    """Everything that grows on one picture, in metres: x along, y up the picture, z towards the eye."""

    def __init__(self, kind, seed):
        self.kind = KINDS[kind]
        self.rng = np.random.default_rng(seed)
        self.needles, self.wood = [], []

    def path(self, start, heading, length, droop=0.0, bend=0.0, n=24):
        """A stem from `start` that sags and then turns up at its tip."""
        t = np.linspace(0, 1, n)[:, None]
        angle = heading + bend * t[:, 0]
        step = np.stack([np.cos(angle), np.sin(angle), droop * (1 - 1.5 * t[:, 0])], -1)
        points = np.cumsum(unit(step), 0) * length / n
        return np.asarray(start) + points - points[0]

    def clothe(self, path, girth, age=0.0, bare=0.0, tone=1.0):
        """Wood along the path and needles all the way round it. `age` runs from this year's growth at 0 to old wood at 1."""
        k, rng = self.kind, self.rng
        steps = np.linalg.norm(np.diff(path, axis=0), axis=1)
        length = steps.sum()
        self.wood.append((path, girth, age))
        count = int(length * 100 * k["dense"] * (1 - 0.35 * age))
        if count < 3:
            return
        f = np.sort(rng.random(count)) * (1 - bare) + bare
        at = np.stack([np.interp(f, np.linspace(0, 1, len(path)), path[:, i]) for i in range(3)], -1)
        axis = unit(np.stack([np.interp(f, np.linspace(0, 1, len(path)), np.gradient(path[:, i])) for i in range(3)], -1))
        # Needles stand all round the twig. Those from below sweep up to the light.
        turn = np.arange(count) * 2.39996 + rng.normal(0, 0.25, count)
        side = unit(np.stack([-axis[:, 1], axis[:, 0], np.zeros(count)], -1))
        up = np.cross(axis, side)
        up *= np.where(up[:, 2:] < 0, -1, 1)
        round_ = side * np.cos(turn)[:, None] + up * (np.sin(turn) * 0.8 + 0.2)[:, None]
        # Tight and forward at the bud, wide open on older wood.
        lean = np.clip(rng.normal(1.02 - 0.5 * np.clip((f - 0.72) / 0.28, 0, 1), 0.13), 0.25, 1.45)[:, None]
        way = unit(axis * np.cos(lean) + unit(round_) * np.sin(lean))
        size = k["length"] * np.clip(rng.normal(1, 0.12, count), 0.6, 1.3) * (0.55 + 0.45 * np.clip(f * 9, 0, 1)) * (1 - 0.3 * np.clip((f - 0.86) / 0.14, 0, 1))
        fresh = np.clip((1 - age) * (0.35 + 0.65 * f), 0, 1)[:, None] * rng.uniform(0.3, 1, (count, 1))
        tint = np.asarray(k["leaf"]) * (1 - fresh) + np.asarray(k["young"]) * fresh
        tint = tone * tint * np.exp(rng.normal(0, 0.16, (count, 1))) * np.exp(rng.normal(0, 0.05, (count, 3)))
        # A few old needles have dried to straw.
        dry = rng.random(count) < 0.012 * age
        tint[dry] = (0.16, 0.10, 0.045)
        self.needles.append((at + round_ * girth * 0.8, way, axis, size, tint))

    def photograph(self, width, height, metre, over, deep=()):
        """Orthographic, `metre` pixels to the metre, sampled `over` times finer."""
        W, H, k = width * over, height * over, metre * over
        colour, normal = np.zeros((H, W, 3), np.float32), np.zeros((H, W, 3), np.float32)
        depth, live = np.full((H, W), -9.0, np.float32), np.zeros((H, W), np.float32)
        point, tone, facing, kind = [], [], [], []

        def splat(p, c, n, alive):
            point.append(p.reshape(-1, 3).astype(np.float32))
            tone.append(np.broadcast_to(c, p.shape).reshape(-1, 3).astype(np.float32))
            facing.append(n.reshape(-1, 3).astype(np.float32))
            kind.append(np.full(p.size // 3, alive, np.float32))

        half = self.kind["width"] / 2
        along = max(4, int(self.kind["length"] * 1.25 * k * 1.4))
        across = max(2, int(2 * half * k * 1.6))
        t, s = np.linspace(0, 1, along), np.linspace(-1, 1, across) * (1 - 0.5 / across)
        # Parallel sides, a narrow neck at the peg and a short sharp point.
        shape = np.minimum(1, 0.5 + t * 6) * np.clip((1 - t) * 6.5, 0.06, 1) ** 0.7
        T_, S_ = np.meshgrid(t, s, indexing="ij")
        for at, way, axis, size, tint in self.needles:
            curl = unit(axis * 0.6 + np.array([0, 0, 0.55]))
            ribs = unit(np.cross(way, np.array([0, 0, 1.0])))
            top = unit(np.cross(ribs, way))
            top *= np.where(top[:, 2:] < 0, -1, 1)
            for i in range(0, len(at), 20000):
                q = np.s_[i : i + 20000]
                L = size[q][:, None, None, None]
                p = at[q][:, None, None] + way[q][:, None, None] * T_[..., None] * L + curl[q][:, None, None] * (0.16 * T_**2)[..., None] * L
                p = p + ribs[q][:, None, None] * (S_ * shape[:, None] * half)[..., None]
                bulge = np.sqrt(1 - S_**2)[..., None]
                n = ribs[q][:, None, None] * S_[..., None] + top[q][:, None, None] * bulge
                p = p + top[q][:, None, None] * bulge * half * 0.7
                # Two pale bands of wax beside the keel, a dry peg and a pale point.
                wax = np.exp(-(((np.abs(S_) - 0.52) / 0.17) ** 2)) * (across > 4)
                keel = np.exp(-((S_ / 0.16) ** 2)) * (across > 4)
                c = tint[q][:, None, None] * (1 + 0.55 * wax - 0.22 * keel + 0.16 * T_)[..., None]
                c = c + np.array([0.016, 0.020, 0.022]) * wax[..., None]
                c = np.where((T_ < 0.05)[..., None], np.array([0.12, 0.075, 0.035]), c)
                splat(p, c, n, 1)
        for path, girth, age in self.wood:
            length = np.linalg.norm(np.diff(path, axis=0), axis=1).sum()
            n = max(8, int(length * k * 1.5))
            f = np.linspace(0, 1, n)
            P = np.stack([np.interp(f, np.linspace(0, 1, len(path)), path[:, i]) for i in range(3)], -1)
            axis = unit(np.gradient(P, axis=0))
            side = unit(np.cross(axis, np.array([0, 0, 1.0])))
            r = girth * (1 - 0.62 * f)
            m = max(5, int(2 * girth * k * 1.6))
            a = np.linspace(-1.5, 1.5, m)
            # Pegs left by fallen needles spiral up the bark.
            peg = np.maximum(0, np.sin(f[:, None] * length / 0.0016 + 2 * a) * np.sin(a * 5 + f[:, None] * length / 0.0031)) ** 2
            radius = r[:, None] * (1 + 0.16 * peg)
            up = np.cross(side, axis)
            n3 = side[:, None] * np.sin(a)[None, :, None] + up[:, None] * np.cos(a)[None, :, None]
            tone_ = np.asarray(self.kind["bark"]) * (1 - age) + np.array([0.105, 0.088, 0.073]) * age
            c = tone_ * (0.72 + 0.5 * peg + 0.12 * self.rng.standard_normal(peg.shape))[..., None]
            splat(P[:, None] + n3 * radius[..., None], c, n3, 0)
        p, c, n, a = (np.concatenate(v) for v in (point, tone, facing, kind))
        x, y = (p[:, 0] * k).astype(np.int32), (H / 2 - p[:, 1] * k).astype(np.int32)
        inside = (x >= 0) & (x < W) & (y >= 0) & (y < H)
        x, y, p, c, n, a = x[inside], y[inside], p[inside], c[inside], n[inside], a[inside]
        order = np.argsort(p[:, 2], kind="stable")
        x, y = x[order], y[order]
        colour[y, x], normal[y, x], depth[y, x], live[y, x] = c[order], n[order], p[order, 2], a[order]
        solid = depth > -9
        # Needles shade whatever lies under them, softly and from all round.
        ground = np.where(solid, depth, 0)
        dim = np.ones((H, W), np.float32)
        for reach, deep, much in ((0.0035, 0.004, 0.42), (0.012, 0.012, 0.42), *deep):
            blur = lambda v: ndimage.uniform_filter(ndimage.uniform_filter(v, max(3, int(reach * k) | 1)), max(3, int(reach * k) | 1))
            share = blur(solid.astype(np.float32))
            above = blur(ground) - ground * share
            dim *= 1 - much * np.clip(above / deep + 0.15 * share, 0, 1)
        colour *= dim[..., None]
        block = lambda v: v.reshape(height, over, width, over, -1).mean((1, 3))
        a = block(solid.astype(np.float32))[..., 0]
        s = np.maximum(a, 1e-4)[..., None]
        c, n, t = block(colour * solid[..., None]) / s, block(normal * solid[..., None]) / s, block(live * solid)[..., 0] / s[..., 0]
        index = ndimage.distance_transform_edt(a < 0.12, return_distances=False, return_indices=True)
        c, n, t = c[tuple(index)], n[tuple(index)], t[tuple(index)]
        # A needle is far narrower than a mip. Leave the normal short of flat.
        return c, unit(n), t, a


def spray(shoot, span, broad, pairs, girth, reach=0.965, single=0.045):
    """A flat fan: side shoots in uneven pairs along a leader, longest a third of the way out."""
    r = shoot.rng
    leader = shoot.path((0, 0, 0), 0.02, span * reach, 0.05, r.normal(0, 0.05), 60)
    shoot.clothe(leader, girth, 0.55)
    for i in range(pairs):
        for side in (-1, 1):
            f = 0.05 + 0.88 * (i + r.uniform(0, 0.75)) / pairs
            at = leader[int(f * (len(leader) - 1))]
            length = broad * min(0.55 + 1.9 * f, 1.22 * (1 - f) ** 0.8 + 0.05, 1) * r.uniform(0.62, 1.05)
            yield f, side, at, max(single, length), side * (1.02 - 0.42 * f + r.normal(0, 0.09))


def shoot_card(kind, seed, span, wide):
    """One branchlet: a leader and its side shoots, with a few of their own."""
    s = Shoot(kind, seed)
    r = s.rng
    for f, side, at, length, lean in spray(s, span, span * 0.25, 9 if wide else 5, 0.0030 if wide else 0.0022):
        stem = s.path(at + np.array([0, 0, r.normal(0, 0.004)]), lean, length, r.uniform(-0.1, 0.3), -side * r.uniform(0.15, 0.55))
        s.clothe(stem, 0.0015, 0.25)
        if length > 0.075:
            for j in range(int(length / 0.034)):
                q = 0.25 + 0.6 * (j + r.random()) / max(1, int(length / 0.034))
                p = stem[int(q * (len(stem) - 1))]
                turn = (1 if j % 2 else -1) * r.uniform(0.6, 0.95)
                s.clothe(s.path(p, lean + turn, length * r.uniform(0.28, 0.5) * (1.15 - q) + 0.012, 0.15, 0, 12), 0.0011, 0)
    return s


def bough(kind, seed, span, broad, pairs):
    """A whole bough: laterals that carry side shoots of their own."""
    s = Shoot(kind, seed)
    r = s.rng
    for f, side, at, length, lean in spray(s, span, broad, pairs, 0.011 * span / 2):
        z = np.array([0, 0, r.normal(0, 0.03)])
        # Each fan has its own vigour, so a bough reads as fingers and not as a leaf.
        own_tone = np.exp(r.normal(0, 0.2))
        stem = s.path(at + z, lean, length, r.uniform(0, 0.25), -side * r.uniform(0.1, 0.5), 32)
        s.clothe(stem, 0.0035, 0.7, tone=own_tone * 0.85)
        n = int(length / 0.062)
        for j in range(n):
            q = 0.1 + 0.86 * (j + r.random()) / max(1, n)
            p = stem[int(q * (len(stem) - 1))]
            for turn in (-1, 1):
                own = (0.05 + 0.26 * length * (1 - q)) * r.uniform(0.5, 1.15)
                s.clothe(s.path(p, lean + turn * r.uniform(0.55, 0.95), own, r.uniform(0.1, 0.8), 0, 12), 0.0018, 0.1, tone=own_tone * r.uniform(0.75, 1.3) * (0.8 + 0.4 * q))
    return s


def bough_white(cell):
    return bough("white", 11, 1.9, 0.70, 15).photograph(cell, cell, cell / 1.9, 3, ((0.04, 0.035, 0.5),))


def bough_black(cell):
    return bough("black", 12, 1.3, 0.45, 16).photograph(cell, cell, cell / 1.3, 3, ((0.03, 0.028, 0.5),))


def level(picture, target):
    c, n, t, a = picture
    return c * (target / (((c @ LUMA) * a).sum() / a.sum())), n, t, a


def bark(width, height):
    """Twig bark along the strip, tiling in x: grey scales over brown, with pegs."""
    r = np.random.default_rng(5)
    noise = lambda sx, sy: ndimage.gaussian_filter(r.standard_normal((height, width)), (sy, sx), mode="wrap") * np.sqrt(sx * sy) * 3.5
    lift = 0.6 * noise(4, 3) + 0.3 * noise(9, 4) + 0.4 * noise(1.5, 1)
    c = np.array([0.092, 0.080, 0.060]) * np.exp(0.3 * lift)[..., None]
    pale = np.clip(noise(8, 6) - 0.7, 0, 1)[..., None]
    c = c * (1 - 0.5 * pale) + np.array([0.17, 0.175, 0.15]) * 0.5 * pale
    gy, gx = np.gradient(lift)
    return c, unit(np.stack([-gx * 1.2, gy * 1.2, np.ones_like(gx)], -1)), np.zeros((height, width)), np.ones((height, width))


def main():
    W, H, row = 1024, 480, 64
    colour, relief = np.zeros((1024, 2 * W, 4), np.float32), np.zeros((1024, 2 * W, 3), np.float32)

    def lay(x, y, picture):
        c, n, t, a = picture
        h, w = a.shape
        colour[y : y + h, x : x + w] = np.concatenate([display(c), a[..., None]], -1)
        relief[y : y + h, x : x + w] = np.stack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, t], -1)

    for j, (kind, target, short, wide) in enumerate((("white", 0.088, 0.27, 0.50), ("black", 0.069, 0.2, 0.34))):
        lay(0, j * H, level(shoot_card(kind, 31 + j, short, False).photograph(W, H, W / short, 2), target))
        lay(W, j * H, level(shoot_card(kind, 41 + j, wide, True).photograph(W, H, W / wide, 2), target))
    lay(0, 2 * H, bark(2 * W, row))
    q = lambda v: Image.fromarray((np.clip(v, 0, 1) * 255 + 0.5).astype(np.uint8))
    out = os.environ.get("OUT_DIR", OUT)
    q(colour).save(os.path.join(out, "shoots.webp"), quality=86, alpha_quality=92, method=6, exact=True)
    q(relief).save(os.path.join(out, "shoots-relief.webp"), quality=84, method=6)
    if os.environ.get("LEAVES"):
        leaves, bumps = (np.asarray(Image.open(os.path.join(OUT, f + ".webp"))).copy() for f in ("leaves", "relief"))
        cell = leaves.shape[0] // 4
        for i, (picture, target) in enumerate(((bough_white(cell), 0.088), (bough_black(cell), 0.069))):
            c, n, t, a = level(picture, target)
            leaves[:cell, i * cell : (i + 1) * cell] = np.asarray(q(np.concatenate([display(c), a[..., None]], -1)))
            bumps[:cell, i * cell : (i + 1) * cell] = np.asarray(q(np.stack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, t], -1)))
        Image.fromarray(leaves).save(os.path.join(out, "leaves.webp"), quality=86, alpha_quality=92, method=6, exact=True)
        Image.fromarray(bumps).save(os.path.join(out, "relief.webp"), quality=84, method=6)
    print({f: os.path.getsize(os.path.join(out, f)) for f in sorted(os.listdir(out)) if f.endswith("webp")})


if __name__ == "__main__":
    main()
