"""Rebuild public/textures/places with Blender 5.3 on CPU.

    blender --background --python tools/assets/bake-places.py

Uses NumPy, Pillow (WebP), Noto Sans Bold, Noto Sans CJK Bold and Liberation Mono Bold.
Coordinates are in atlas texels, down from the top left. Each relief is a
dense sculpted grid, independent of the paint layer. Cycles projects that
mesh onto a +Z quad. Work a row at a time to bound BVH and UV memory.
"""
from pathlib import Path
from time import perf_counter

import bpy
import numpy as np
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parents[2] / "public/textures/places"
N = 512
rng = np.random.default_rng(773)
Y, X = np.mgrid[:N, :N].astype('f') + .5


def noise(w=N, h=N, size=(N, N)):
    """Signed, band-limited surface variation."""
    a = rng.standard_normal((h, w), dtype='f')
    return np.asarray(Image.fromarray(a).resize(size, Image.Resampling.BICUBIC))


def unit(a):
    return np.clip(a, 0, 1)


def bell(d, radius):
    return np.exp(-np.square(d / radius))


def repeat(d, pitch):
    return abs((d + pitch / 2) % pitch - pitch / 2)


def bytes_rgb(a):
    return np.uint8(np.clip(a, 0, 255).round())


class Panel:
    def __init__(self, height, color, rough, metal=0):
        self.z = np.array(height, dtype='f')
        self.rgb = np.broadcast_to(color, (*self.z.shape, 3)).astype('f')
        self.rough = np.broadcast_to(rough, self.z.shape).astype('f')
        self.metal = np.broadcast_to(metal, self.z.shape).astype('f')

    def coat(self, mask, color, rough=None, metal=None):
        m = unit(mask)
        self.rgb += (np.asarray(color) - self.rgb) * m[..., None]
        if rough is not None:
            self.rough += (rough - self.rough) * m
        if metal is not None:
            self.metal += (metal - self.metal) * m

    def lettering(self, text, x, y, width, height, color, mono=False):
        # Supersample the stencil independently of the underlying metal or wood.
        font = ImageFont.truetype(
            '/usr/share/fonts/liberation/LiberationMono-Bold.ttf' if mono else
            '/usr/share/fonts/noto-cjk/NotoSansCJK-Bold.ttc' if '✚' in text else
            '/usr/share/fonts/noto/NotoSans-Bold.ttf', 256)
        left, top, right, bottom = font.getbbox(text)
        glyphs = Image.new('L', (right - left, bottom - top))
        ImageDraw.Draw(glyphs).text((-left, -top), text, font=font, fill=255)
        mask = Image.new('L', self.z.shape[::-1])
        width = min(width, round(glyphs.width * height / glyphs.height))
        mask.paste(glyphs.resize((width, height), Image.Resampling.LANCZOS),
                   (x - width // 2, y - height // 2))
        self.coat(np.asarray(mask) / 255., color)


def timber(kind):
    ply, logs = kind == 'ply', kind == 'logs'
    u, v = (X, Y) if ply else (Y, X)
    pitch = 32 if ply else N / 11 if logs else N / 17
    course = (u // pitch).astype(int)
    edge = repeat(u, pitch)
    across = u % pitch - pitch / 2
    # A cylinder cut back to the chinking bed, or two chamfered arrises.
    if logs:
        z = np.sqrt(np.maximum(0, (pitch * .54)**2 - across**2))
        z -= 3 * unit(2 - edge)
    else:
        z = -2.5 * unit(1 - (edge - .6) / 2)
    n = noise(98, 9)
    grain = noise(420, 20) + .55 * noise(144, 6)
    if not ply:
        grain = grain.T
        n = n.T
    knot_x = across - rng.uniform(-6, 6, 18)[course]
    knot_y = v - rng.uniform(40, 470, 18)[course]
    knot = np.hypot(knot_x + .08 * knot_y + .42 * n, .44 * knot_y)
    knot *= 1.3 + .52 * np.sin(4.1 * course)
    rings = across + n + 6 * np.tanh(across / 6) * bell(knot, 11)
    fiber = np.sin(1.35 * rings + .18 * grain) + .5 * np.sin(2.2 * rings)
    checks = unit((grain - 1.55) * 2) * unit(1.4 - abs(n))
    z += .105 * grain + .09 * fiber - .95 * checks - .6 * bell(knot, 4)
    p = Panel(z, (246, 236, 220) if logs else (241, 235, 225), .84 + n * .03)
    p.rgb += (grain * 7 + fiber * 4 + rng.uniform(-9, 8, 18)[course])[..., None]
    p.coat(.48 * checks + .72 * bell(knot, 4) + .3 * bell(knot - 6, 1), (94, 58, 32))
    p.coat(unit(2 - edge) * .77, (152, 139, 119) if logs else (90, 67, 52), .93)
    if not logs:
        joint = abs(v - (255 if ply else rng.integers(86, 430, 18)[course]))
        p.z -= 2.7 * unit(1 - (joint - .65) / 1.8)
        p.coat(.8 * unit(1.7 - joint), (72, 53, 45))
        nail = np.hypot(abs(across) - pitch * .28, np.minimum(joint, 245 - abs(v - 256)) - 7)
        if ply:
            nail = np.minimum(nail, np.hypot(across, repeat(v - 42, 96)))
        p.z -= .88 * bell(nail - 1.65, 1) + .23 * bell(nail, 1)
        p.coat(unit(2.25 - nail), (96, 83, 69), .78)
    return p


def sheet(roof):
    u, v = (Y, N - X) if roof else (X, Y)
    pitch = 32 if roof else 16
    rib = repeat(u - pitch / 2, pitch)
    seam = repeat(v, N / 3)
    crest = unit((5 - rib) / 3.6) if roof else .5 + .5 * np.cos(rib * np.pi / 8)
    d = noise(14, 9)
    z = (4.1 if roof else 2.35) * crest + .53 * d
    z += 1.7 * unit((v % (N / 3) - N / 3 + 34) / 32) + .45 * bell(seam, 2)
    p = Panel(z, (232, 232, 228), .47 - .085 * crest + .022 * d,
              (.18 if roof else .12) + .12 * crest)
    p.rgb += (6 * d + 3 * noise())[..., None]
    p.coat(.5 * bell(seam, 1.7), (120, 103, 77), .85, 0)
    # Hexagonal heads on annular washers, fastened along purlins.
    dx, dy = repeat(u - (16 if roof else 24), 32), repeat(v - 24, N / 6)
    dx = np.where(u > N - 12, 12, dx)
    washer = np.hypot(dx, dy)
    head = np.maximum(dx, dx * .5 + dy * .866)
    p.z += .78 * unit(4 - washer) + 1.56 * unit(2.7 - head)
    run = (v - 24) % (N / 6)
    stain = bell(dx, 1.7) * np.exp(-run / 26) * unit(.4 + .44 * noise(24, 12))
    p.coat(stain + unit(noise(135, 152) - 1.55) * bell(seam, 5),
           (123, 84, 43) if not roof else (118, 116, 71), .85, 0)
    p.coat(unit(4 - washer), (134, 128, 118), .42, .30)
    p.coat(unit(2.6 - head), (210, 210, 199), .36, .38 if roof else .32)
    return p


def oxide():
    scale = noise(63, 48) + .48 * noise(180, 160) + .42 * noise()
    oxide = unit(.81 + scale * .43)
    seam = abs(X - 259)
    r = np.hypot(abs(X - 259) - 14, repeat(Y - 24, 46))
    z = .64 * oxide + .27 * scale + 2.6 * unit((X - 253) / 5)
    z += 4 * np.sqrt(unit(1 - (r / 6)**2))
    # Iron and ochre are already in the vertex color. Keep pale scale between pits.
    bare = unit(-scale - .9)
    p = Panel(z, (232, 228, 221), .89 - .41 * bare, .25 * bare)
    p.coat(oxide, (222, 181, 148), .94, 0)
    p.coat(.79 * unit(scale - .45) + .74 * bell(seam, 2) + .76 * bell(r - 6, 2),
           (124, 53, 26), .92, 0)
    p.coat(.78 * bell(r, 4), (182, 167, 148), .48, .25)
    p.rgb += (11 * noise(15, 14) + 9 * noise())[..., None]
    return p


def felt():
    bead = bell(repeat(X, 73), 2.2)
    grit = noise()
    # Callers tint tar with dark charcoal/iron vertex colors; keep the base tintable.
    p = Panel(.23 * grit + 1.6 * bead + 2 * (X % 73) / 73,
              (226, 224, 220), .87 - .22 * bead)
    p.rgb += (14 * grit + 8 * noise(35, 35) - 58 * bead)[..., None]
    return p


def fabric(tarp):
    weave = np.cos(X * 1.37) * np.cos(Y * 1.37)
    if tarp:
        z = .21 * weave + 1.8 * noise(6, 6)
        z += .25 * (bell(repeat(X, 16), .85) + bell(repeat(Y, 16), .85))
        for slope, offset, sag in [(.65, 32, 93), (-.72, 440, 45), (.43, 195, 63),
                                   (-.24, 196, 94), (.8, 91, 54), (-.42, 524, 70)]:
            span = X if slope > 0 else N - X
            width = 5 + .049 * span
            bow = sag * (np.cosh(1) - np.cosh((X - 256) / 256)) / (np.cosh(1) - 1)
            d = Y - offset - X * slope - bow
            z += unit(1.3 - span / 405) * (7 * bell(d, width) - 4 * bell(d - width, width * .6))
        hem = np.minimum(repeat(X, N), repeat(Y, N))
        z += 1.7 * unit((26 - hem) / 2)
        p = Panel(z, (229, 228, 224), .63 - .18 * unit((z + 4) / 11))
        p.coat(.28 * bell(hem - 25, 1.8), (91, 90, 87))
    else:
        hem = repeat(Y, N)
        line = np.minimum(abs(hem - 9 * 1.6), abs(hem - 15 * 1.6))
        stitch = unit(2.4 - line) * unit(4.4 - repeat(X, 11))
        z = .32 * weave + .83 * stitch + 1.2 * unit((30 - hem) / 3)
        p = Panel(z, (234, 227, 213), .9 + .035 * weave)
        p.coat(.7 * stitch, (97, 74, 55))
    p.rgb += (5 * weave + 4 * noise(20, 18))[..., None]
    return p


def trim():
    brush = noise(330, 7)
    chip = unit((noise(54, 52) + .4 * noise() - 1.8) * 3)
    craze = bell(noise(35, 34), .08) * unit(noise(12, 12))
    p = Panel(.06 * brush - .68 * chip - .3 * craze, (235, 233, 227), .51 + .028 * brush, .055)
    p.rgb += (4 * brush)[..., None]
    p.coat(chip + .32 * craze, (146, 108, 73), .78, 0)
    return p


def gravel():
    # Scatter angular stones in three size classes. Keep the highest facet at
    # each site, including its mineral tint, before meshing the exposed surface.
    z = .29 * noise()
    shade = noise() * 6
    for count, radius in [(7300, 4), (1830, 9), (330, 16)]:
        for cx, cy in rng.integers(0, N, (count, 2)):
            s = np.s_[max(0, cy-radius):cy+radius, max(0, cx-radius):cx+radius]
            a = rng.uniform(0, np.pi)
            x, y = X[s] - cx, Y[s] - cy
            u = x * np.cos(a) + y * np.sin(a)
            v = (x * np.sin(a) - y * np.cos(a)) * rng.uniform(1, 1.9)
            r = rng.uniform(.55, 1) * radius
            h = .48 * r - np.maximum.reduce([abs(u), abs(v), .72 * abs(u + v)])**2 * .58 / r
            shade[s] = np.where(h > z[s], rng.uniform(-36, 16), shade[s])
            z[s] = np.maximum(h, z[s])
    p = Panel(z + .1 * noise(), (249, 246, 241), .91 + .025 * noise(106, 113))
    p.rgb += (shade + 5 * noise())[..., None]
    return p


def bake(z, rgb):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.seed = 773
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False
    h, w = z.shape

    def grid(name, dense):
        # Apply physical dimensions directly so the tangent basis stays orthonormal.
        bpy.ops.mesh.primitive_grid_add(x_subdivisions=w if dense else 1,
                                        y_subdivisions=h if dense else 1)
        obj = bpy.context.object
        obj.name = name
        mesh = obj.data
        xyz = np.empty((len(mesh.vertices), 3), 'f')
        mesh.vertices.foreach_get('co', xyz.ravel())
        xyz[:, :2] *= [w / 2, h / 2]
        if dense:
            padded = np.pad(z[::-1], 1, mode='edge')
            xyz[:, 2] = ((padded[:-1, :-1] + padded[1:, :-1] +
                         padded[1:, 1:] + padded[:-1, 1:]) * .25).ravel()
            mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
        else:
            xyz[:, 2] = -32
        mesh.vertices.foreach_set('co', xyz.ravel())
        mesh.update()
        mat = bpy.data.materials.new(name)
        mesh.materials.append(mat)
        return obj, mat.node_tree

    def image(name, scale=1):
        im = bpy.data.images.new(name, w * scale, h * scale, float_buffer=True, is_data=True)
        im.colorspace_settings.name = 'Non-Color'
        return im

    high, tree = grid('Relief', True)
    paint = tree.nodes.new('ShaderNodeTexImage')
    paint.image = image('Paint')
    rgba = np.ones((h, w, 4), 'f')
    c = unit(rgb[::-1] / 255)
    rgba[:, :, :3] = np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055)**2.4)
    paint.image.pixels.foreach_set(rgba.ravel())
    paint.image.update()
    tree.links.new(paint.outputs['Color'], tree.nodes['Principled BSDF'].inputs['Base Color'])

    low, target = grid('Atlas', False)
    node = target.nodes.new('ShaderNodeTexImage')
    target.nodes.active = node
    # Four subpixel projections per texel and 24 contact rays in total.
    node.image = image('Projection', 2)
    samples = np.empty((2*h, 2*w, 4), 'f')
    high.select_set(True)
    bpy.context.view_layer.objects.active = low

    def project(mode, **options):
        print('Projecting', mode, w, h, flush=True)
        status = bpy.ops.object.bake(type=mode, use_selected_to_active=True,
                                     cage_extrusion=80, max_ray_distance=96,
                                     normal_space='TANGENT', margin=0, **options)
        if status != {'FINISHED'}:
            raise RuntimeError(status)
        node.image.pixels.foreach_get(samples.ravel())
        rgba2 = samples[::-1].reshape(h, 2, w, 2, 4)
        return rgba2.mean(axis=(1, 3))[:, :, :3]

    normal = project('NORMAL') * 2 - 1
    normal = .5 + .5 * normal / np.linalg.norm(normal, axis=2, keepdims=True)
    linear = project('DIFFUSE', pass_filter={'COLOR'})
    # A short ray length confines contact shading to the panel's own relief.
    ao = tree.nodes.new('ShaderNodeAmbientOcclusion')
    ao.samples = 6
    ao.inputs['Distance'].default_value = 12
    emission = tree.nodes.new('ShaderNodeEmission')
    tree.links.new(ao.outputs['AO'], emission.inputs['Color'])
    tree.links.new(emission.outputs[0], tree.nodes['Material Output'].inputs['Surface'])
    occlusion = project('EMIT')[:, :, 0]
    return linear, normal, occlusion


SIGNS = [
    'SPRUCE CREEK    •    AIR SERVICE', '100LL    /    AVGAS',
    'TAMARACK SCHOOL', '✚   HEALTH CLINIC', 'GENERAL STORE',
    'COPPER JACK   /   No. 2', 'LOON LAKE LODGE', 'TAMARACK    •    AK',
    'NO SMOKING', 'N6348K',
]


def sign(i, height):
    red = i in (1, 8)
    width = 2 * N
    y, x = np.mgrid[:height, :width].astype('f') + .5
    dx, dy = np.minimum(x, width - x), np.minimum(y, height - y)
    frame = unit(3 - abs(np.minimum(dx - 30, dy - 9)))
    washer = np.hypot(dx - 44, dy - 21)
    bolt = np.sqrt(unit(1 - (washer / 4)**2))
    z = 2 * frame + unit(7 - washer) + 3 * bolt
    p = Panel(z, (149, 45, 27) if red else (239, 228, 197), .57)
    ink = (255, 244, 223) if red else (137, 44, 27) if i in (0, 3) else (30, 56, 55)
    p.coat(frame, (244, 228, 195) if red else (104, 66, 51))
    p.lettering(SIGNS[i], 512, height // 2, 875, 54, ink)
    chips = unit(noise(width, height, (width, height)) - 1.25)
    p.coat(chips * (.26 + frame), (103, 73, 45), .84)
    streak = bell(dx - 44, 3) * (y > 21) * np.exp(-(y - 21) / 20)
    p.coat(.62 * streak + unit(7 - washer), (89, 56, 40), .81)
    p.coat(bolt, (179, 160, 125), .41, .3)
    return p


def enamel(p, band):
    size = p.z.shape[::-1]
    stain = noise(145, 84, size) + .56 * noise(*size, size)
    scuff = unit(stain + 1.9 * band - 1.67)
    rust = unit(2 * (stain + band - 1.8))
    p.coat(scuff, (182, 171, 152), .35, .38)
    p.coat(rust, (98, 46, 26), .86, 0)
    p.z -= .54 * rust
    p.rgb += (3 * noise(*size, size) + 6 * noise(25, 18, size))[..., None]
    return p


# Physical drum hoop/chime centers (metres) from src/places/hardware.ts barrel()
# profile (height 0.892 m), projected through panelUV's 0.009..0.991 vertical inset.
DRUM_HEIGHT_M = .892
DRUM_HOOP_M = (.0105, .282, .586, .880)


def drum(blue):
    y, x = np.mgrid[:N, :2*N].astype('f') + .5
    hoops = [N * (.991 - (h / DRUM_HEIGHT_M) * .982) for h in DRUM_HOOP_M]
    band = np.minimum.reduce([abs(y - hy) for hy in hoops])
    hoop = unit((11.5 - band) / 8)
    weld = bell(x - 74, 2)
    dents = noise(18, 9, (2*N, N))
    z = 5.2 * hoop + 1.7 * weld + 1.4 * dents
    p = Panel(z, (69, 99, 107) if blue else (160, 54, 35), np.clip(.36 + .03 * dents, .3, .44))
    p.coat(abs(y - 256) < 48, (231, 215, 175))
    for cx in [256, 768]:
        p.lettering('AVGAS', cx, 256, 236, 43, (41, 43, 39))
        p.lettering('100 LL', cx, 100, 166, 27, (237, 225, 200), True)
        p.lettering('FLAMMABLE    •    55 US GAL', cx, 410, 413, 16, (237, 225, 200), True)
        placard = abs(x - cx - 166) + abs(y - 256)
        p.coat(unit(43 - placard), (142, 39, 27))
        p.lettering('1203', cx + 166, 256, 49, 15, (255, 242, 204), True)
    below = np.maximum.reduce([np.where(y >= hy, np.exp(-(y - hy) / 50), 0.0) for hy in hoops])
    runs = unit(noise(364, 6, (2*N, N)) - 1.42) * below
    p.coat(.65 * runs + .32 * weld, (91, 45, 26), .85)
    return enamel(p, hoop + .52 * weld)


def lid():
    r = np.hypot(X - 256, Y - 256)
    rim = bell(r - 247, 5)
    rib = bell(r - 222, 6)
    p = Panel(7 * rim + 3 * rib + 1.6 * bell(r - 102, 4), (214, 205, 192), .42)
    p.lettering('AK  •  09 96', 256, 137, 165, 18, (76, 49, 39), True)
    p.lettering('UN  1A1   /   208 L', 256, 378, 199, 15, (76, 49, 39), True)
    p.coat(.92 * bell(r - 237, 7) + unit((r - 247) / 8), (98, 54, 29), .86)
    return enamel(p, rim + .45 * rib)


def end_grain():
    x, y = X - 269, Y - 233
    a, r = np.arctan2(y, x), np.hypot(x, y)
    radius = r + 8 * np.sin(2*a) + 4 * np.sin(5*a + .02*r) + .53 * noise(83, 82)
    growth = bell(repeat(radius, 8), 1.32)
    cracks = np.zeros_like(X)
    for angle, start in [(1.3, 60), (2.7, 130), (-2.2, 48), (-.46, 90)]:
        width = unit((r - start) / 126)
        d = r * (a - angle) + 2 * np.sin(.114 * r) + .63 * noise(68, 58)
        cracks += unit(4 * width - abs(d)) * unit(width * 6)
    p = Panel(.38 * growth - 5 * cracks + .09 * np.sin(.9 * Y + .3 * X), (221, 186, 137), .88)
    p.coat(.56 * growth + .13 * np.cos(.18 * radius) + cracks, (81, 45, 24))
    return p


def packing():
    p = timber('boards')
    p.rgb *= [.89, .81, .66]
    border = np.minimum(repeat(X, N) - 18, np.minimum(Y - 17, 468 - Y))
    paper = unit(border)
    p.z = p.z * (1 - .96 * paper) + 1.2 * paper
    p.coat(paper, (216, 198, 156))
    p.coat((repeat(X, N) > 27) & (Y > 25) & (Y < 123), (50, 55, 54))
    p.lettering('SCA  •  AK', 256, 74, 416, 52, (238, 226, 194), True)
    for text, cy, h in [('PARTS', 190, 47), ('KEEP DRY', 273, 35)]:
        p.lettering(text, 256, cy, 390, h, (53, 46, 35), True)
    bars = np.zeros(N, bool)
    for x in range(45, 464, 9):
        bars[x:x+rng.integers(1, 7)] = True
    p.coat(bars & (Y > 336) & (Y < 440), (66, 53, 36))
    nail = np.hypot(repeat(X, N) - 34, abs(Y - 242) - 212)
    p.z -= 1.35 * bell(nail, 4)
    p.coat(unit(4 - nail), (88, 70, 57))
    p.rgb += (4 * noise() + 4 * noise(24, 24))[..., None]
    return p


def join(panels, axis):
    return Panel(*(np.concatenate([getattr(p, key) for p in panels], axis)
                   for key in ('z', 'rgb', 'rough', 'metal')))


def rows():
    yield [Panel(.037 * noise(200, 39), (235, 234, 230), .76),
           timber('ply'), sheet(False), sheet(True), drum(False)]
    yield [timber('logs'), oxide(), felt(), Panel(X * 0, (255, 255, 255), .12), drum(True)]
    yield [timber('boards'), fabric(True), trim(), gravel(), lid(), end_grain()]
    heights = np.diff(np.round(np.linspace(0, N, 6)).astype(int))
    yield [join([sign(2*i + col, h) for i, h in enumerate(heights)], 0) for col in (0, 1)] + [
        packing(), fabric(False)]


def pad(a, x, y, w, h, inset):
    dx, dy = round(w * inset), round(h * inset)
    cell = a[y:y+h, x:x+w]
    cell[:] = np.pad(cell[dy:-dy, dx:-dx], ((dy, dy), (dx, dx), (0, 0)), mode='edge')


def main():
    start = perf_counter()
    maps = []
    for i, panels in enumerate(rows()):
        row = join(panels, 1)
        linear, normal, ao = bake(row.z, row.rgb)
        # Filter the contact samples before applying AO in linear space.
        smooth = np.pad(ao, 1, mode='edge')
        ao = .5 * ao + sum(smooth[j:j+N, k:k+6*N] for j in range(3) for k in range(3)) / 18
        linear *= np.maximum(.08, ao[..., None])
        albedo = np.where(linear < .0031308, 12.92 * linear, 1.055 * linear**(1/2.4) - .055)
        orm = np.stack([ao, row.rough, row.metal], axis=-1)
        atlas = np.concatenate((albedo, normal, orm), axis=-1)
        x = 0
        for p in panels:
            w = p.z.shape[1]
            if i == 3 and x < 4*N:
                for j in range(5):
                    y = round(j*N/5)
                    pad(atlas, x, y, w, round((j+1)*N/5) - y, .02)
            else:
                pad(atlas, x, 0, w, N, .02 if x < 4*N else .009)
            x += w
        maps.append(bytes_rgb(255 * atlas))
        print('Row', i, 'finished after', round(perf_counter() - start, 1), 'seconds', flush=True)

    OUT.mkdir(exist_ok=True, parents=True)
    albedo, normal, orm = np.split(np.concatenate(maps), 3, axis=2)
    for name, pixels, quality in [('albedo', albedo, 85), ('normal', normal, 94), ('orm', orm, 95)]:
        image = Image.fromarray(pixels)
        path = OUT / (name + '.webp')
        if name == 'orm':
            image = image.resize((3*N, 2*N), Image.Resampling.BOX)
            # Six bits per channel, stored losslessly. Lossy WebP's chroma
            # subsampling mixes AO and roughness into the blue metal mask.
            codes = np.rint(np.asarray(image, dtype='f') * (63 / 255))
            image = Image.fromarray(bytes_rgb(codes * (255 / 63)))
        image.save(path, quality=quality, method=6, lossless=name == 'orm')
        print(path, path.stat().st_size)
    print('Baked in', round(perf_counter() - start, 1), 'seconds')


if __name__ == '__main__':
    main()
