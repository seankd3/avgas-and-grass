"""One part of the world, grown on to 10 m.

The whole map sets the stage: how high the land stands, which rivers arrive
from outside and how cold the ice ages were. Inside the frame the last ice
runs again on a finer bed, cutting cirques and troughs the whole map could
not hold. Then thirteen thousand years of rain, frost and falling rock work
the ground at 50, 25 and 10 m.
"""
import argparse, time
from pathlib import Path
import numpy as np
from scipy import ndimage as nd
import geology, ground, ice, rivers
from bake import CHILL, load, refine, say, save, wash
from climate import LAPSE, snow_budget, weather
from world import HEIGHT, World, blur, drape, noise, ramp, resample, shape_of, zoom

PAD = 5_000.  # ground beyond the frame that takes the edge effects


class Edge:
    """How water crosses the border of the frame, read off the whole map."""
    def __init__(self, world, west, south, size):
        cell = world.cell
        mean, swing, rain = weather(world.h, cell)
        order, receiver, _, _, wet = rivers.drain(world.h, 0., .35, 5)
        off, _ = ground.yield_of(mean, swing, rain)
        flow = rivers.gather(order, receiver, (off*cell*cell).astype('f8'))
        rows, cols = world.shape
        r, c = np.indices(world.shape)
        x, y = (c+.5)*cell-west, HEIGHT-(r+.5)*cell-south
        inside = (x > 0) & (x < size) & (y > 0) & (y < size)
        to = inside.ravel()[receiver].reshape(world.shape)
        self.size = size
        land = ~wet
        away, come = land & inside & ~to, land & ~inside & to & (flow > 3e6)
        self.out = np.stack([x[away], y[away]], 1)
        self.into = [(x.flat[receiver[i]], y.flat[receiver[i]], flow.flat[i]) for i in np.flatnonzero(come)]
        self.coarse = cell

    def at(self, h, cell):
        """Gates and doors on the grid of `h`."""
        n = h.shape[0]
        gates = np.zeros(h.shape, bool)
        half = self.coarse/2
        for x, y in self.out:
            a, b = int(max(0, (x-half)/cell)), int((x+half)/cell)+1
            c, d = int(max(0, (self.size-y-half)/cell)), int((self.size-y+half)/cell)+1
            if a == 0: gates[c:d, 0] = True
            if b >= n: gates[c:d, -1] = True
            if c == 0: gates[0, a:b] = True
            if d >= n: gates[-1, a:b] = True
        doors = []
        for x, y, q in self.into:
            # The lowest ground on the edge close to where the river comes in.
            c, r = int(np.clip(x/cell, 0, n-1)), int(np.clip((self.size-y)/cell, 0, n-1))
            side = np.argmin([r, n-1-r, c, n-1-c])
            k = np.arange(max(0, (c if side < 2 else r)-int(400/cell)), min(n, (c if side < 2 else r)+int(400/cell)+1))
            rr, cc = (np.full_like(k, 0 if side == 0 else n-1), k) if side < 2 else (k, np.full_like(k, 0 if side == 2 else n-1))
            i = np.argmin(h[rr, cc])
            gates[rr[i], cc[i]] = False
            doors.append((int(rr[i]), int(cc[i]), q))
        return gates, doors


def air(sheet, coarse, h, cell, sea):
    """The whole map's weather at the heights of this ground."""
    mean, swing, rain = sheet
    level = mean+LAPSE*(np.maximum(coarse, sea)-sea)
    return drape(level, cell, 1)-LAPSE*(np.maximum(h, sea)-sea), drape(swing, cell, 1), drape(rain, cell, 1)


