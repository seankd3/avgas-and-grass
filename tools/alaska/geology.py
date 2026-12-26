"""Rock: folded beds, intrusions and broken fault zones, and the volcanoes.

A bed keeps its place in the crust while rivers cut down through it, so hard
beds stand out as ridges only where the land has been stripped to them.
"""
import numpy as np
from numba import njit
from scipy import ndimage as nd
from world import WIDTH, axes, blur, drape, noise, ramp, resample


def rock(world, crust):
    """Softness multiplier, the steepest slope that stands, and rock kind.

    Kinds: 0 folded sediments, 1 granite, 2 old metamorphic, 3 lava and ash.
    """
    cell, seed = world.cell, world.seed
    east, north = np.broadcast_arrays(*axes(cell))
    depth = world.h-world.maps['raised']  # height of this surface in the original pile
    strike = drape(crust.from_trench, cell)
    fold = drape(crust.fold, cell)
    squeeze = np.minimum(1, fold*1.4)
    # Thrust sheets repeat the pile at a spacing set by its thickness.
    lean = strike+3.4*noise(cell, 38, seed+20, 3)+depth/1000*.7
    beds = depth+squeeze*(900*np.sin(lean*2*np.pi/6.7)+420*np.sin(lean*2*np.pi/2.9+1.3))
    beds = beds+260*noise(cell, 19, seed+21, 3)
    rng = np.random.default_rng([seed, 22])
    column = nd.gaussian_filter1d(rng.standard_normal(1024), 1.3, mode='wrap')
    column = np.tanh(column/column.std()*1.5)
    hard = np.interp((beds/190) % 1024, np.arange(1024), column, period=1024)
    # Molten rock that froze at depth, commonest above the arc and in the
    # thickened crust behind it.
    blob = noise(cell, 23, seed+23, 3)+.33*noise(cell, 9, seed+24, 2)
    arc = np.exp(-((strike-drape(crust.arc_at, cell))/15)**2)
    thick = ramp(33_000, 44_000, drape(crust.S, cell))
    granite = ramp(.72, .95, blob+.75*arc+.35*thick-depth/9000)
    welded = drape(crust.strength, cell)
    old = ramp(1.7, 2.4, welded)*(1-granite)
    softness = np.exp(-.62*hard*(1-.65*old)*(1-granite))*(1-.45*old)*(1-.62*granite)
    damage = drape(crust.damage, cell)
    # Taken from the whole map, so that any part of it finds the same faults.
    wide = nd.gaussian_filter(crust.damage, 6000*crust.damage.shape[1]/WIDTH, mode='nearest')
    broken = ramp(.55, 1.5, damage-drape(wide, cell)+.35)*ramp(.2, .6, damage)
    softness *= 1+1.3*broken
    lava = world.maps.get('lava')
    kind = np.where(granite > .5, 1, np.where(old > .5, 2, 0))
    if lava is not None:
        fresh = ramp(3, 25, lava)
        softness = softness*(1-fresh)+1.15*fresh
        kind = np.where(fresh > .5, 3, kind)
    stand = np.clip(.62+.13*granite+.07*hard*(1-granite)-.12*broken, .42, .85)
    if cell <= 60:
        # Close up, single beds and joint blocks show: thin hard bands stand
        # as cliffs above benches of weaker rock.
        thin = nd.gaussian_filter1d(rng.standard_normal(4096), 1., mode='wrap')
        at = (beds/19+1.7*noise(cell, 2.6, seed+25, 4)) % 4096
        band = np.tanh(1.6*np.interp(at, np.arange(4096), thin/thin.std(), period=4096))
        joints = noise(cell, .7, seed+26, 4)
        strong = .7*band*(1-granite)+.5*joints*(.35+.65*granite)
        softness = softness*np.exp(-.55*strong)
        stand = np.clip(stand+.16+.55*np.maximum(strong, -.35), .5, 2.1)
    return softness.astype('f'), stand.astype('f'), kind.astype('u1')


