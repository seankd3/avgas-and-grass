"""Hand one close-up to the game.

Finds the ground for each airfield, grades it, lets the rivers settle into
their beds and writes the survey the game loads: 10 m heights and water,
20 m plants, ice and shore, and the whole map at 200 m for everything beyond.
"""
import argparse, gzip, json
from pathlib import Path
import numpy as np
from numba import njit, prange
from scipy import ndimage as nd
import geology, ground, life, rivers, ways
from bake import load, say
from bands import BIG, each, local, noise
from climate import weather
from close import PAD, air
from world import HEIGHT, World, axes, blur, drape, ramp, resample, zoom

REACH = 22_000  # half the square the game holds at 10 m
SECOND = 3.156e7

# Every field the stories know, and the ground that suits it: metres of
# runway, distance from home in km, height, and what must be close by.
FIELDS = [
    ('Tamarack', 'village', 'gravel', 690, 36, (6, 13), (2, 160), 'river', False),
    ('Copper Jack', 'mine', 'rock', 430, 29, (8, 18), (320, 1000), 'granite', False),
    ('Loon Lake', 'lodge', 'grass', 465, 26, (7, 17), (2, 420), 'lake', False),
    ('Split Tail', 'sandbar', 'sand', 360, 30, (5, 14), (.8, 60), 'bar', False),
    ('Blue Tongue', 'glacier', 'ice', 540, 50, (9, 20.5), (250, 1900), 'ice', False),
    ('Needle Pass', 'mountain', 'rock', 285, 22, (6, 17), (650, 1500), 'high', True),
    ('Cape Seal', 'beach', 'sand', 620, 35, (11, 21), (.8, 12), 'beach', False),
    ('Last Light', 'homestead', 'grass', 390, 24, (9, 20), (10, 330), 'meadow', False),
]


@njit(cache=True, parallel=True)
def fit(h, bad, like, aside, rr, cc, cell, length, width, turns, one_way, ease):
    """Score a level runway at every candidate and heading. Lower is better.
    `aside` marks what should lie within reach of the right-hand edge."""
    rows, cols = h.shape
    best = np.full((len(rr), 3), 1e9)
    for k in prange(len(rr)):
        for turn in turns:
            a = np.radians(turn)
            up, left = np.cos(a)/cell, np.sin(a)/cell  # one metre along
            lo, hi, total, n, ok = 1e9, -1e9, 0., 0, True
            s = -length/2-30
            while s <= length/2+30 and ok:
                for t in (-width/2-8, 0., width/2+8):
                    r = int(rr[k]-s*up+t*left)
                    c = int(cc[k]+s*left+t*up)
                    if not (3 <= r < rows-3 and 3 <= c < cols-3) or bad[r, c]:
                        ok = False
                        break
                    z = h[r, c]
                    lo, hi, total, n = min(lo, z), max(hi, z), total+z, n+1
                s += 15
            if not ok or hi-lo > ease*2:
                continue
            y = total/n
            block = [0., 0.]
            for end in range(2):
                sign = 1. if end == 0 else -1.  # 0 is the far end, 1 the near
                for step in range(4, 90):
                    s = sign*(length/2+step*20)
                    for t in (-40., 0., 40.):
                        r, c = int(rr[k]-s*up+t*left), int(cc[k]+s*left+t*up)
                        if not (0 <= r < rows and 0 <= c < cols):
                            break
                        block[end] = max(block[end], (h[r, c]-y)/(step*20))
            wall = block[1] if one_way else max(block[0], block[1])
            score = (hi-lo)/ease+14*max(0., wall-.03)-like[rr[k], cc[k]]
            for t in range(70, 330, 20):
                r, c = int(rr[k]+t*left), int(cc[k]+t*up)
                if 0 <= r < rows and 0 <= c < cols and aside[r, c]:
                    score -= 2.5-t/330
                    break
            if score < best[k, 0]:
                best[k, 0], best[k, 1], best[k, 2] = score, turn, y
    return best


def distance(shape, cell, s):
    """Metres out from a runway's edge, and along and across it."""
    r, c = np.indices(shape, dtype='f')
    x, z = c*cell-s['x'], r*cell-s['z']
    a = np.radians(s['degrees'])
    across, along = np.abs(x*np.cos(a)+z*np.sin(a)), z*np.cos(a)-x*np.sin(a)
    return np.maximum(across-s['width']/2, np.abs(along)-s['length']/2), across, along


def _under(a, b, k):
    """The lower of two grounds, with the edge between them worn round over k metres."""
    near = np.maximum(0, 1-np.abs(a-b)/np.maximum(k, .01))
    return np.minimum(a, b)-near*near*k/4


def grade(h, cell, s):
    """Cut and fill a level bench, and trim what stands in the approaches.

    The banks steepen as they rise, so the work ends near the field and never
    shaves a mountain beyond it."""
    n = int((s['length']/2+1900)/cell)
    r, c = int(s['z']/cell), int(s['x']/cell)
    box = np.s_[max(0, r-n):r+n, max(0, c-n):c+n]
    part = h[box]
    local = dict(s, x=s['x']-box[1].start*cell, z=s['z']-box[0].start*cell)
    out, across, along = distance(part.shape, cell, local)
    if s['type'] == 'base':
        x, z = np.indices(part.shape)[1]*cell-local['x'], np.indices(part.shape)[0]*cell-local['z']-190
        out = np.minimum(out, np.maximum(np.abs(x+44)-41, np.abs(z+5)-71))
    room = np.maximum(0, out-40)
    # No hillside is cut to one slope. Its foot wanders and its spurs stand forward.
    rng = np.random.default_rng([int(s['x']), int(s['z'])])
    rough = [nd.gaussian_filter(rng.standard_normal(part.shape, 'f4'), size/cell) for size in (110, 38)]
    wander, spurs = (a/a.std() for a in rough)
    steeper = np.exp(np.clip(.5*wander+.3*spurs, -1, 1.1))
    steep = .07 if s['type'] == 'base' else .55 if s['y'] > 250 else .3
    far = np.maximum(0, room-60)
    bank = steep*room+((steeper-1)*.6*steep*far if s['type'] != 'base' else 0)+.0015*far**2
    worn = np.minimum(30, .15*np.maximum(0, room-20))
    new = -_under(-_under(part, s['y']+bank, worn), bank-s['y'], worn)
    end = np.abs(along)-s['length']/2
    open_end = (end > 0) & ((along > 0) | (not s['oneWay']))
    beside = np.maximum(0, across-55-45*np.clip(.5-.6*wander, 0, 1.4))
    glide = s['y']+.064*np.maximum(0, end)+.0012*np.maximum(0, end-1400)**2+steeper*(.5*beside+.006*beside**2)
    new = np.where(open_end, _under(new, glide, worn), new)
    h[box] = np.where(part > 0, np.maximum(new, .6), part)


