"""Roads and trails between the fields, on the easiest ground.

A walker pays for distance, climbs, side slopes, bog and water. The cheapest
way between two fields is found at 40 m and settled at 10 m. Whatever one way
has opened up is cheaper for the next, so they join and fork as real ones do.
The bed is then cut and filled into the hill.
"""
import numpy as np
from numba import njit
from scipy import ndimage as nd
from scipy.spatial import cKDTree
from bake import say
from rivers import DC, DD, DR, _pop, _push
from world import ramp

HALF = dict(road=2.6, trail=1.1)  # half the width of the bed, metres
STEEP = dict(road=.075, trail=.13)  # the climb that doubles the cost


@njit(cache=True)
def _trek(h, toll, steep, cell, r0, c0, limit):
    """Cheapest cost in metres from one place, and the way back."""
    rows, cols = h.shape
    far = np.full(rows*cols, np.inf)
    back = np.full(rows*cols, -1, np.int64)
    room = rows*cols*3
    keys, items = np.empty(room), np.empty(room, np.int64)
    far[r0*cols+c0] = 0
    n = _push(keys, items, 0, 0., r0*cols+c0)
    while n:
        d = keys[0]
        i, n = _pop(keys, items, n)
        if d > far[i]:
            continue
        if d > limit:
            break
        r, c = divmod(i, cols)
        for k in range(8):
            a, b = r+DR[k], c+DC[k]
            if not (0 <= a < rows and 0 <= b < cols):
                continue
            run = cell*DD[k]
            climb = abs(h[a, b]-h[r, c])/run/steep
            j = a*cols+b
            t = d+run*(.5*(toll[r, c]+toll[a, b])+climb*climb)
            if t < far[j] and n < room-9:
                far[j], back[j] = t, i
                n = _push(keys, items, n, t, j)
    return far, back


def _follow(back, at, cols):
    line = []
    while at >= 0:
        line.append(divmod(int(at), cols))
        at = back[at]
    return np.array(line[::-1], 'f8')


