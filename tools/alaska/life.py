"""Plants: kinds that seed, shade, burn and drown one another.

Each kind has a warmth, a wetness and a soil it likes. Every ten years kinds
spread seed, grow toward what the site can feed, and the taller ones shade the
shorter. Lightning starts fires that run through dry, resinous stands and
uphill, stopping at rivers, wet ground and rock. What stands after a thousand
years is the vegetation map, scars and all.
"""
import numpy as np
from numba import njit
from scipy import ndimage as nd
from world import blur, ramp

#         warm days wanted, best wetness, breadth, soil, rain, height, growth, seed km, burn, frost it bears
KINDS = dict(
    rainforest=(8.2, .32, .40, .25, 1.5, 48, .16, .5, .05, .15),
    white_spruce=(8.7, .28, .26, .45, .22, 26, .17, .4, .8, .55),
    black_spruce=(8., .62, .28, .20, .18, 11, .17, .4, 1.0, 1.0),
    birch=(9.3, .30, .24, .35, .25, 19, .42, 1.6, .25, .5),
    alder=(7.0, .42, .36, .08, .35, 4.5, .55, 1.6, .12, .9),
    willow=(6.4, .66, .32, .10, .16, 3, .6, 2.2, .1, 1.0),
    heath=(3.6, .30, .34, .03, .12, .3, .35, 1., .35, 1.0),
    tussock=(4.6, .66, .26, .12, .12, .4, .35, 1., .4, 1.0),
    sedge=(3.8, .97, .22, .05, .1, .5, .5, 1.5, .05, 1.0),
)
NAMES = list(KINDS)


@njit(cache=True)
def _burn(fuel, h, strikes, seed, most):
    rows, cols = fuel.shape
    np.random.seed(seed)
    burnt = np.zeros((rows, cols), np.bool_)
    queue = np.empty(rows*cols, np.int64)
    for _ in range(strikes):
        r, c = np.random.randint(1, rows-1), np.random.randint(1, cols-1)
        if np.random.random() > fuel[r, c]:
            continue
        a = np.random.random()*6.283
        we, wn = np.cos(a)*.35, np.sin(a)*.35
        dry = .52+.62*np.random.random()**2
        head, tail, limit = 0, 1, most*np.random.random()**2.5
        queue[0] = r*cols+c
        burnt[r, c] = True
        while head < tail and tail < limit:
            r, c = divmod(queue[head], cols)
            head += 1
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    x, y = r+dr, c+dc
                    if (dr == 0 and dc == 0) or not (0 < x < rows-1 and 0 < y < cols-1) or burnt[x, y]:
                        continue
                    up = min(.2, max(-.15, (h[x, y]-h[r, c])*.0025))
                    if np.random.random() < fuel[x, y]*dry*(.46+up+we*dc-wn*dr):
                        burnt[x, y] = True
                        queue[tail] = x*cols+y
                        tail += 1
    return burnt


def grow(world, years=1000, step=10, seed=3):
    m, cell = world.maps, world.cell
    mean, swing = m['mean'], m['swing']
    summer = mean+swing*.92+1.3*m['sun']
    bare = (m['sea'] > 0) | (m['lake'] > 0) | (m['ice'] > 5)
    site = []
    for warm, wet, breadth, soil, rain, *_ , frost in KINDS.values():
        s = ramp(warm-1.6, warm+1.8, summer)
        s = s*np.exp(-((m['wetness']-wet)/breadth)**2)
        s = s*ramp(soil*.25, soil*1.6, m['soil'])*ramp(rain*.6, rain*1.2, m['rain'])
        s = s*(1-(1-frost)*m['frozen'])*ramp(1.05, .55, m['slope'])
        site.append(np.where(bare, 0, s**.6))
    site = np.array(site, 'f')
    # Salt wind and winter kill keep forest from the most exposed ground.
    out = np.clip((world.h-blur(world.h, 1200/cell))/90, 0, 1)
    site[:4] *= 1-.6*out
    # Avalanches keep the steepest draws clear of forest, and floods the
    # lowest banks. Alder, willow and cottonwood follow both.
    draw = np.clip(nd.gaussian_laplace(world.h, 2.)*1.3, 0, 1)
    slide = ramp(.42, .72, m['slope'])*(.35+.65*draw)
    flood = ramp(3.2, .8, m['over'])*ramp(1e7, 1.5e8, nd.maximum_filter(m['flow'], int(160/cell)|1))
    site[:3] *= 1-.9*np.maximum(slide, .8*flood)
    site[3] = np.maximum(site[3]*(1-.8*slide), .9*flood*ramp(6.5, 8.5, summer)*(~bare))
    site[4] = np.maximum(site[4], .95*slide*ramp(5.2, 7., summer)*ramp(.95, .75, m['slope'])*(~bare))
    cover = site*.1
    tall = np.array([k[5] for k in KINDS.values()])
    pace = np.array([k[6] for k in KINDS.values()])
    burns = np.array([k[8] for k in KINDS.values()], 'f')[:, None, None]
    since = np.full(world.shape, 400., 'f')
    # This interior is a fifth the size of the real one, so the sea takes a few
    # degrees off its summers. Fuel here dries at correspondingly cooler ones.
    dry = ramp(1.1, .3, m['rain'])*ramp(5.5, 9.5, summer)*(1-m['wetness']*.6)
    ups = np.argsort(-tall)
    rng = np.random.default_rng([world.seed, seed])
    for k in range(years//step):
        if k % 4 == 0:
            seeds = np.array([nd.uniform_filter(cover[i], max(1, 2*int(list(KINDS.values())[i][7]*1000/cell)+1)) for i in range(len(cover))])
        shade = np.zeros(world.shape, 'f')
        for i in ups:
            room = np.clip(1-shade, 0, 1)
            goal = site[i]*room**(1.6 if tall[i] < 6 else 1.)
            rate = pace[i]*(cover[i]+.35*seeds[i]+.004)
            cover[i] = np.where(goal > cover[i], np.minimum(goal, cover[i]+rate), cover[i]+(goal-cover[i])*.35)
            shade += cover[i]*(.95 if tall[i] > 6 else .8)
        since += step
        fuel = np.clip((cover*burns).sum(0)*1.15, 0, 1)*dry*ramp(15, 60, since)
        area = world.h.size*cell*cell/1e6
        lit = _burn(fuel.astype('f8'), world.h.astype('f8'), int(area*.0011*step), int(rng.integers(1 << 30)), 900e6/cell**2)
        cover[:, lit] *= .06
        since[lit] = 0
    m['cover'] = cover
    m['burnt'] = since
    return world