@njit(cache=True)
def _stamp(level, flow, ground, cell, least):
    """Widen every river from a line of cells to its true breadth."""
    rows, cols = ground.shape
    near = np.full((rows, cols), 9., np.float32)
    depth = np.zeros((rows, cols), np.float32)
    top = np.zeros((rows, cols), np.float32)
    for r in range(rows):
        for c in range(cols):
            q = flow[r, c]
            if q < least:
                continue
            half = max(.5*cell, 2.4*np.sqrt(q))
            deep = max(.3, .34*q**.38)
            n = int(np.ceil(half/cell))
            for i in range(max(0, r-n), min(rows, r+n+1)):
                for j in range(max(0, c-n), min(cols, c+n+1)):
                    d = np.hypot(i-r, j-c)*cell/half
                    # A river does not climb out of its banks.
                    if d < 1.01 and d < near[i, j] and ground[i, j] < level[r, c]+deep+1.5:
                        near[i, j] = d
                        depth[i, j] = deep*(1-.55*d*d)
                        top[i, j] = level[r, c]
    return depth, top


def _flats(h, cell):
    """How much of a river plain each place is, from 0 to 1."""
    dy, dx = np.gradient(nd.gaussian_filter(h, 10), cell)
    return ramp(.05, .012, np.hypot(dx, dy)).astype('f')*(h > 0)


def threads(h, cell, water, gates, seed, least, plain, sea):
    """Rivers wander over their own gravel. Follow several floods, each on
    slightly different ground, and keep every bed they have used."""
    flat = local(lambda a: _flats(a, cell), h, pad=45)
    broad = local(lambda a, f: a*(1-f*.75)+nd.gaussian_filter(a, 6)*f*.75, h, flat, pad=26)
    total = np.zeros(h.shape, 'f')
    floods = (.44, .26, .18, .12)
    for k, share in enumerate(floods):
        bed = noise(cell, .34, seed+300+k, 4)*np.float32(1.5)*flat+broad
        # By the sea each flood takes its own winding way over the plain.
        low = np.minimum(plain_of(plain, sea, cell, seed+320+k), h)
        bed = np.where(plain, low, bed).astype('f')
        del low
        order, receiver, _, _ = rivers.drain(bed, 0., .5, seed+k, gates, 'f8' if h.size < BIG else 'f4')
        q = rivers.gather(order, receiver, water)
        total += q*np.float32(share/SECOND)
        say(f'flood {k+1} of {len(floods)}')
    return total


@njit(cache=True)
def _creep(cost, plain, start):
    """Cheapest way to every cell of a plain from the shore it drains to."""
    rows, cols = cost.shape
    far = np.where(start, np.float32(0), np.float32(np.inf)).ravel()
    room = plain.sum()*6+start.sum()+16
    keys, items = np.empty(room, np.float32), np.empty(room, np.int32)
    n = 0
    for i in np.flatnonzero(start.ravel()):
        n = rivers._push(keys, items, n, 0., i)
    while n:
        d = keys[0]
        i, n = rivers._pop(keys, items, n)
        if d > far[i]:
            continue
        r, c = divmod(i, cols)
        for k in range(8):
            a, b = r+rivers.DR[k], c+rivers.DC[k]
            if 0 <= a < rows and 0 <= b < cols and plain[a, b]:
                t = d+cost[a, b]*rivers.DD[k]
                if t < far[a*cols+b] and n < len(keys)-1:
                    far[a*cols+b] = t
                    n = rivers._push(keys, items, n, t, a*cols+b)
    return far.reshape(cost.shape)


def plain_of(plain, sea, cell, seed):
    """A river plain: every point falls to the sea by a winding way, for water
    takes the softest ground. It has no hollow in it anywhere."""
    shore = nd.binary_dilation(sea) & ~sea
    cost = np.exp(np.float32(1.25)*noise(cell, .6, seed, 5))*np.float32(cell)
    way = _creep(cost, plain, shore)
    return np.where(np.isfinite(way), 1.7*(1-np.exp(-way/35))+.0021*way, 0).astype('f')


def lowlands(h, cell, seed):
    """Give the flats by the sea the gentle fall that floods build.

    Rivers raise their plains a couple of metres for every kilometre inland,
    so a plain drains, and waves smooth its edge."""
    def level(a):
        broad = blur(a, 90/cell)
        dy, dx = np.gradient(broad, cell)
        flat = ramp(.03, .010, np.hypot(dx, dy))*ramp(30, 12, broad)*ramp(-14, -5, broad)
        flat = np.minimum(flat, 1-ramp(3, 9, np.abs(a-broad)))
        return flat, a+(broad-a)*flat
    flat, even = local(level, h, pad=40, dtypes=('f4', 'f4'))
    # A basin the sea no longer reaches is where the rivers drop their mud.
    sea = rivers.ocean(even, 0., True)
    lagoon = (even <= 0) & ~sea & (even > -40)
    lagoon = nd.binary_dilation(lagoon, iterations=4) & ~sea
    even[lagoon] = np.maximum(even[lagoon], .05)
    flat = local(lambda f, m, e: np.where(m, 1, np.maximum(f, blur(m.astype('f'), 30/cell)*(e < 9))), flat, lagoon, even, pad=16)
    del lagoon
    sea = rivers.ocean(even, 0., True)
    plain = (flat > .2) & (even > 0) & ~sea
    fall = plain_of(plain, sea, cell, seed+401)
    def silt(f, e, p, g):
        # Raise the plain where it lies low and let floods level its old scars.
        rise = np.where(p, np.maximum(e*(1-f)+g*f, g), e)
        return np.where(p, np.maximum(g, rise+(blur(rise, 30/cell)-rise)*.5), e)
    return local(silt, flat, even, plain, fall, pad=16), plain & (fall > 0), sea