def _toll(h, cell, code, q, ice, pads, block):
    """What each metre costs before climbing: side slope, bog, water."""
    n = tuple(v//block*block for v in h.shape)
    part = lambda a: a[:n[0], :n[1]].reshape(n[0]//block, block, n[1]//block, block)
    low = part(h).mean((1, 3)).astype('f8')
    slope = np.hypot(*np.gradient(low, cell*block))
    stream = np.where((code > 220) & (code < 255), q, 0)
    q_ = part(stream).max((1, 3))
    still = part((code == 255) | ((code > 0) & (code <= 220))).mean((1, 3))
    toll = 1+(slope/.22)**2
    metres = cell*block
    # One crossing is a day's work. Following a stream bed would be all crossings.
    toll += np.where(q_ > 0, (150+220*q_**.5+900*ramp(20, 60, q_))/metres, 0)
    toll += 1.5*nd.binary_dilation(q_ > .3, iterations=max(1, 2//block+1))
    toll += 200*(still > .15)+300*(part(ice).max((1, 3)) > 0)
    # Nobody drives across a runway, or along the edge of one.
    toll += np.where(part(pads).min((1, 3)) < 14, 60, 0)
    return low, np.where(np.isfinite(toll), toll, 1e3)


def _ends(strip):
    """Where a way meets a field: beside its near or far corner."""
    a = np.radians(strip['degrees'])
    if strip['type'] == 'base':  # off the corner of the yard
        return [(strip['x']-62, strip['z']+190+112)]
    out = []
    for along in (-1, 1):
        s, t = along*(strip['length']/2+14), strip['width']/2+16
        out.append((strip['x']+t*np.cos(a)-s*np.sin(a), strip['z']+t*np.sin(a)+s*np.cos(a)))
    return out


def lay(near, s, farthest=21000.):
    """Find the ways, cut their beds into the survey and note every crossing."""
    cell, code, q = near.cell, s['code'], s['total']
    head = s['head'].astype('f8')*.1
    cols = head.shape[1]
    low, toll = _toll(head, cell, code, q, s['ice'], s['pads'], 4)
    big, wide = cell*4, low.shape[1]
    stops = [t for t in s['strips'] if t['surface'] != 'ice']
    grid = lambda p, size: (int(np.clip(p[1]/size, 0, 1e9)), int(np.clip(p[0]/size, 0, 1e9)))
    worth = dict(base=6., village=5., mine=5., lodge=4., homestead=3., outpost=3., beach=2., sandbar=2., mountain=2.)
    kinds = lambda a, b: 'road' if min(worth.get(a['type'], 2.), worth.get(b['type'], 2.)) >= 4 or {'base', 'outpost'} == {a['type'], b['type']} else 'trail'
    pairs = []
    for i, a in enumerate(stops):
        far, _ = _trek(low, toll, STEEP['trail'], big, *grid(_ends(a)[0], big), 1e6)
        for j in range(i+1, len(stops)):
            r, c = grid(_ends(stops[j])[0], big)
            d = far[r*wide+c]
            keen = worth.get(a['type'], 2.)*worth.get(stops[j]['type'], 2.)
            if d < farthest*(1+keen/6):
                pairs.append((d/keen**.35, i, j))
    group = list(range(len(stops)))
    def find(i):
        while group[i] != i:
            i = group[i]
        return i
    used, ways = np.zeros(low.shape, bool), []
    for _, i, j in sorted(pairs):
        if find(i) == find(j):
            continue
        group[find(j)] = find(i)
        kind = kinds(stops[i], stops[j])
        best = None
        for start in _ends(stops[i]):
            far, back = _trek(low, np.where(used, .35*toll, toll), STEEP[kind], big, *grid(start, big), 1e6)
            for stop in _ends(stops[j]):
                r, c = grid(stop, big)
                if best is None or far[r*wide+c] < best[0]:
                    best = far[r*wide+c], start, stop, _follow(back, r*wide+c, wide)
        cost, start, stop, rough = best
        # Settle the line at 10 m within a corridor about the rough one.
        near_line = np.zeros(low.shape, bool)
        near_line[tuple(rough.astype(int).T)] = True
        used |= near_line
        near_line = nd.binary_dilation(near_line, iterations=4)
        r0, c0 = (np.maximum(0, rough.min(0)-6)*4).astype(int)
        r1, c1 = ((rough.max(0)+7)*4).astype(int)
        box = np.s_[r0:min(r1, near_line.shape[0]*4), c0:min(c1, wide*4)]
        fine_h, fine = _toll(nd.gaussian_filter(head[box], 1.5), cell, code[box], q[box], s['ice'][box], s['pads'][box], 1)
        fine = np.where(near_line.repeat(4, 0).repeat(4, 1)[box], fine, 1e4)
        fine = np.where(s['way'][box] < 12, .35*fine, fine) if 'way' in s else fine
        (a, b), (c, d) = grid(start, cell), grid(stop, cell)
        _, back = _trek(fine_h, fine, STEEP[kind], float(cell), a-r0, b-c0, 1e9)
        line = _follow(back, (c-r0)*fine.shape[1]+d-c0, fine.shape[1])+(r0, c0)
        # Nobody turns a wagon in ten metres.
        for size in (2, 3):
            ends = line[0].copy(), line[-1].copy()
            line = nd.gaussian_filter1d(line, size, axis=0, mode='nearest')
            line[0], line[-1] = ends
        at = np.r_[0, np.cumsum(np.hypot(*np.diff(line, axis=0).T))]*cell
        steps = np.arange(0, at[-1], 5.)
        line = np.stack([np.interp(steps, at, line[:, k]) for k in (0, 1)], 1)
        _mark(s, line, cell, head.shape)
        ways.append(dict(kind=kind, ends=(stops[i]['name'], stops[j]['name']), line=line, km=at[-1]/1000))
        say(f"{kind} from {stops[i]['name']} to {stops[j]['name']}, {at[-1]/1000:.1f} km")
    s['ways'] = ways
    s['bridges'] = _bed(near, s, head) if ways else []
    say(len(s['bridges']), 'bridges')
    return s


def _mark(s, line, cell, shape):
    """Metres to the nearest way so far, on the 10 m survey."""
    if 'way' not in s:
        s['way'] = np.full(shape, 99., 'f')
    line = line[np.all((line > 8) & (line < np.array(shape)-9), axis=1)]
    d, _ = cKDTree(line).query(_around(line, shape, 6), distance_upper_bound=9)
    r, c = _around(line, shape, 6).T.astype(int)
    s['way'][r, c] = np.minimum(s['way'][r, c], np.minimum(d*cell, 99))


def _around(line, shape, reach):
    mask = np.zeros(shape, bool)
    mask[tuple(np.rint(line).astype(int).T)] = True
    return np.argwhere(nd.binary_dilation(mask, iterations=reach)).astype('f8')


def _bed(near, s, head):
    """Cut and fill a bed across the hill, and measure the water it crosses."""
    cell, code = near.cell, s['code']
    bridges = []
    for way in s['ways']:
        line, half = way['line'], HALF[way['kind']]
        r, c = np.rint(line).astype(int).T
        wet = (code[r, c] > 220) & (code[r, c] < 255)
        z = nd.map_coordinates(head, line.T, order=1)
        dry = np.flatnonzero(~wet)
        if len(dry) < 4:
            continue
        # The bed runs level over a stream, from bank to bank.
        z = np.interp(np.arange(len(z)), dry, z[dry])
        bed = nd.gaussian_filter1d(z, 8, mode='nearest')
        way['bed'] = bed
        tag, count = nd.label(nd.binary_closing(wet, iterations=2) | wet)
        for k in range(1, count+1):
            i = np.flatnonzero(tag == k)
            a, b = max(0, i[0]-1), min(len(line)-1, i[-1]+1)
            size = float(s['total'][r[i], c[i]].max())
            span = float(np.hypot(*(line[b]-line[a])))*cell
            if size < .6 or span > 70:
                continue  # a ford, or a river too wide for logs
            mid = (line[a]+line[b])/2*cell
            bridges.append(dict(x=mid[1], z=mid[0], y=float(bed[(a+b)//2]), span=span+5, half=half,
                                heading=float(np.arctan2(line[b, 1]-line[a, 1], -(line[b, 0]-line[a, 0])))))
        cells = _around(line, head.shape, 3)
        d, i = cKDTree(line).query(cells)
        rr, cc = cells.astype(int).T
        ok = (code[rr, cc] == 0) & (s['pads'][rr, cc] > 45) & (s['ice'][rr, cc] <= 0)
        rr, cc, d, i = rr[ok], cc[ok], d[ok]*cell, i[ok]
        move = np.clip(bed[i]-head[rr, cc], -4, 3)*ramp(22, half+5, d)
        head[rr, cc] += move
    dry = (code == 0) & (s['way'] < 40)
    s['head'][dry] = np.maximum(1, np.rint(head[dry]*10)).astype('u2')
    return bridges


def plane(s, nodes_r, nodes_c, cell):
    """Two maps at 20 m: which side of the nearest way and how far, and how
    wide it is. Distance keeps its sign across the middle, so it can be blended
    between nodes and still give a crisp edge."""
    shape = len(nodes_r), len(nodes_c)
    side, bed = np.full(shape, 255, 'u1'), np.zeros(shape, 'u1')
    if not s.get('ways'):
        return side, bed
    line = np.concatenate([w['line'] for w in s['ways']])
    ahead = np.concatenate([np.gradient(w['line'], axis=0) for w in s['ways']])
    half = np.concatenate([np.full(len(w['line']), HALF[w['kind']]) for w in s['ways']])
    rr, cc = np.meshgrid(nodes_r, nodes_c, indexing='ij')
    close = np.argwhere(s['way'][np.clip(rr, 0, s['way'].shape[0]-1), np.clip(cc, 0, s['way'].shape[1]-1)] < 70)
    at = np.stack([rr[tuple(close.T)], cc[tuple(close.T)]], 1).astype('f8')
    d, i = cKDTree(line).query(at)
    off = at-line[i]
    turn = np.sign(off[:, 0]*ahead[i, 1]-off[:, 1]*ahead[i, 0])
    side[tuple(close.T)] = np.clip(np.rint(128+2*np.where(turn == 0, 1, turn)*d*cell), 1, 255)
    bed[tuple(close.T)] = np.rint(half[i]*50)
    return side, bed
