"""The whole map, grown on to 10 m in one piece.

The same work as close.py, but on all 208 by 304 km at once, so no river or
ridge ever meets a seam. Home was grown first and stays as it is: the land
around settles against it. What is too big to hold is worked a band of rows
at a time.
"""
import argparse, json, pickle
from types import SimpleNamespace
from pathlib import Path
import numpy as np
from numba import njit
from scipy import ndimage as nd
import field, geology, ground, ice, rivers, ways
from bake import CHILL, UPSTREAM, inlet, load, say, wash
from bands import banded, look, shared
from climate import LAPSE, snow_budget, weather
from close import air
from world import HEIGHT, WIDTH, World, axes, blur, drape, noise, ramp, resample, shape_of, spread, zoom

SKY = 100.  # grid of whatever varies slowly


def prepare(world, zero):
    """Two things the whole map is too coarse to get right, put right before
    anything is grown on it. Home keeps its place and shape.

    Water on a grid runs in eight directions, so long valleys come out ruled.
    Everything is drawn over by a few hundred metres, first one way and then
    another, which bends ridge, river, ice and lake alike. And time and again
    a higher sea has planed the northern lowland flat."""
    zoom()
    cell, seed, h = world.cell, world.seed, world.h
    rows, cols = world.shape
    r, c = np.indices(h.shape, dtype='f')
    away = np.maximum(np.abs(r*cell-zero[1]), np.abs(c*cell-zero[0]))
    free = ramp(27_500, 40_000, away)
    push = [free*(340*noise(cell, 4.6, seed+90+k, 1)+110*noise(cell, 1.7, seed+92+k, 1))/cell for k in (0, 1)]
    at = r+push[0], c+push[1]
    drawn = lambda a, order=1: nd.map_coordinates(np.asarray(a, 'f'), at, order=order, mode='nearest')
    world.h = h = np.where(free > 0, drawn(h, 3), h).astype('f')
    for name, a in world.maps.items():
        if getattr(a, 'shape', None) == h.shape:
            world.maps[name] = drawn(a, 0 if a.dtype.kind in 'iu' else 1).astype(a.dtype)
        elif getattr(a, 'shape', (0,))[1:] == h.shape:
            world.maps[name] = np.stack([drawn(x) for x in a])
    _, north = axes(cell)
    sea = rivers.ocean(h, 0.)
    inland = nd.distance_transform_edt(~sea)*cell
    lake = nd.gaussian_filter((world.maps['lake'] > 0).astype('f'), 3)
    plain = ramp(25_000, 13_000, inland+2600*noise(cell, 9, seed+95, 2))*ramp(246, 256, north)*ramp(270, 140, h)*np.clip(1-2.5*lake, 0, 1)*~sea
    level = 1.3+.0011*inland
    move = ((level+.09*(h-level)-h)*plain).astype('f')
    world.h = h+move
    world.maps['raised'] = world.maps['raised']+move
    say(f'coastal plain on {(plain > .5).mean():.3f} of the map, cut and filled {np.abs(move).max():.0f} m at most')
    return world


def finer(h, old, cell, seed):
    """`bake.refine` for the ground alone."""
    ratio, shape = old/cell, shape_of(cell)
    def work(a, b):
        look(a, b, cell)
        lo, hi = max(0, int(a/ratio)-12), min(h.shape[0], int(b/ratio)+13)
        part = spread(h[lo:hi], (np.arange(a, b)+.5)/ratio-.5-lo, (np.arange(shape[1])+.5)/ratio-.5)
        steep = np.hypot(*np.gradient(nd.gaussian_filter(part, 2), cell))
        return part+noise(cell, cell*6/1000, seed+60, 2)*steep*cell*.16*(part > 0)
    out = banded(work, shape, 12, rows=int(6000/cell))
    zoom()
    return out