def surface(world, sheet, h, cell):
    """Today's glaciers on the part in view: their top, their thickness and
    the water that runs off, in metres a year.

    The whole map says how high they stand. Fill the finer valleys to that
    level, so sharp ridges rise through the ice."""
    there = drape(world.maps['ice'], cell, 1)
    level = drape(world.h+world.maps['ice'], cell, 1)
    ice = np.clip(level-blur(h, 60/cell), 0, there*1.6+30)*ramp(3, 30, there)
    # Snow slides off a wall before it can turn to ice.
    ice *= ramp(1.5, .8, np.hypot(*np.gradient(nd.gaussian_filter(h, 3), cell)))
    ice[ice < 4] = 0
    top = h+ice
    # Crevassed, wind-worked ice is smoother than the bed below it.
    top = np.where(ice > 0, top+(nd.gaussian_filter(top, 5)-top)*ramp(4, 40, ice), top).astype('f')
    return top, ice, ground.yield_of(*air(sheet, world.h, top, cell, 0.))[0]


def survey(world, crust, near):
    """The living ground of the close-up. Returns everything `write` needs."""
    cell = near.cell
    west, south, wide = near.frame
    zoom(west, south, wide, wide)
    h, plain, sea = lowlands(near.h, cell, near.seed)
    sheet = weather(world.h, world.cell)
    top, ice, off = surface(world, sheet, h, cell)
    say(f'glaciers {(ice > 8).mean():.3f} of the square, {ice.max():.0f} m thick')
    gates, doors = near.edge.at(top, cell)
    water = (off*cell*cell).astype('f8')
    for r, c, q in doors:
        water[r, c] += q
    return dict(h=top, ice=ice, water=water, gates=gates, sheet=sheet, plain=plain, shore=sea)


def seek(world, crust, near, s):
    """Choose home and the other fields, and grade them."""
    cell, h, ice = near.cell, s['h'], s['ice']
    order, receiver, level, wet = rivers.drain(h, 0., .4, 5, s['gates'])
    flow = rivers.gather(order, receiver, s['water'])/SECOND
    s['flow'] = flow
    pool = (level-h > .8) & ~wet
    tag, _ = nd.label(pool)
    size = np.bincount(tag.ravel())*cell*cell
    lake = pool & (size[tag] > 90_000)
    river = flow > 6
    def close(mask, metres):
        small = mask[::4, ::4] | mask[2::4, 2::4]
        d = nd.distance_transform_edt(~small)*cell*4
        return ramp(metres, metres*.15, nd.zoom(d, 4, order=1, grid_mode=True, mode='nearest')[:h.shape[0], :h.shape[1]]).astype('f')
    dy, dx = np.gradient(nd.gaussian_filter(h, 3), cell)
    slope = np.hypot(dx, dy)
    wide = nd.uniform_filter(slope, 61)
    _, _, kind = geology.rock(near, crust)
    like = dict(river=close(river, 900), lake=close(lake, 700), granite=nd.uniform_filter((kind == 1).astype('f'), 81),
                bar=np.maximum(close(flow > 8, 500), .7*close(wet, 300))*ramp(.05, .01, wide), ice=ramp(30, 120, ice),
                high=ramp(.2, .5, nd.uniform_filter(slope, 201)), beach=close(wet, 260), meadow=ramp(.12, .03, wide))
    stuck = nd.binary_dilation(wet | pool | (flow > 3), iterations=2)
    brim = nd.binary_dilation(wet | pool | (flow > 25), iterations=2)
    centre = (h.shape[0]-1)/2
    grid = np.arange(0, h.shape[0], 6)
    rr, cc = (a.ravel() for a in np.meshgrid(grid, grid, indexing='ij'))
    def hunt(mask, wants, length, width, turns, one_way, ease, count=1):
        ok = mask[rr, cc]
        if not ok.any():
            return None
        a, b = rr[ok], cc[ok]
        best = fit(h.astype('f8'), stuck | block, wants.astype('f8'), beside, a, b, cell, length, width, np.array(turns, 'f8'), one_way, ease)
        k = int(np.argmin(best[:, 0]))
        if best[k, 0] > 1e8:
            return None
        return a[k], b[k], best[k, 1], best[k, 2], best[k, 0]
    block = np.zeros(h.shape, bool)
    beside = none = np.zeros(h.shape, bool)
    r, c = np.indices(h.shape, dtype='f')
    # Home lies near the middle, on level ground by a river that meets the sea.
    middle = np.maximum(np.abs(r-centre), np.abs(c-centre))*cell < PAD-900
    wants = 1.2*like['river']+.7*close(wet, 2500)
    calm = (h > 1.2) & (h < 60) & (ice == 0) & (wide < .1)
    def rate(mask, liked, length, width):
        ok = mask[rr, cc]
        score = np.full(len(rr), 1e9)
        level = np.zeros(len(rr))
        # Lesser streams are led around a field.
        best = fit(h.astype('f8'), brim, liked.astype('f8'), none, rr[ok], cc[ok], cell, length, width, np.array([0.]), False, 9.)
        score[ok], level[ok] = best[:, 0], best[:, 2]
        return score.reshape(len(grid), -1), level.reshape(len(grid), -1)
    # The first flight anyone makes runs north from home to Otter Bar, so
    # both strips face north on one stretch of river plain.
    homes, floor = rate(middle & calm, wants, 620, 150)
    bars, sand = rate(calm, 1.6*like['river'], 410, 60)
    # Two kilometres and more makes a proper first hop. Closer costs dearly,
    # but a short hop on good ground beats no hop.
    pitch = cell*6
    near_, far_, side = (int(v/pitch) for v in (1500, 3800, 1300))
    up, across = np.mgrid[near_:far_+1, -side:side+1]
    hop = np.hypot(up, across)*pitch
    cost = 12*ramp(2300, 1700, hop)+.5*np.abs(across)*pitch/1300
    wide_bars = np.pad(bars, ((far_, 0), (side, side)), constant_values=1e9)
    pair = (1e9, None, None)
    for i, j in zip(*np.nonzero(homes < 1e8)):
        total = homes[i, j]+cost+wide_bars[i:i+far_-near_+1, j:j+2*side+1][::-1]
        k, m = np.unravel_index(int(np.argmin(total)), total.shape)
        if total[k, m] < pair[0]:
            pair = (total[k, m], (i, j), (i-up[k, m], j+across[k, m]))
    if pair[0] > 1e8:
        raise SystemExit('no ground for home near the middle')
    score = pair[0]
    (i, j), (k, m) = pair[1:]
    row, col, y = int(grid[i]), int(grid[j]), float(floor[i, j])
    # The base was built up on gravel, clear of the highest flood.
    y = max(8., round(y, 1))
    home = dict(name='Spruce Creek', type='base', surface='gravel', length=500, width=34, degrees=0, oneWay=False,
                x=col*cell, z=row*cell, y=y)
    otter = dict(name='Otter Bar', type='outpost', surface='gravel', length=410, width=36, degrees=0, oneWay=False,
                 x=int(grid[m])*cell, z=int(grid[k])*cell, y=max(1.8, round(float(sand[k, m]), 1)))
    say(f'home at {score:.2f}, {y} m above the sea, and {np.hypot(otter["x"]-home["x"], otter["z"]-home["z"]):.0f} m to Otter Bar')
    grade(h, cell, home)
    grade(h, cell, otter)
    out = [home, otter]
    zero = col*cell, row*cell+190  # the origin of the game's own axes
    away = np.hypot(c*cell-zero[0], r*cell-zero[1])/1000
    rim = np.maximum(np.abs(c*cell-zero[0]), np.abs(r*cell-zero[1])) < REACH-1700
    for name, kind_, surface, length, width, (a, b), (lo, hi), want, one_way in FIELDS:
        beside = lake if want == 'lake' else wet if want == 'beach' else none
        for o in out:
            block |= np.hypot(c*cell-o['x'], r*cell-o['z']) < 3600
        on_ice = surface == 'ice'
        ground_ok = (ice > 25) if on_ice else (ice == 0)
        for ease, slack in ((6., 0.), (12., 0.), (12., .25), (24., .25), (40., .5)):
            mask = rim & (away > a*(1-slack)) & (away < b*(1+slack)) & (h > lo) & (h < hi*(1+.3*slack)) & ground_ok & (like[want] > .15-.3*slack)
            found = hunt(mask, 1.6*like[want], length, width, np.arange(0, 180 if not one_way else 360, 12.), one_way, ease)
            if found:
                break
        if not found:
            raise SystemExit(f'no ground for {name}')
        row, col, turn, y, score = found
        strip = dict(name=name, type=kind_, surface=surface, x=col*cell, z=row*cell, length=length, width=width,
                     y=round(float(max(y, 1.2)), 1), degrees=float((turn+180) % 360-180), oneWay=one_way)
        say(f"{name}: {score:.2f} at {strip['y']} m, {away[row, col]:.1f} km out, heading {turn:.0f}")
        grade(h, cell, strip)
        out.append(strip)
    s.update(strips=out, zero=zero, like=like)
    return s


