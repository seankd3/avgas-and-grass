"""Grow the world from plates to people. See README.md for the order."""
import argparse, pickle, time, warnings
from pathlib import Path
import numpy as np
from scipy import ndimage as nd
import geology, ground, ice, life, names, people, rivers
from climate import snow_budget, weather
from crust import Crust
from world import World, axes, blur, ramp, resample, shape_of

warnings.filterwarnings('ignore', message='.*Sparse.*')
K = 5.6e-6  # stream-power coefficient for ordinary rock and 1 m of rain
REBOUND = 2800/3300
CHILL = 10.  # how much colder the ice ages were
SINK = 4.  # how hard the plate drags the outer coast down
UPSTREAM, SILT = 1.3e10, 1.2e-4  # m3 of water a year, and sediment per m3
began = time.time()


def say(*words):
    print(f'[{time.time()-began:6.0f}s]', *words, flush=True)


def bend(load, cell, rigid=9_000.):
    """Spread a vertical load over the stiff plate beneath it."""
    pad = int(40_000/cell)
    a = np.pad(load, pad, 'edge')
    ky = np.fft.fftfreq(a.shape[0], cell)*2*np.pi
    kx = np.fft.rfftfreq(a.shape[1], cell)*2*np.pi
    k = ky[:, None]**2+kx[None]**2
    out = np.fft.irfft2(np.fft.rfft2(a)/(1+(k*rigid**2)**2), a.shape)
    return out[pad:-pad, pad:-pad].astype('f')


def band(cell):
    """Rows of the eastern edge that open onto the interior basin."""
    _, north = axes(cell)
    return (north[:, 0] > 122) & (north[:, 0] < 196)


def inlet(level, cell):
    gap = np.flatnonzero(band(cell))
    return gap[np.argmin(level[gap, -1])], -1