def rock(crust, h, cell, seed, slow, harsh):
    """How fast each cell wears and the steepest slope it holds."""
    def work(a, b):
        look(a, b, cell)
        part = World(cell, h[a:b], seed, {k: drape(slow[k], cell, 1) for k in ('raised', 'lava')})
        soft, stand, _ = geology.rock(part, crust)
        # Steep ground sheds rock far faster than streams cut a floor.
        tilt = np.hypot(*np.gradient(nd.gaussian_filter(h[a:b], 40/cell), cell))
        return soft*(1+(harsh-1)*ramp(.12, .5, tilt)), stand
    out = banded(work, h.shape, int(160/cell)+3, ('f4', 'f4'), rows=int(6000/cell))
    zoom()
    return out


def runoff(sheet, world, h, cell):
    def work(a, b):
        look(a, b, cell)
        return ground.yield_of(*air(sheet, world.h, h[a:b], cell, 0.))[0]
    out = banded(work, h.shape, 0, rows=int(6000/cell))
    zoom()
    return out


@njit(cache=True)
def _wear(before, lift, h, n):
    """Mean loss of rock on land, in blocks of n cells."""
    out = np.zeros((h.shape[0]//n, h.shape[1]//n), np.float32)
    for r in range(h.shape[0]):
        for c in range(h.shape[1]):
            if h[r, c] > 0:
                out[r//n, c//n] += max(0., before[r, c]+lift[r, c]-h[r, c])/(n*n)
    return out


def rain(world, crust, warm, slow, h, cell, steps, years, seed, steady=0., harsh=1., settle=.7, spill=.012, keep=None):
    """Rivers at work, as `rain` in close.py has it."""
    n = round(SKY/cell)
    lift = shared(h.shape, 'f4')
    for k in range(steps):
        if k % 4 == 0:
            off = runoff(warm, world, h, cell)
            wear, stand = rock(crust, h, cell, world.seed, slow, harsh)
        before = h
        h = wash(World(cell, h, world.seed), years, lift, off, wear, stand, 0., seed+k, reach=2_500., creep=.006,
                 settle=settle, spill=spill, fine='f8' if h.size < 2e8 else 'f4')
        slow['raised'] = slow['raised']+lift[n//2::n, n//2::n]
        if steady:
            gain = steady*blur(_wear(before, lift, h, n), 1500/SKY)
            def rise(a, b):
                look(a, b, cell)
                return drape(gain, cell, 1)*(h[a:b] > 0)
            lift = banded(rise, h.shape, rows=int(6000/cell))
            zoom()
        del before
        if keep:
            keep(h, cell)
        say(f'{cell:.0f} m, step {k+1} of {steps}, top {h.max():.0f} m')
    return h


def holder(home, zero, reach=22_300.):
    """Lay the finished ground of home back in, easing out over its margin."""
    west, south, wide = home.frame
    def keep(h, cell):
        n = round(wide/cell)
        r0, c0 = round((HEIGHT-south-wide)/cell), round(west/cell)
        mid = (np.arange(n)+.5)*cell
        x, z = np.abs(mid+west-zero[0]), np.abs(mid+HEIGHT-south-wide-zero[1])
        rim = np.minimum(mid, wide-mid)
        ease = lambda far: np.clip((rim-60)/np.maximum(1, rim-60+np.maximum(0, far-reach)), 0, 1)
        w = np.minimum(ease(z)[:, None], ease(x)[None]).astype('f')
        box = np.s_[r0:r0+n, c0:c0+n]
        h[box] += w*w*(3-2*w)*(resample(home.h, (n, n), 1)-h[box])
    return keep


def last_ice(world, crust, h, whole, slow, seed):
    """The last ice again on a finer bed, as close.py has it."""
    cell, run, span = 100., 900., 20_000.
    cold = weather(world.h, world.cell, -120., CHILL)
    bed0 = resample(h, shape_of(cell), 1)
    deep = np.maximum(0, drape(world.maps['deep ice'], cell, 1))
    mean, swing, wet = air(cold, world.h, bed0, cell, -120.)
    soft, _, _ = geology.rock(World(cell, bed0, seed, slow), crust)
    scour = 2.6e-5*np.sqrt(soft)*span/(run*.75)
    bed, thick, slide, dug = ice.flow(bed0, deep, mean, swing, wet, cell, run, cell/260, -120., scour=scour, sweeps=8)
    snow, melt = snow_budget(mean-LAPSE*thick, swing, wet)
    order, receiver, *_ = rivers.drain((bed+thick).astype('f'), -120., 0., 4)
    till, _ = ice.carry(order, receiver, np.maximum(dug, 0).astype('f8'), thick.astype('f8'), melt.astype('f8'), snow.astype('f8'), cell)
    till = np.minimum(blur(till, 200/cell), 25).astype('f')
    under = resample(ramp(60, 260, thick)*ramp(8, 60, slide), h.shape, 1)
    worn = h+(nd.gaussian_filter(h, 75/whole)-h)*under*.75
    worn += under*(h > 0)*10*noise(whole, .75, seed+62, 4)
    worn += resample(bed-bed0+till, h.shape, 1)
    slow['till'] = slow['till']+till
    say(f'ice: {thick.max():.0f} m thick, dug up to {dug.max():.0f} m, top {worn.max():.0f} m')
    return worn.astype('f')


def grow(world, crust, home, zero, out, fine=10.):
    zoom()
    warm, seed = weather(world.h, world.cell), world.seed
    kept = out/'before-ice.npz'
    if kept.exists():
        d = np.load(kept)
        h, slow = d['h'], {k: d[k] for k in ('raised', 'lava', 'till')}
    else:
        h = drape(world.h, SKY)
        slow = {k: drape(world.maps[k], SKY, 1) for k in ('raised', 'lava', 'till')}
        steep = np.hypot(*np.gradient(nd.gaussian_filter(h, 2), SKY))
        h += (noise(SKY, .9, seed+61, 3)*steep*30*(h > 0)).astype('f')
        h = rain(world, crust, warm, slow, h, 100., 10, 30_000., 100, .95, 1., .15, 0.)
        h = finer(h, 100., 50., seed)
        h = rain(world, crust, warm, slow, h, 50., 12, 20_000., 200, .95, 1.5, .15, 0.)
        h = finer(h, 50., 25., seed)
        h = rain(world, crust, warm, slow, h, 25., 10, 10_000., 250, .95, 2., .15, 0.)
        np.savez(kept, h=h, **slow)
    keep = holder(load(home)[0], zero)
    kept = out/'after-ice.npz'
    if kept.exists():
        d = np.load(kept)
        h, slow = d['h'], {k: d[k] for k in ('raised', 'lava', 'till')}
    else:
        h = last_ice(world, crust, h, 25., slow, seed)
        keep(h, 25.)
        h = rain(world, crust, warm, slow, h, 25., 10, 1500., 400, .5, harsh=4., keep=keep)
        np.savez(kept, h=h, **slow)
    h = finer(h, 25., fine, seed)
    keep(h, fine)
    h = rain(world, crust, warm, slow, h, fine, 8, 900., 500, harsh=6., keep=keep)
    np.save(out/'ground.npy', h)
    np.savez(out/'slow.npz', **slow)
    say('ground done')


def crop(a, box):
    """The same cut from an array at 10 or 20 m, `box` being in 10 m cells."""
    (r0, r1), (c0, c1) = box
    n = 1 if a.shape[-1] > round(WIDTH/15) else 2
    return a[..., r0//n:r1//n, c0//n:c1//n]


def about(home, s, w):
    """The part around home, for what is laid out by hand of man. Heights and
    water are the same memory, so a road cut here is cut for all."""
    west, south, wide = home.frame
    rows, cols = s['head'].shape
    r0, c0, n = round((HEIGHT-south-wide)/10), round(west/10), round(wide/10)
    box = (r0, r0+n), (c0, c0+n)
    part = {k: crop(s[k], box) for k in ('head', 'code', 'total', 'pads', 'sea', 'ice', 'thread')}
    r, c = np.divmod(crop(s['receiver'], box), cols)
    part['receiver'] = np.clip(r-r0, 0, n-1)*n+np.clip(c-c0, 0, n-1)
    shift = lambda p: (p[0]-west, p[1]-r0*10.)
    part['zero'] = shift(s['zero'])
    part['strips'] = [dict(t, x=shift((t['x'], t['z']))[0], z=shift((t['x'], t['z']))[1]) for t in s['strips']]
    look_ = SimpleNamespace(cell=10., seed=home.seed, frame=home.frame)
    if w is None:
        return look_, part
    return look_, part, SimpleNamespace(maps=dict(cover=crop(w.maps['cover'], box)))


def shoreline(h, cell, seed):
    """Waves and thaw keep the low northern coast on the move, so it runs in
    smooth bays and spits, not along the cells of the map it was planed on."""
    def work(a, b):
        look(a, b, cell)
        _, north = axes(cell)
        part = h[a:b]
        level = nd.gaussian_filter(np.clip(part, -4, 4), 130/cell, truncate=3)
        level += .8*noise(cell, .8, seed+96, 5)*ramp(3.5, 1.5, np.abs(level))
        low = ramp(16, 8, nd.gaussian_filter(np.clip(part, 0, 40), 130/cell, truncate=3))
        share = ramp(240, 250, north)*ramp(3.7, 2.4, np.abs(level))*low
        return part+(level-part)*share
    out = banded(work, h.shape, int(400/cell))
    zoom()
    return out


def thaw(world, sky, h, cell, seed):
    """Sink the lakes that melting ground ice makes on cold flats.

    The whole map grew the wide ones. Here they get their shores, and smaller
    ponds start between them. Each lies level, cut below its lowest bank, so
    the high side ends in a low bluff. Returns where they lie."""
    n = round(40/cell)
    pitch = cell*n
    low = block(h, None, n)
    mean = air(sky, world.h, low, pitch, 0.)[0]
    slope = nd.gaussian_filter(np.hypot(*np.gradient(nd.gaussian_filter(low, 1.5), pitch)), 2)
    icy = ramp(-3.4, -7, mean)*ramp(.007, .002, slope)*ramp(130, 60, low)
    icy = icy+.32*ramp(-1, -4, mean)*ramp(.006, .002, slope)
    icy = np.clip(icy*(.75+.35*noise(pitch, 9, seed+70, 2)), 0, 1)*(low > .8)
    # Wide lakes need centuries of open ground, so they are grown on a coarser grid.
    m = 5
    whole = ground.thaw_lakes(block(low, None, m).astype('f8'), block(icy, None, m).astype('f8'), pitch*m, 40, 9) > 0
    wide = drape(whole.astype('f'), pitch, 1)+.2*noise(pitch, .9, seed+81, 4) > .5
    small = ground.thaw_lakes(low.astype('f8'), (icy*.8).astype('f8'), pitch, 26, 11) > 0
    wet = (wide & (icy > .04)) | (small & ~nd.binary_dilation(wide, iterations=3))
    tag, count = nd.label(wet)
    if not count:
        return np.zeros(h.shape, bool)
    size = np.bincount(tag.ravel(), minlength=count+1)
    lowest = np.full(count+1, np.inf)
    np.minimum.at(lowest, tag.ravel(), low.ravel())
    deep = 1.7+np.minimum(2.2, (size*pitch*pitch)**.5/900)
    near = nd.maximum_filter(tag, 3)
    soft = nd.gaussian_filter(wet.astype('f'), .7)
    def sink(a, b):
        look(a, b, cell)
        r, c = (np.arange(a, b)+.5)/n-.5, (np.arange(h.shape[1])+.5)/n-.5
        edge = spread(soft, r, c, 1)+.09*noise(cell, .12, seed+82, 3)
        at = near[np.clip(np.arange(a, b)//n, 0, near.shape[0]-1)][:, np.clip(np.arange(h.shape[1])//n, 0, near.shape[1]-1)]
        bank = lowest[at]-deep[at]*ramp(.44, .8, edge)
        here = (at > 0) & (edge > .44)
        return np.where(here, np.minimum(h[a:b], bank), h[a:b]), here
    ground_, lakes = banded(sink, h.shape, dtypes=('f4', '?'))
    h[:] = ground_
    zoom()
    say(f'{count} thaw lakes on {lakes.mean():.4f} of the map')
    return nd.binary_dilation(lakes, iterations=2)


def park(folder, s):
    """Leave the big maps on disk and hold only what is being read."""
    folder.mkdir(exist_ok=True)
    for k in [k for k, a in s.items() if isinstance(a, np.ndarray)]:
        np.save(folder/f'{k}.npy', s.pop(k))


def fetch(folder, s):
    for path in folder.glob('*.npy'):
        s[path.stem] = np.load(path, mmap_mode='r+')
    return s


def water(world, home, sheet, slow, sky, out):
    """Ice, rivers, lakes and roads on the finished ground."""
    cell, seed = 10., world.seed
    zero = -sheet['map']['west'], -sheet['map']['north']
    h, plain, sea = field.lowlands(shoreline(np.load(out/'ground.npy'), cell, seed), cell, seed)
    say('lowlands done')
    def top(a, b):
        look(a, b, cell)
        return field.surface(world, sky, h[a:b], cell)
    h, thick, off = banded(top, h.shape, 64, ('f4', 'f2', 'f4'))
    zoom()
    off *= cell*cell
    say(f'glaciers {(thick > 8).mean():.3f} of the map, {thick.max():.0f} m thick')
    kept = thaw(world, sky, h, cell, seed)
    strips = [dict(t, x=float(t['x']+zero[0]), z=float(t['z']+zero[1])) for t in sheet['strips'] if t['type'] != 'port']
    for t in strips:
        field.grade(h, cell, t)
    off[inlet(h, cell)] += UPSTREAM
    under = block(h, sea, round(world.cell/cell)//2)
    s = dict(h=h, ice=thick, water=off, gates=np.zeros(h.shape, bool), plain=plain, shore=sea, strips=strips, zero=zero, sheet=sky, kept=kept)
    del h, thick, off, plain, sea, kept
    field.flood(SimpleNamespace(cell=cell, seed=seed), s)
    for k in ('water', 'gates', 'plain', 'shore', 'kept', 'sheet'):
        del s[k]
    near, part = about(home, s, None)
    ways.lay(near, part)
    s['under'] = under
    made = {k: part[k] for k in ('ways', 'bridges', 'way')}
    del part
    park(out/'water', s)
    with open(out/'water'/'made.pkl', 'wb') as f:
        pickle.dump((s, made), f)


def reachable(zero):
    """Every square the game may hold: five by five of them about anyone on the map."""
    rows, cols = ([round((edge-at)/8800) for edge in (0, size)] for at, size in ((zero[1], HEIGHT), (zero[0], WIDTH)))
    return [(j, k) for j in range(rows[0], rows[1]+5) for k in range(cols[0], cols[1]+5)]


def live(world, crust, home, sheet, out, public, to):
    """Everything on the finished ground, packed for the game."""
    zoom()
    cell, seed = 10., world.seed
    with np.load(out/'slow.npz') as d:
        slow = {k: d[k] for k in d.files}
    sky = weather(world.h, world.cell)
    if not (out/'water'/'made.pkl').exists():
        water(world, home, sheet, slow, sky, out)
    with open(out/'water'/'made.pkl', 'rb') as f:
        s, made = pickle.load(f)
    fetch(out/'water', s)
    s['sheet'] = sky
    low = field.half(s['head'])*np.float32(.1)
    def stone(a, b):
        look(a, b, 20.)
        return geology.rock(World(20., low[a:b], seed, {k: drape(slow[k], 20., 1) for k in ('raised', 'lava')}), crust)[2]
    kind = banded(stone, low.shape, 0, ('u1',))
    zoom()
    door = inlet(low, 20.)
    del low
    public.mkdir(parents=True, exist_ok=True)
    n, m = round(world.cell/cell), round(world.cell/20)
    # The game's loose rock is broken from what lies below it. As bedrock.py writes it.
    under_foot = kind[m//2::m, m//2::m]
    starts = np.flatnonzero(np.diff(under_foot.ravel().astype(int), prepend=9))
    lengths = np.diff(np.r_[starts, under_foot.size])
    runs = np.stack([under_foot.ravel()[starts], lengths], 1).ravel().tolist()
    (to.parent/'bedrock.json').write_text(json.dumps(dict(map=sheet['map'], col=0, row=0, cols=under_foot.shape[1], rows=under_foot.shape[0], runs=runs), separators=(',', ':'))+'\n')
    whole = SimpleNamespace(cell=cell, seed=seed, frame=(0., 0., HEIGHT), maps=dict(till=drape(slow['till'], 20., 1)))
    if not (out/'plants'/'cover.npy').exists():
        grown = field.plants(world, crust, whole, s, kind, door=door, inflow=UPSTREAM).maps
        for k in ('receiver', 'order', 'kind', 'rain', 'sea', 'lake'):
            grown.pop(k, None)
        park(out/'plants', grown)
        del grown
    w = SimpleNamespace(maps=fetch(out/'plants', {}))
    near, part, about_w = about(home, s, w)
    part.update(made)
    part['falls'] = field.waterfalls(near, part)
    wanted = field.tiles(whole, s, w, public, reachable(s['zero']))
    tall = s['under']+block(s['head'], ~s['sea'], n//2)*.1
    field.horizon(tall, public)
    still = np.where(s['code'] <= 220, s['code'], 0)
    depth, wet = block(still, None, n)*.1, block(still > 0, None, n)
    lakes = np.where(wet > .5, depth/np.maximum(wet, .1), 0)
    trees = block(np.clip(w.maps['cover'][:4].sum(0), 0, 1), None, m)
    broad = block(tall, None, 2), lakes, trees, block(s['ice'], None, n)
    field.write(world, near, part, about_w, public, to, wanted, broad)


def block(a, mask, n):
    """Means over squares of n cells, with nothing where `mask` is false."""
    rows, cols = a.shape[0]//n, a.shape[1]//n
    out = np.empty((rows, cols), 'f')
    for r in range(rows):
        part = a[r*n:r*n+n, :cols*n].astype('f')
        if mask is not None:
            part *= mask[r*n:r*n+n, :cols*n]
        out[r] = part.reshape(n, cols, n).mean((0, 2))
    return out


if __name__ == '__main__':
    ask = argparse.ArgumentParser()
    ask.add_argument('world'); ask.add_argument('near'); ask.add_argument('sheet'); ask.add_argument('out')
    ask.add_argument('--public', default='public/worldsim'); ask.add_argument('--to', default='src/survey.json')
    args = ask.parse_args()
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    world, crust = load(args.world)
    sheet = json.loads(Path(args.sheet).read_text())
    prepare(world, (-sheet['map']['west'], -sheet['map']['north']))
    if not (out/'ground.npy').exists():
        grow(world, crust, args.near, (-sheet['map']['west'], -sheet['map']['north']), out)
    live(world, crust, load(args.near)[0], sheet, out, Path(args.public), Path(args.to))