@njit(cache=True)
def _deepest(tag, level, ground, count):
    out = np.zeros(count+1, np.float32)
    t, a, b = tag.ravel(), level.ravel(), ground.ravel()
    for i in range(len(t)):
        if t[i]:
            out[t[i]] = max(out[t[i]], a[i]-b[i])
    return out


def under_ice(level, ground, ice, sea):
    """A lake against a glacier drains beneath it, down to where they touch."""
    full = (level > ground) & ~sea
    tag, count = nd.label(full, np.ones((3, 3)))
    touch = full & ice & nd.binary_dilation(full & ~ice, np.ones((3, 3)))
    lowest = np.full(count+1, np.inf, 'f4')
    np.minimum.at(lowest, tag[touch], ground[touch])
    held = np.minimum(level, np.maximum(ground, lowest[tag]))
    out = np.where(full, held, level)
    return out, full & (out < level-.5)


def flood(near, s):
    """Settle the rivers into beds and lakes into basins, in whole decimetres."""
    cell, h, ice = near.cell, s['h'], s['ice']
    if h.size > BIG:
        del s['h']  # the biggest map needs the room
    pads = np.full(h.shape, 999, 'f2')
    for strip in s['strips']:
        n = int((strip['length']/2+400)/cell)
        r, c = int(strip['z']/cell), int(strip['x']/cell)
        box = np.s_[max(0, r-n):r+n, max(0, c-n):c+n]
        local = dict(strip, x=strip['x']-box[1].start*cell, z=strip['z']-box[0].start*cell)
        d = distance(h[box].shape, cell, local)[0]
        if strip['type'] == 'base':
            r2, c2 = np.indices(d.shape)*cell
            d = np.minimum(d, np.maximum(np.abs(c2-local['x']+44)-41, np.abs(r2-local['z']-190+5)-71))
        pads[box] = np.minimum(pads[box], d)
    # Rivers are led around the fields, never across them.
    dyke = h+6*ramp(60, 25, pads.astype('f'))
    # A skin of snow is not a glacier. Water stands on it as on any ground.
    ice = ice > 3
    least = .05
    flow = threads(dyke, cell, s['water'], s['gates'], 11, least, s['plain'], s['shore'])
    del dyke
    open_ = ~ice & (pads > 45) & (h > 0)
    flow[~open_] = 0
    carved = np.where(flow > least, h-np.minimum(.9, .25+.2*flow**.3), h)
    dm = np.where(h > 0, np.maximum(1, np.rint(carved*10)), 0).astype('f')
    del h, carved
    order, receiver, level, wet = rivers.drain(dm, .5, 0., 1, s['gates'])
    np.rint(level, out=level)
    # Silt soon fills a hollow that a flood can reach over. Deeper ones hold.
    tag, count = nd.label((level > dm) & ~wet)
    deepest = _deepest(tag, level, dm, count)
    # Nothing stands on the river plains at all, but for lakes set there on purpose.
    shallow = (deepest[tag] < 14) | nd.binary_dilation(s['plain'], iterations=3)
    if 'kept' in s:
        shallow &= ~s['kept']
    dm = np.where((tag > 0) & shallow, level, dm).astype('f')
    total = rivers.gather(order, receiver, s['water'])/SECOND
    level, drained = under_ice(level, dm, ice, wet)
    flow[drained | ~open_] = 0
    del order, tag, shallow, drained
    depth, top = _stamp(level, flow, dm, cell, least)
    # `level`, `dm` and `top` are in decimetres; depth in metres.
    still = (level-dm > 6) & ~wet & ~ice & (pads > 45)
    tag, _ = nd.label(still)
    size = np.bincount(tag.ravel())
    still &= size[tag] > 5
    stream = (depth > 0) & ~still & ~wet & open_
    head = np.where(still | wet, level, np.where(stream, np.minimum(np.where(top > 0, top, level), level+6), np.where(level-dm < 6, np.maximum(level, dm), dm)))
    code = np.where(still, np.clip(level-dm, 1, 220), 0)
    code = np.where(stream, 220+np.clip(np.rint(depth*10), 2, 34), code)
    code = np.where(wet, 255, code)
    head = np.where(wet, 0, np.maximum(head, 1))
    s.update(head=head.astype('u2'), code=code.astype('u1'), receiver=receiver.reshape(head.shape), total=total, thread=flow, pads=pads, sea=wet)
    say(f"lakes {still.mean():.4f}, rivers {stream.mean():.4f} of the square, biggest {total.max():.0f} m3/s")
    return s