def grow_closer(world, crust, east, north, size=44_000., fine=10.):
    """Centre in km from the south-west corner. Returns the padded patch."""
    cold = weather(world.h, world.cell, -120., CHILL)
    warm = weather(world.h, world.cell)
    west, south, wide = east*1000-size/2-PAD, north*1000-size/2-PAD, size+2*PAD
    edge = Edge(world, west, south, wide)
    zoom(west, south, wide, wide)
    near = World(100., drape(world.h, 100.), world.seed)
    near.maps = {k: drape(world.maps[k], 100., 1) for k in ('raised', 'lava', 'till')}
    thick = np.maximum(0, drape(world.maps['deep ice'], 100., 1))
    steep = np.hypot(*np.gradient(nd.gaussian_filter(near.h, 2), 100.))
    near.h += (noise(100., .9, world.seed+61, 3)*steep*30*(near.h > 0)).astype('f')

    def rain(cell, steps, years, seed, steady=0., harsh=1., settle=.7, spill=.012):
        """Rivers at work. `steady` is how much of the wear the rising rock
        makes good, so that ravines deepen while the ranges keep their height."""
        if cell < near.cell:
            refine(near, cell)
        lift = np.zeros_like(near.h)
        for k in range(steps):
            if k % 4 == 0:
                off = ground.yield_of(*air(warm, world.h, near.h, cell, 0.))[0]
                soft, stand, _ = geology.rock(near, crust)
                gates, doors = edge.at(near.h, cell)
                # Steep ground sheds rock far faster than streams cut a floor.
                tilt = np.hypot(*np.gradient(nd.gaussian_filter(near.h, 40/cell), cell))
                wear = soft*(1+(harsh-1)*ramp(.12, .5, tilt))
            before = near.h+lift
            near.h, _ = wash(near, years, lift, off, wear, stand, 0., seed+k,
                             gates=gates, doors=doors, reach=2_500., creep=.006, settle=settle, spill=spill)
            near.maps['raised'] += lift
            if steady:
                lift = (steady*blur(np.maximum(0, before-near.h), 1500/cell)*(near.h > 0)).astype('f')
        say(f'{cell:.0f} m water done, top {near.h.max():.0f} m')

    # Long before the last ice, every slope the whole map drew smooth was a
    # web of ravines. The ice that followed swept their gravel out to sea.
    rain(100., 10, 30_000., 100, .95, 1., .15, 0.)
    rain(50., 12, 20_000., 200, .95, 1.5, .15, 0.)
    rain(25., 10, 10_000., 250, .95, 2., .15, 0.)
    cell, run, span = 100., 900., 20_000.
    fine_h, whole = near.h, near.cell
    bed0 = resample(fine_h, shape_of(cell), 1)
    deep = np.maximum(0, drape(world.maps['deep ice'], cell, 1))
    look = World(cell, bed0, near.seed, {k: resample(v, shape_of(cell), 1) for k, v in near.maps.items()})
    mean, swing, wet = air(cold, world.h, bed0, cell, -120.)
    soft, _, _ = geology.rock(look, crust)
    scour = 2.6e-5*np.sqrt(soft)*span/(run*.75)
    bed, thick, slide, dug = ice.flow(bed0, deep, mean, swing, wet, cell, run, cell/260, -120., scour=scour, rim=deep, sweeps=8)
    snow, melt = snow_budget(mean-LAPSE*thick, swing, wet)
    gates, _ = edge.at(bed+thick, cell)
    order, receiver, *_ = rivers.drain((bed+thick).astype('f'), -120., 0., 4, gates)
    till, _ = ice.carry(order, receiver, np.maximum(dug, 0).astype('f8'), thick.astype('f8'), melt.astype('f8'), snow.astype('f8'), cell)
    till = np.minimum(blur(till, 200/cell), 25).astype('f')
    # Moving ice planes off the ravines it fills and plucks hollows from the
    # weaker rock, which later hold tarns.
    under = resample(ramp(60, 260, thick)*ramp(8, 60, slide), fine_h.shape, 1)
    worn = fine_h+(nd.gaussian_filter(fine_h, 75/whole)-fine_h)*under*.75
    worn += under*(fine_h > 0)*10*noise(whole, .75, world.seed+62, 4)
    near.h = (worn+resample(bed-bed0+till, fine_h.shape, 1)).astype('f')
    near.maps['till'] += resample(till, fine_h.shape, 1)
    say(f'ice: {thick.max():.0f} m thick, dug up to {dug.max():.0f} m, top {near.h.max():.0f} m')

    # Since the ice left. Fresh walls shed rock fast, which `harsh` stands for.
    rain(25., 10, 1500., 400, .5, harsh=4.)
    rain(fine, 8, 900., 500, harsh=6.)
    near.edge, near.frame = edge, (west, south, wide)
    return near


if __name__ == '__main__':
    from close import grow_closer  # so that what is saved can be found again
    ask = argparse.ArgumentParser()
    ask.add_argument('world'); ask.add_argument('out')
    ask.add_argument('--at', type=float, nargs=2, required=True)
    ask.add_argument('--size', type=float, default=44.)
    ask.add_argument('--fine', type=float, default=10.)
    args = ask.parse_args()
    world, crust = load(args.world)
    near = grow_closer(world, crust, *args.at, args.size*1000, args.fine)
    save(args.out, near, None)