def wash(world, years, lift, rain, soft, stand, sea, seed, wander=.85, settle=.7, rounds=4, gates=None, doors=None, reach=26_000., creep=.05, spill=1., fine='f8'):
    """Water works for one step. Returns the new ground.

    `doors` are places where a river arrives from beyond the map, as
    (row, column, water a year). The whole map has one, in the east. `creep` is
    how fast soil slides downhill, m2 a year, and `spill` the share of the
    sediment at each mouth that stays near the shore. `fine` is the precision.
    """
    h, cell = world.h, world.cell
    order, receiver, level, wet = rivers.drain(h, sea, wander, seed, gates, fine)
    water = (rain*cell*cell).astype(fine)
    fed = [(0, 0.)]
    if doors is None:
        # The interior river is born beyond the eastern edge, low in the basin.
        doors = [(*inlet(level, cell), UPSTREAM)]
    for r, c, arrives in doors:
        if not wet[r, c]:
            water[r, c] += arrives
            fed.append((int(r)*h.shape[1]+int(c) % h.shape[1], float(min(arrives*SILT*years/cell**2, 900.*(800/cell)**2))))
    flow = rivers.gather(order, receiver, water)
    del water
    new, load = rivers.cut(h, lift, order, receiver, level, wet, flow,
                           (soft*K).astype(fine, copy=False), stand.astype(fine, copy=False),
                           rain.astype(fine, copy=False), settle, sea, cell,
                           years, rounds, np.array(fed))
    # The biggest map only just fits, so let go of what is done with.
    del order, receiver, flow
    new = np.where(wet, h+lift, new).astype('f')
    # Frost and roots work soil downhill and keep small valleys from running
    # dead straight side by side.
    creep, inland = creep*years/cell**2, ~nd.binary_dilation(wet)
    for _ in range(int(np.ceil(creep/.1))):
        new += min(.1, creep)*nd.laplace(new, mode='nearest')*inland
    new = rivers.settle_lakes(new, h, level, 12)
    del level, inland
    # Gather small mouths into the largest one nearby.
    block = max(1, int(3000/cell))
    into = np.where(wet, load*spill, 0)
    del load
    if block > 1 and into.any():
        r, c = np.nonzero(into > 0)
        tag = (r//block)*100_000+c//block
        by = np.lexsort((-into[r, c], tag))
        first = np.r_[True, np.diff(tag[by]) > 0]
        group = np.cumsum(first)-1
        total = np.bincount(group, into[r, c][by])
        into = np.zeros_like(into)
        into[r[by][first], c[by][first]] = total
    new, lost = rivers.deltas(new, into, wet, sea, cell, reach, 3., .0022)
    # Mud creeps over the deep sea floor. Waves plane the shallows.
    under = new < sea-2
    still = nd.gaussian_filter(new, max((.4*years)**.5, .3*cell)/cell)
    rough = blur(new, 1200/cell)
    waves = ramp(sea-160, sea-40, new)
    new = np.where(under, np.minimum(still+(rough-still)*waves, sea-2), new).astype('f')
    return new


def grow(seed, out, cell=800., old=9, young=14):
    """Plates and rivers together, from the first continent to the ice ages."""
    crust = Crust(seed)
    rng = np.random.default_rng([seed, 1])
    h = resample(crust.height(), shape_of(cell))
    world = World(cell, h, seed)
    world.maps['raised'] = h.copy()
    eroded = np.zeros(crust.shape)
    step = 1e6
    for k in range(old+young):
        north = k < old
        grown = 0.
        for q in range(4):
            grown = grown+crust.advance(step/4, (-.003, .004) if north else (-.004, .017),
                                        0. if north else 1., eroded if q == 0 else 0.,
                                        arc=.35 if north else 1., drift=.0042 if north else 0.)
        uplift = resample(grown, world.shape)*(1-REBOUND)
        # Bent plates settle over the whole step, rivers over shorter ones.
        parts = 10
        lost, gone = np.zeros_like(h), np.zeros_like(h)
        for p in range(parts):
            if p % 5 == 0:
                _, _, rain = weather(world.h, cell)
                soft, stand, _ = geology.rock(world, crust)
            lift = (uplift/parts+bend(lost, cell)*REBOUND).astype('f')
            start = world.h+lift
            world.maps['raised'] += lift
            world.h = wash(world, step/parts, lift, rain, soft, stand*.75, 0., int(rng.integers(1 << 30)))
            lost = start-world.h
            gone += lost
        eroded = resample(gone, crust.shape, 1)
        say(f'{k+1}/{old+young} My  top {world.h.max():.0f} m  land {(world.h > 0).mean():.2f}  '
            f'crust {crust.S.max()/1000:.0f} km  west {crust.u.min()*1000:.1f} mm/yr')
    return world, crust


def rise(world, crust, years, eroded, volcanoes=0., clock=0., span=1.):
    """One short step late in the story: plates, volcanoes and rivers."""
    grown = crust.advance(years, (-.004, .017), 1., eroded, sink=SINK)
    lift = resample(grown, world.shape)*(1-REBOUND)+world.maps['rebound']
    _, _, rain = weather(world.h, world.cell)
    soft, stand, _ = geology.rock(world, crust)
    world.maps['raised'] += lift
    start = world.h+lift
    world.h = wash(world, years, lift.astype('f'), rain, soft, stand, 0., int(clock*1e9) % 2**31)
    lost = start-world.h
    world.maps['rebound'] = bend(lost, world.cell)*REBOUND
    if volcanoes:
        geology.erupt(world, clock, years, span)
    return resample(lost, crust.shape, 1)


def refine(world, cell):
    """Finer grid, with the small roughness the coarse one could not hold."""
    from world import noise
    world.refine(cell)
    steep = np.hypot(*np.gradient(nd.gaussian_filter(world.h, 2), cell))
    world.h += (noise(cell, cell*6/1000, world.seed+60, 2)*steep*cell*.16*(world.h > 0)).astype('f')
    return world


def mature(world, crust, cell=400., years=3e6, step=6e4, eruptions=1.1e6):
    """Carve the fine valley network and build the volcanoes."""
    refine(world, cell)
    world.maps['rebound'] = np.zeros_like(world.h)
    world.maps['lava'] = np.zeros_like(world.h)
    world.vents = geology.place_vents(world, crust)
    eroded = np.zeros(crust.shape)
    count = int(years/step)
    for k in range(count):
        to_go = years-(k+1)*step
        clock = 1-to_go/eruptions
        eroded = rise(world, crust, step, eroded, clock > 0, max(clock, 1e-6*(k+1)), eruptions)
        if k % 8 == 7:
            say(f'{to_go/1e6:.2f} My ago  top {world.h.max():.0f} m')
    geology.collapse(world)
    return world


def ice_age(world, crust, number, chill=CHILL, span=60_000., run=2400., dt=3.):
    """One glacial cycle: ice out, rock ground down, till dropped, ice home,
    then rivers at work on the raw ground."""
    cell, sea = world.cell, -120.
    # The plates never stopped. The outer coast sinks faster than ice-choked
    # rivers can fill it, which is what drowns the fjords.
    lift = resample(crust.advance(1e5, (-.004, .017), 1., 0., sink=SINK), world.shape)*(1-REBOUND)
    world.h += lift
    world.maps['raised'] += lift
    mean, swing, rain = weather(world.h, cell, sea, chill)
    soft, stand, _ = geology.rock(world, crust)
    scour = 2.6e-5*np.sqrt(soft)*span/(run*.75)
    before, dt = world.h.copy(), min(dt, cell/130)
    bed, thick, slide, dug = ice.flow(world.h, np.zeros_like(world.h), mean, swing, rain, cell, run, dt, sea, scour=scour)
    snow, melt = snow_budget(mean-.0056*thick, swing, rain)
    order, receiver, *_ = rivers.drain((bed+thick).astype('f'), sea, 0., number)
    till, out = ice.carry(order, receiver, dug.astype('f8'), thick.astype('f8'), melt.astype('f8'), snow.astype('f8'), cell)
    till = np.minimum(blur(till, 500/cell), 90)
    world.h = (bed+till).astype('f')
    world.maps['till'] = world.maps.get('till', np.zeros_like(world.h))*.6+till.astype('f')
    world.maps['glaciated'] = np.maximum(world.maps.get('glaciated', np.zeros_like(world.h)), ramp(10, 60, thick)).astype('f')
    world.maps['ice'] = world.maps['deep ice'] = thick.astype('f')
    # Meltwater spreads what is left beyond the ice.
    wash_out = np.minimum(blur(out, 1100/cell), 60).astype('f')
    world.h = wash(world, 4_000., wash_out, rain*1.5, soft, stand*1.25, sea, number+100)
    lost = before-world.h
    world.maps['rebound'] = bend(lost, cell)*REBOUND
    world.h += world.maps['rebound']
    world.maps['raised'] += world.maps['rebound']
    say(f'ice age {number}: ice on {(thick > 10).mean():.2f} of the map, {thick.max():.0f} m thick, '
        f'sliding {np.percentile(slide[thick > 10], 95) if (thick > 10).any() else 0:.0f} m/yr, dug up to {dug.max():.0f} m, till {till.max():.0f} m, top {world.h.max():.0f}')
    return world


def thaw(world, crust, years, number, steps=4):
    """Warm centuries: sea back up, rivers and slopes adjusting."""
    for k in range(steps):
        _, _, rain = weather(world.h, world.cell)
        soft, stand, _ = geology.rock(world, crust)
        world.h = wash(world, years/steps, np.zeros_like(world.h), rain, soft, stand*1.3, 0., number*50+k)
    return world


def drown(world, crust, deep=150., hinge=30.):
    """The trench holds the outer coast down, and the sea that the ice gave
    back runs far up the valleys it left. Rivers have hardly begun to refill
    them. The land tilts about a hinge some way inland."""
    x = resample(crust.from_trench, world.shape)
    inland = nd.distance_transform_edt(~rivers.ocean(world.h, 0.))*world.cell/1000
    world.h -= (deep*ramp(hinge, 0, inland)*ramp(104, 84, x)).astype('f')
    return thaw(world, crust, 2_500., 5, 2)


def today(world, crust):
    """The living world: present glaciers, water, frost, plants, people."""
    cell = world.cell
    mean, swing, rain = weather(world.h, cell)
    _, thick, slide, _ = ice.flow(world.h, world.maps['ice']*0, mean, swing, rain, cell, 900., cell/130)
    world.maps['ice'], world.maps['slide'] = thick, slide
    say(f'glaciers today {(thick > 8).mean():.3f} of the map, {thick.max():.0f} m thick')
    _, _, kind = geology.rock(world, crust)
    ground.settle(world, mean, swing, rain, kind, inlet(world.h, cell), UPSTREAM)
    say(f"lakes {(world.maps['lake'] > 0).mean():.3f} of the map, biggest river {world.maps['flow'].max()/3.156e7:.0f} m3/s")
    life.grow(world)
    say('plants', {n: round(float((world.maps['cover'][i] > .3).mean()), 3) for i, n in enumerate(life.NAMES)})
    people.people(world)
    names.name(world)
    say(len(world.places), 'places,', len(world.ways), 'routes')
    return world


def load(path):
    with open(path, 'rb') as f:
        d = pickle.load(f)
    return d['world'], d['crust']


def save(path, world, crust, **more):
    with open(path, 'wb') as f:
        pickle.dump(dict(world=world, crust=crust, **more), f)


if __name__ == '__main__':
    ask = argparse.ArgumentParser()
    ask.add_argument('--seed', type=int, default=7)
    ask.add_argument('--out', default='artifacts/alaska/run')
    ask.add_argument('--start', default='grown')
    ask.add_argument('--fine', type=float, default=200.)
    args = ask.parse_args()
    out = Path(args.out); out.mkdir(parents=True, exist_ok=True)
    stages = ['grown', 'mature', 'ice1', 'ice2', 'ice3', 'ice4', 'today']
    if args.start == 'grown':
        world, crust = grow(args.seed, out)
        save(out/'grown.pkl', world, crust)
    if stages.index(args.start) <= 1:
        world, crust = load(out/'grown.pkl')
        mature(world, crust)
        save(out/'mature.pkl', world, crust)
        begin = 1
    else:
        begin = 5 if args.start == 'today' else int(args.start[-1])
        world, crust = load(out/(f'ice{begin-1}.pkl' if begin > 1 else 'mature.pkl'))
    for number in range(begin, 5):
        if number == 3:
            refine(world, args.fine)
        ice_age(world, crust, number)
        thaw(world, crust, 12_000. if number == 4 else 30_000., number)
        if number == 4:
            drown(world, crust)
        save(out/f'ice{number}.pkl', world, crust)
    today(world, crust)
    save(out/'today.pkl', world, crust)
    say('done')