def place_vents(world, crust):
    """A volcano over each pocket of melt."""
    rng = np.random.default_rng([world.seed, 40])
    east, north = np.broadcast_arrays(*axes(world.cell))
    off = np.abs(resample(crust.from_trench, world.shape)-resample(crust.arc_at, world.shape))
    vents = []
    for at in crust.hearths:
        # The jammed, flattened slab leaves a gap in the chain.
        if 112 < at < 180:
            continue
        column = np.argmin(np.abs(east[0]-at))
        row = int(np.argmin(off[:, column]))
        young = at < 120
        vents.append(dict(east=at, north=float(north[row, 0]+rng.normal(0, 2.)),
                          born=float(rng.uniform(.45 if young else .15, 1.)),
                          size=float(rng.uniform(.4, 1.)*(2.6 if young else .9)),
                          collapse=bool(rng.random() < .24 and at > 20)))
    return vents


@njit(cache=True)
def _flows(h, made, row, col, cell, volume, count, spread, sea, seed):
    np.random.seed(seed)
    rows, cols = h.shape
    dr = (-1, 0, 1, 0, -1, -1, 1, 1)
    dc = (0, 1, 0, -1, 1, -1, 1, -1)
    for _ in range(count):
        if np.random.random() < .78:
            r, c = row+np.random.normal()*300/cell, col+np.random.normal()*300/cell
        else:
            r, c = row+np.random.normal()*spread/cell, col+np.random.normal()*spread/cell
        r, c = int(round(r)), int(round(c))
        if not (1 <= r < rows-1 and 1 <= c < cols-1):
            continue
        left = volume*np.exp(.8*np.random.normal())/cell**2
        for _ in range(int(26000/cell)):
            if left <= 0:
                break
            best, pick = -1e9, -1
            for d in range(8):
                a, b = r+dr[d], c+dc[d]
                if not (0 <= a < rows and 0 <= b < cols):
                    continue
                s = (h[r, c]-h[a, b])/(cell*(1. if d < 4 else 1.4142))*(.35+1.3*np.random.random())
                if s > best:
                    best, pick = s, d
            if pick < 0:
                break
            # Lava stiffens as it thins. Steep ground sheds it, flats pond it.
            stay = min(left, 5.5/(max(best, 0.)+.075) if h[r, c] > sea else 70.)
            if best <= 0:
                stay = min(left, stay-best*cell)
            h[r, c] += stay
            made[r, c] += stay
            left -= stay
            r, c = r+dr[pick], c+dc[pick]
            if best <= 0 and left <= 0:
                break


def erupt(world, clock, years, span, sea=0.):
    """Flows and falling ash for one step. `clock` runs 0 to 1 over `span`."""
    h = world.h.astype('f8')
    made = np.zeros_like(h)
    east, north = np.broadcast_arrays(*axes(world.cell))
    for k, v in enumerate(world.vents):
        if clock < 1-v['born']:
            continue
        col = v['east']*1000/world.cell-.5
        row = world.shape[0]-v['north']*1000/world.cell-.5
        budget = 78e9*v['size']*years/(span*v['born'])
        _flows(h, made, row, col, world.cell, budget*.66/60, 60, 2600, sea,
               int(clock*1e6)+k*7919)
        far = np.hypot(east-v['east'], north-v['north'])
        ash = np.exp(-far/2.1)
        ash *= budget*.34/(ash.sum()*world.cell**2)
        h += ash
        made += ash
    world.h = h.astype('f')
    world.maps['lava'] = world.maps.get('lava', 0)*np.float32(1)+made.astype('f')
    world.maps['raised'] = world.maps['raised']+made.astype('f')


def collapse(world):
    """Empty the magma chamber under a few volcanoes and drop the summit in."""
    east, north = np.broadcast_arrays(*axes(world.cell))
    wobble = noise(world.cell, 3.1, world.seed+41, 4)
    for v in world.vents:
        if not v['collapse']:
            continue
        # Blocks founder one by one, so the rim is scalloped, not a circle.
        far = np.hypot(east-v['east'], (north-v['north'])*1.18)+.42*wobble
        wide = 2.+.9*v['size']
        rim = world.h[(far > wide*.95) & (far < wide*1.05)]
        if not len(rim):
            continue
        floor = np.percentile(rim, 20)-420*v['size']
        inside = ramp(wide, wide*.8, far)
        world.h = np.where(world.h > floor, world.h+(floor+25*wobble-world.h)*inside, world.h).astype('f')
        # Ash flows level the surrounding valleys.
        sheet = 45*np.exp(-((far-wide)/6)**2)*(far > wide)
        low = blur(world.h, 1500/world.cell)-world.h
        world.h += (sheet*ramp(-20, 80, low)*(world.h > 0)).astype('f')
        v['caldera'] = wide