def half(a):
    """Means of two by two cells."""
    rows, cols = (n//2 for n in a.shape)
    out = np.empty((rows, cols), 'f')
    for i in range(0, rows, 256):
        part = a[2*i:min(2*i+512, 2*rows), :2*cols]
        out[i:i+256] = part.reshape(-1, 2, cols, 2).mean((1, 3), dtype='f')
    return out


def plants(world, crust, near, s, kind=None, **water):
    """Ground water, frost, soil and a thousand years of forest, at 20 m.
    `kind` is the rock below and `water` how rivers cross the border."""
    zoom(*near.frame[:2], s['head'].shape[1]*near.cell, s['head'].shape[0]*near.cell)
    w = World(20., half(s['head'])*np.float32(.1), near.seed)
    w.h[half(s['sea']) > .5] = -5
    mean, swing, rain = air(s['sheet'], world.h, w.h, 20., 0.)
    if kind is None:
        _, _, kind = geology.rock(World(20., w.h, near.seed, {k: half(near.maps[k]) for k in ('raised', 'lava')}), crust)
        water = dict(gates=near.edge.at(w.h, 20.)[0])
    # The game keeps glacier surface as ground, so lay no more ice on top.
    w.maps = dict(ice=np.zeros_like(w.h), till=near.maps['till'] if near.maps['till'].shape == w.h.shape else half(near.maps['till']))
    ground.settle(w, mean, swing, rain, kind, **water)
    m = w.maps
    for k in ('receiver', 'order', 'runoff'):
        m.pop(k)
    m['ice'] = half(s['ice'])
    m['lake'] = (half((s['code'] > 0) & (s['code'] < 255)) > .3).astype('f')
    life.grow(w, step=20)
    say('plants', {k: round(float((m['cover'][i] > .3).mean()), 3) for i, k in enumerate(life.NAMES)})
    return w


def bars(cell, seed, thread, head, code, ice):
    """Bare gravel where rivers have lately been, on ground they still reach."""
    big = thread*(thread > .8)
    near_water = np.zeros_like(big, dtype='f')
    for width, share in ((3, .9), (7, .8), (14, .55)):
        near_water = np.maximum(near_water, share*ramp(.0, .22, nd.gaussian_filter((big > (0.8 if width < 5 else 4 if width < 10 else 16)).astype('f'), width)*(1 if width < 5 else 1.6)))
    head = head.astype('f')*.1
    low = ramp(2.6, .9, head-nd.gaussian_filter(nd.grey_erosion(head, 9), 4))
    patchy = ramp(-.9, .5, noise(cell, .22, seed+400, 3))
    bar = near_water*low*(.35+.65*patchy)*ramp(.09, .03, np.hypot(*np.gradient(nd.gaussian_filter(head, 2), cell)))
    bar[(code > 0) | ice] *= .6
    return bar.astype('f')


def waterfalls(near, s, most=9):
    """Streams that leave a hanging valley over a cliff."""
    cell, head = near.cell, s['head']*.1
    n = head.shape[1]
    flow = np.where(s['code'] > 220, s['total'], 0)
    receiver = s['receiver'].ravel()
    found = []
    zero = s['zero']
    for i in np.flatnonzero((flow.ravel() > .12) & (flow.ravel() < 40)):
        path = [i]
        for _ in range(7):
            path.append(receiver[path[-1]])
        z = head.ravel()[path]
        drop = z[0]-z[-1]
        if drop < 22 or z[-1] < .5 and drop < 30:
            continue
        # The steepest place along the run is the lip.
        steps = -np.diff(z)
        if steps[0] < .1*drop:
            continue
        r, c = divmod(i, n)
        x, y = c*cell-zero[0], r*cell-zero[1]
        if max(abs(x), abs(y)) > REACH-600 or s['pads'][r, c] < 700:
            continue
        found.append((drop*flow.flat[i]**.35, i, path))
    found.sort(key=lambda f: -f[0])
    kept = []
    for score, i, path in found:
        r, c = divmod(i, n)
        if any(np.hypot(r-a, c-b)*cell < 1500 for a, b, *_ in kept):
            continue
        kept.append((r, c, path))
        if len(kept) == most:
            break
    out = []
    for r, c, path in kept:
        a, b = divmod(path[-1], n)
        run = np.hypot(a-r, b-c)*cell
        if run < 20:
            continue
        q = float(flow[r, c])
        top, foot = float(head[r, c]), float(head[a, b])
        heading = float(np.arctan2(-(b-c), a-r))  # from +z, water leaving
        rise = top-foot
        reach = float(np.clip(.16*rise+4*q**.25, 7, .7*run))
        # Undercut the cliff so that the water falls free into a pool.
        rr, cc = np.ogrid[max(0, r-14):r+15, max(0, c-14):c+15]
        u, v = (cc-c)*cell, (rr-r)*cell
        out_, side = -u*np.sin(heading)+v*np.cos(heading), np.abs(u*np.cos(heading)+v*np.sin(heading))
        pool = 8+3.2*q**.5
        box = np.s_[max(0, r-14):r+15, max(0, c-14):c+15]
        floor = foot+np.maximum(0, side-pool)*1.6
        hollow = (out_ > 4) & (out_ < run) & (side < 60)
        h = head[box]
        cut = np.where(hollow, np.minimum(h, floor), h)
        s['head'][box] = np.where(s['code'][box] == 255, 0, np.maximum(1, np.rint(cut*10))).astype('u2')
        wet = hollow & (side < pool) & (np.abs(out_-reach) < pool+6)
        s['code'][box] = np.where(wet & (s['code'][box] != 255), 220+22, s['code'][box])
        s['head'][box] = np.where(wet, np.rint(foot*10), s['head'][box]).astype('u2')
        x, y = c*cell-zero[0], r*cell-zero[1]
        out.append(dict(x=round(x-reach*np.sin(heading), 1), z=round(y+reach*np.cos(heading), 1), radius=round(pool, 1), y=round(foot, 1), rise=round(rise, 1),
                        reach=round(reach, 1), width=round(max(3.5, 4.6*q**.5), 1), heading=round(heading, 4), rope=bool(q < 3), lip=dict(x=round(x, 1), z=round(y, 1))))
        say(f'fall of {rise:.0f} m, {q:.1f} m3/s')
    return out


SIDE, HALF_SIDE, SPARE = 881, 441, 64  # nodes along a tile, and fine nodes to spare around it


def wrung(a):
    """Sixteen-bit numbers as steps along rows, then down them, with the sign
    in the lowest bit. Low bytes, then high bytes. Smooth ground packs well."""
    a = np.asarray(a).astype('<u2')
    a[:, 1:] = np.diff(a, axis=1)
    a[1:] = np.diff(a, axis=0)
    a = a.view('<i2')
    a = ((a << 1) ^ (a >> 15)).view('<u2')
    return (a & 255).astype('u1').tobytes()+(a >> 8).astype('u1').tobytes()


def tile(near, s, w, j, k):
    """One 8.8 km square as the game reads it, or None for open sea. Row 0 and
    column 0 are the north-west corner of the square around home."""
    cell, m = near.cell, w.maps
    rows, cols = s['head'].shape
    n = round(REACH/cell)
    top, left = round(s['zero'][1]/cell)-n+j*(SIDE-1), round(s['zero'][0]/cell)-n+k*(SIDE-1)
    r, c = np.arange(top-SPARE, top+SIDE+SPARE), np.arange(left-SPARE, left+SIDE+SPARE)
    # Past the east and west edges the land is its own mirror image. North and
    # south there is only sea.
    fold = lambda i, size: size-1-np.abs(size-1-np.abs(i))
    r_, c_ = np.clip(r, 0, rows-1), fold(c, cols)
    at = np.ix_(r_, c_)
    code = s['code'][at]
    if (code == 255).all():
        return None
    west, south, wide = near.frame
    size = len(r)*cell
    zoom(west+c[0]*cell, south+rows*cell-(r[-1]+1)*cell, size, size)
    fine, broad = np.s_[SPARE:-SPARE, SPARE:-SPARE], np.s_[SPARE:-SPARE:2, SPARE:-SPARE:2]
    head = s['head'][at]
    # 20 m nodes sit on every second 10 m node, between the cells of `w`.
    r20, c20 = (r[SPARE:-SPARE:2]-.5)/2, (c[SPARE:-SPARE:2]-.5)/2
    cut = [np.arange(int(np.floor(x[0]))-8, int(np.floor(x[-1]))+10) for x in (r20, c20)]
    half = np.ix_(np.clip(cut[0], 0, m['ice'].shape[0]-1), fold(cut[1], m['ice'].shape[1]))
    where = np.meshgrid(r20-cut[0][0], c20-cut[1][0], indexing='ij')
    pick = lambda a, order=1: nd.map_coordinates(np.asarray(a, 'f'), where, order=order, mode='nearest')
    lift = lambda name: m[name][half]
    cover = {name: pick(m['cover'][i][half]) for i, name in enumerate(life.NAMES)}
    sea = s['sea'][at]
    gap = np.full(sea.shape, 1e4) if not sea.any() else nd.distance_transform_edt(~sea)-nd.distance_transform_edt(sea)
    gap = nd.gaussian_filter((gap-np.sign(gap)/2).astype('f')*cell, .8)
    shore = np.clip(np.rint(gap[broad]*10), -3000, 3000).astype('<i2')
    area = s['total'][at]*SECOND/.6/400.  # as cells of 20 m under ordinary rain
    pits = np.argmax(np.stack([np.roll(area, (-i, -j), (0, 1)) for i in (-1, 0, 1) for j in (-1, 0, 1)]), 0)
    rr, cc = np.indices(area.shape)
    rr, cc = np.clip(rr+pits//3-1, 0, len(r)-1), np.clip(cc+pits % 3-1, 0, len(c)-1)
    to = s['receiver'][at][rr, cc]
    dz, dx = to//cols-r_[rr], (to % cols-c_[cc])*np.where((c < 0) | (c >= cols), -1, 1)[cc]
    turn = np.rint(np.arctan2(dz, dx)/(np.pi/4)).astype(int) & 7
    flow = (np.minimum(31, np.floor(2*np.log2(np.maximum(1, area[rr, cc])))).astype('u1') << 3) | turn.astype('u1')
    glacier = np.rint(ramp(3, 22, pick(lift('ice')))*255).astype('u1')
    wetness, frozen, slope = pick(lift('wetness')), pick(lift('frozen')), pick(lift('slope'))
    near_river = ramp(9, 2.5, pick(lift('over')))*ramp(3e6, 6e7, pick(nd.maximum_filter(lift('flow'), 7)))
    sunny = ramp(.02, .2, pick(lift('sun')))*ramp(.45, .2, wetness)
    gravel = bars(cell, near.seed, s['thread'][at], head, code, s['ice'][at] > 0)[broad]
    clean = 1-np.clip(gravel*1.2, 0, 1)
    birch = cover['birch']*clean
    total = np.clip(sum(cover.values()), 0, 1)*clean
    trees = [cover['black_spruce']*clean, (cover['white_spruce']+cover['rainforest'])*clean,
             birch*(1-near_river)*(1-.75*sunny), birch*(1-near_river)*.75*sunny, birch*near_river]
    # A tree or two in a square kilometre is only a stray in the arithmetic.
    trees = [t*ramp(.015, .06, sum(trees)) for t in trees]
    canopy = np.clip(sum(trees), 0, 1)
    bare = np.maximum(np.clip(1-total*1.25, 0, 1), gravel)*(glacier < 90)
    fields = [*trees, cover['willow']*clean, cover['alder']*clean, cover['heath']*.35*clean, np.clip(cover['tussock']+cover['sedge'], 0, 1)*clean,
              cover['heath']*.65*clean, bare, canopy, np.clip(.12+.62*wetness, 0, 1), wetness, np.clip(pick(lift('soil'))/1.6, 0, 1), frozen]
    nib = [np.rint(np.sqrt(np.clip(f, 0, 1))*15).astype('u1') for f in fields]
    habitat = [a | (b << 4) for a, b in zip(nib[::2], nib[1::2])]+[np.minimum(255, pick(lift('burnt'), 0)).astype('u1')]
    snow = ramp(-6.5, -10.5, pick(lift('mean'))+pick(lift('swing'))*.35+2*pick(lift('sun')))*ramp(1.15, .55, slope)
    silt = np.clip(gravel+.5*ramp(3, 14, pick(lift('till')))*ramp(.3, .08, slope)*(1-canopy), 0, 1)
    planes = [flow[broad], glacier, *habitat, *(np.rint(p*255).astype('u1') for p in (silt, snow))]
    return gzip.compress(wrung(head[fine])+code[fine].tobytes()+wrung(shore.view('<u2'))+b''.join(p.tobytes() for p in planes), 9, mtime=0)


def tiles(near, s, w, public, wanted):
    """Write every square that has land. Returns their [row, column]."""
    def one(i):
        blob = tile(near, s, w, *wanted[i])
        if blob:
            (public/f'{wanted[i][0]}_{wanted[i][1]}.bin').write_bytes(blob)
        return len(blob or b'')
    sizes = each(one, len(wanted))
    zoom()
    say(f'{sum(map(bool, sizes))} squares, {sum(sizes)/1e6:.1f} MB')
    return [at for at, size in zip(wanted, sizes) if size]


def chart(big, lakes, canopy, ice, public):
    """The whole map at 200 m: ground or water, lakes, forest and ice."""
    tall = np.rint((np.clip(big, -999, 5500)+1000)*10).astype('<u2')
    tall[:, 1:] = np.diff(tall, axis=1)
    raw = b''.join(p.tobytes() for p in ((tall & 255).astype('u1'), (tall >> 8).astype('u1'), np.clip(np.rint(lakes*10), 0, 250).astype('u1'),
                                         np.rint(canopy*255).astype('u1'), np.rint(ramp(4, 25, ice)*255).astype('u1')))
    (public/'chart.bin').write_bytes(gzip.compress(raw, 9, mtime=0))


def horizon(big, public):
    """The same ground at 100 m, for the ranges seen from afar."""
    (public/'far.bin').write_bytes(gzip.compress(wrung(np.rint((np.clip(big, -999, 5500)+1000)*10).astype('<u2')), 9, mtime=0))


def write(world, near, s, w, public, sheet, wanted, broad):
    """Pack the whole map, the roads and the list of what stands about home."""
    cell = near.cell
    west, south, wide = near.frame
    ox, oz = s['zero']
    home_east, home_north = west+ox, south+wide-oz
    row, col = round(oz/cell), round(ox/cell)
    n = round(REACH/cell)
    side, bed = ways.plane(s, np.arange(row-n, row+n+1, 2), np.arange(col-n, col+n+1, 2), cell)
    (public/'ways.bin').write_bytes(gzip.compress(side.tobytes()+bed.tobytes(), 9, mtime=0))
    chart(*broad, public)
    place = lambda b: dict({k: round(v, 2) for k, v in b.items()}, x=round(b['x']-ox, 1), z=round(b['z']-oz, 1))
    trails = [dict(kind=t['kind'], ends=t['ends'], km=round(t['km'], 1),
                   line=[[round(c*cell-ox), round(r*cell-oz)] for r, c in [*t['line'][:-1:8], t['line'][-1]]]) for t in s['ways']]
    strips = [dict(t, x=round(t['x']-ox), z=round(t['z']-oz)) for t in s['strips']]
    rows, cols = world.shape
    # What the simulation settled. towns.ts gives each its streets.
    settled = []
    for p in world.places:
        x, z = (p['col']+.5)*world.cell-home_east, home_north-HEIGHT+(p['row']+.5)*world.cell
        settled.append(dict(name=p['name'], kind=p['kind'], people=int(p['people']), x=round(x), z=round(z)))
    (public/'towns.bin').write_bytes(gzip.compress(b'[]', 9, mtime=0))
    sheet.write_text(json.dumps(dict(
        map=dict(cols=cols, rows=rows, cell=world.cell, west=round(-home_east), north=round(home_north-HEIGHT)),
        tiles=[f'{j}_{k}' for j, k in wanted],
        strips=strips, outposts=[], roads=[], falls=s['falls'], sites=sites(near, s, w), bridges=[place(b) for b in s['bridges']], places=settled), indent=1)+'\n')
    (sheet.parent/'ways.json').write_text(json.dumps(trails, separators=(',', ':'))+'\n')


def sites(near, s, w):
    """Quiet ground for the wrecks and the old survey camp."""
    cell = near.cell
    head, code = s['head'].astype('f')*.1, s['code']
    slope = nd.maximum_filter(np.hypot(*np.gradient(nd.gaussian_filter(head, 1), cell)), 5)
    r, c = np.indices(head.shape, dtype='f')
    x, z = c*cell-s['zero'][0], r*cell-s['zero'][1]
    away = np.hypot(x, z)
    clear = (s['pads'] > 750) & (s.get('way', 99) > 40) & (np.maximum(np.abs(x), np.abs(z)) < REACH-1500)
    for strip in s['strips']:
        _, across, along = distance(head.shape, cell, strip)
        clear &= ~((across < 120) & (np.abs(along) < strip['length']/2+700))
    dry = nd.distance_transform_edt(code == 0)*cell
    trees = np.clip(w.maps['cover'][:4].sum(0), 0, 1).repeat(2, 0).repeat(2, 1)
    forest = np.zeros(head.shape, 'f')
    forest[:trees.shape[0], :trees.shape[1]] = trees

    def best(score):
        i = int(np.argmax(np.where(clear, score, -1e9)))
        a, b = divmod(i, head.shape[1])
        clear[max(0, a-60):a+60, max(0, b-60):b+60] = False
        return a, b

    def spot(at, da=0., db=0.):
        return dict(x=round(float(x[at])+db, 1), z=round(float(z[at])+da, 1))
    level = ramp(.12, .02, slope)
    # The wreck needs a level bed under still water and a shore to see it from.
    bed = head-np.where((code > 0) & (code <= 220), code*.1, 0)
    level_bed = ramp(1.4, .4, nd.maximum_filter(bed, 5)-nd.minimum_filter(bed, 5))
    beach = nd.binary_erosion((code == 0) & (slope < .3), iterations=2)
    calm = (nd.minimum_filter(((code > 16) & (code < 60)).astype('u1'), 5) > 0)*level_bed*ramp(210, 110, nd.distance_transform_edt(~beach)*cell)
    # Gear lies where the next flood will reach it: a low bank beside a stream.
    river = (code > 224) & (code < 255)
    low = np.full(head.shape, 9., 'f')
    side = np.zeros(head.shape, 'u1')
    for k, (da, db) in enumerate(((0, 1), (0, -1), (1, 0), (-1, 0))):
        rise = np.where(np.roll(river, (-da, -db), (0, 1)), head-np.roll(head, (-da, -db), (0, 1)), 9.)
        side = np.where(np.abs(rise-.1) < np.abs(low-.1), k, side)
        low = np.where(np.abs(rise-.1) < np.abs(low-.1), rise, low)
    bank = best((code == 0)*ramp(.5, .1, np.abs(low-.1))*ramp(.12, .03, slope)*ramp(1200, 3000, away)*ramp(16000, 6000, away))
    da, db = ((0, 1), (0, -1), (1, 0), (-1, 0))[side[bank]]
    return dict(
        woods=spot(best(level*forest*(dry > 60)*ramp(900, 1800, away)*ramp(9000, 3000, away))),
        lake=spot(best(calm*ramp(2000, 5000, away)*ramp(24000, 9000, away)*(1+ramp(100, 600, head)))),
        bench=spot(best(level*ramp(.05, .3, nd.uniform_filter(forest, 13))*(dry > 60)*ramp(150, 420, head)*ramp(19000, 12000, away)*(s['ice'] <= 0))),
        bank=spot(bank, da*2., db*2.))


def laid_back(world, near, s):
    """The close-up in the whole map, easing out over its margin."""
    zoom()
    west, south, wide = near.frame
    cell, coarse = near.cell, world.cell
    big = world.h+world.maps['ice']*(world.maps['ice'] > 5)
    lakes = world.maps['lake']
    east, north = np.broadcast_arrays(*axes(coarse))
    x, y = (east*1000-west)/cell-.5, (south+wide-north*1000)/cell-.5
    inside = (x > 0) & (x < s['h'].shape[1]-1) & (y > 0) & (y < s['h'].shape[0]-1)
    soft = blur(np.where(s['sea'], s['h'], s['head']*.1), coarse/cell*.4)
    part = nd.map_coordinates(soft, [y[inside], x[inside]], order=1)
    x0, y0 = x[inside]-s['zero'][0]/cell, y[inside]-s['zero'][1]/cell
    ease = ramp(PAD-1300, 200, np.maximum(0, np.maximum(np.abs(x0), np.abs(y0))*cell-REACH))
    big[inside] += (part-big[inside])*ease
    lakes = np.where(inside, 0, lakes)
    return np.where(lakes > 0, big+lakes, big), lakes, np.clip(world.maps['cover'][:4].sum(0), 0, 1), world.maps['ice']


if __name__ == '__main__':
    ask = argparse.ArgumentParser()
    ask.add_argument('world'); ask.add_argument('near')
    ask.add_argument('--public', default='public/worldsim'); ask.add_argument('--sheet', default='src/survey.json')
    args = ask.parse_args()
    world, crust = load(args.world)
    near, _ = load(args.near)
    west, south, wide = near.frame
    zoom(west, south, wide, wide)
    s = ways.lay(near, flood(near, seek(world, crust, near, survey(world, crust, near))))
    w = plants(world, crust, near, s)
    s['falls'] = waterfalls(near, s)
    public = Path(args.public)
    public.mkdir(parents=True, exist_ok=True)
    wanted = tiles(near, s, w, public, [(j, k) for j in range(5) for k in range(5)])
    broad = laid_back(world, near, s)
    horizon(resample(broad[0], tuple(2*n for n in world.shape)), public)
    write(world, near, s, w, public, Path(args.sheet), wanted, broad)
