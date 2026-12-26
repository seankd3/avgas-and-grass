"""The whole map, grown on to 10 m in one piece.

The same work as close.py, but on all 208 by 304 km at once, so no river or
ridge ever meets a seam. Home was grown first and stays as it is: the land
around settles against it. What is too big to hold is worked a band of rows
at a time.
"""
import argparse, json
from pathlib import Path
import numpy as np
from numba import njit
from scipy import ndimage as nd
import geology, ground, ice, rivers
from bake import CHILL, load, say, wash
from bands import banded, look, shared
from climate import LAPSE, snow_budget, weather
from close import air
from world import HEIGHT, World, blur, drape, noise, ramp, resample, shape_of, spread, zoom

SKY = 100.  # grid of whatever varies slowly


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
    keep = holder(home, zero) if home else None
    kept = out/'after-ice.npz'
    if kept.exists():
        d = np.load(kept)
        h, slow = d['h'], {k: d[k] for k in ('raised', 'lava', 'till')}
    else:
        h = last_ice(world, crust, h, 25., slow, seed)
        if keep:
            keep(h, 25.)
        h = rain(world, crust, warm, slow, h, 25., 10, 1500., 400, .5, harsh=4., keep=keep)
        np.savez(kept, h=h, **slow)
    h = finer(h, 25., fine, seed)
    if keep:
        keep(h, fine)
    h = rain(world, crust, warm, slow, h, fine, 8, 900., 500, harsh=6., keep=keep)
    np.save(out/'ground.npy', h)
    np.savez(out/'slow.npz', **slow)
    say('ground done')


if __name__ == '__main__':
    ask = argparse.ArgumentParser()
    ask.add_argument('world'); ask.add_argument('near'); ask.add_argument('sheet'); ask.add_argument('out')
    ask.add_argument('--fine', type=float, default=10.)
    args = ask.parse_args()
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    (world, crust), (home, _) = load(args.world), load(args.near)
    map_ = json.loads(Path(args.sheet).read_text())['map']
    grow(world, crust, home, (-map_['west'], -map_['north']), out, args.fine)
