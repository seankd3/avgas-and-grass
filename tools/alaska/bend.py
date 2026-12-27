"""Bends the finished land so that its rivers wander.

    python bend.py FROM TO SURVEY

On flat ground water has no slope to follow, and a river worked out from cell to
cell runs in long ruled lines, one of eight ways. Real ones swing about their
plain. Here the ground, the water and all that grows on it are drawn along
together by a smooth field of small shifts, so every channel keeps its valley,
its depth and its banks. Nothing moves about home, by a road, a street or a
strip, so bridges still stand over their water.

FROM is what whole.py grew, always the straight land. TO gets the bent copy.
"""
import gzip, json, sys, multiprocessing as mp
from pathlib import Path
import numpy as np
import scipy.ndimage as nd

SIDE, HALF, CELL, SQUARE, HOME = 881, 441, 10., 8800, 22000
COUNT, FEW = SIDE*SIDE, HALF*HALF
GRID = 50.   # metres between the nodes of the shifts
PAD = 48     # nodes of 10 m kept round a square, more than the longest shift
MOST = 440.
ramp = lambda a, b, x: (lambda t: t*t*(3-2*t))(np.clip((x-a)/(b-a), 0, 1))


def unwring(raw, shape):
    """Undo field.py `wrung`."""
    n = shape[0]*shape[1]
    code = np.frombuffer(raw[:n], 'u1').astype('i4') | np.frombuffer(raw[n:2*n], 'u1').astype('i4') << 8
    step = ((code >> 1) ^ -(code & 1)).reshape(shape)
    return (np.cumsum(np.cumsum(step, 1), 0) & 65535).astype('<u2')


def wring(a):
    a = np.asarray(a).view('<u2').astype('i8') if a.dtype.kind == 'i' else a.astype('i8')
    d = np.diff(a, axis=0, prepend=0)
    d = np.diff(d, axis=1, prepend=0)
    d = ((d+32768) & 65535)-32768
    code = ((d << 1) ^ (d >> 63)) & 65535
    return (code & 255).astype('u1').tobytes()+(code >> 8).astype('u1').tobytes()


class Land:
    """All squares as one lattice. Where none is stored there is open sea."""
    def __init__(self, folder, survey):
        self.folder, self.map = Path(folder), survey['map']
        at = [tuple(map(int, t.split('_'))) for t in survey['tiles']]
        self.at = at
        self.row0, self.col0 = min(r for r, _ in at)-1, min(c for _, c in at)-1
        rows, cols = max(r for r, _ in at)+2-self.row0, max(c for _, c in at)+2-self.col0
        self.shape = rows*(SIDE-1)+1, cols*(SIDE-1)+1
        wide = rows*(HALF-1)+1, cols*(HALF-1)+1
        # Metres from home to the first node.
        self.left, self.top = self.col0*SQUARE-HOME, self.row0*SQUARE-HOME
        self.head = np.zeros(self.shape, 'u2')
        self.water = np.full(self.shape, 255, 'u1')
        self.shore = np.full(wide, -3000, 'i2')
        self.planes = np.zeros((13, *wide), 'u1')
        for r, c in at:
            raw = gzip.decompress((self.folder/f'{r}_{c}.bin').read_bytes())
            a, b = (r-self.row0)*(SIDE-1), (c-self.col0)*(SIDE-1)
            fine, broad = np.s_[a:a+SIDE, b:b+SIDE], np.s_[a//2:a//2+HALF, b//2:b//2+HALF]
            self.head[fine] = unwring(raw, (SIDE, SIDE))
            self.water[fine] = np.frombuffer(raw, 'u1', COUNT, 2*COUNT).reshape(SIDE, SIDE)
            self.shore[broad] = unwring(raw[3*COUNT:], (HALF, HALF)).view('i2')
            self.planes[(slice(None), *broad)] = np.frombuffer(raw, 'u1', 13*FEW, 3*COUNT+2*FEW).reshape(13, HALF, HALF)


def shifts(land, survey, towns, seed=20261227):
    """East and south shift in metres on a grid of 50 m, and none where people have built."""
    k = int(GRID/CELL)
    shape = tuple((n-1)//k+1 for n in land.shape)
    z, x = np.meshgrid(land.top+GRID*np.arange(shape[0]), land.left+GRID*np.arange(shape[1]), indexing='ij')
    rng = np.random.default_rng(seed)
    def band(reach, size):
        s = reach/GRID
        a = rng.standard_normal(shape, 'f4')
        a = nd.gaussian_filter(a, s)-nd.gaussian_filter(a, 1.8*s)
        return a*(size/a.std())
    bands = [(420, 110), (165, 48), (62, 15)]
    east, south = (sum(band(*b) for b in bands) for _ in range(2))

    built = np.zeros(shape, bool)
    def mark(px, pz):
        i, j = np.rint((np.asarray(pz)-land.top)/GRID).astype(int), np.rint((np.asarray(px)-land.left)/GRID).astype(int)
        ok = (i >= 0) & (j >= 0) & (i < shape[0]) & (j < shape[1])
        built[i[ok], j[ok]] = True
    for road in survey['roads']:
        # x, z in turn
        mark(road[0::2], road[1::2])
    for s in survey['outposts']+survey['strips']:
        a, t = np.radians(s['degrees']), np.linspace(-.5, .5, 60)[:, None]*(s['length']+300)
        across = np.linspace(-1, 1, 5)*(s['width']/2+40)
        mark((s['x']+np.cos(a)*across-np.sin(a)*t).ravel(), (s['z']+np.sin(a)*across+np.cos(a)*t).ravel())
        mark((s['x']+np.cos(a)*across+np.sin(a)*t).ravel(), (s['z']+np.sin(a)*across-np.cos(a)*t).ravel())
    def points(v):
        if isinstance(v, dict):
            if 'x' in v and 'z' in v: yield v['x'], v['z']
            for w in v.values(): yield from points(w)
        elif isinstance(v, list):
            for w in v: yield from points(w)
    spots = np.array(list(points(towns)))
    if len(spots): mark(spots[:, 0], spots[:, 1])
    gap = nd.distance_transform_edt(~built)*GRID
    calm = ramp(90, 520, gap)*ramp(HOME+300, HOME+3300, np.maximum(np.abs(x), np.abs(z)))
    # Steep land already leads its streams about.
    ground = nd.uniform_filter(land.head[::k, ::k].astype('f4')*.1, 7)
    slope = np.hypot(*np.gradient(ground, GRID))
    calm *= .25+.75*ramp(.13, .035, nd.gaussian_filter(slope, 3))
    edge = np.minimum.reduce([z-land.top, land.top+(land.shape[0]-1)*CELL-z, x-land.left, land.left+(land.shape[1]-1)*CELL-x])
    calm *= ramp(500, 3000, edge)
    # The land must never fold over itself.
    for _ in range(12):
        e, s = east*calm, south*calm
        ez, ex = np.gradient(e, GRID)
        sz, sx = np.gradient(s, GRID)
        tight = np.minimum((1+ex)*(1+sz)-ez*sx, 1-1.15*np.hypot(np.hypot(ex, sz), np.hypot(ez, sx))+.35) < .3
        if not tight.any(): break
        calm *= 1-.3*nd.gaussian_filter(nd.maximum_filter(tight, 3).astype('f4'), 2)
    print(f'shifts: rms {np.hypot(e, s)[calm > .5].std():.0f} m, longest {np.hypot(e, s).max():.0f} m, folds {int(tight.sum())}', flush=True)
    return np.clip(e, -MOST, MOST).astype('f4'), np.clip(s, -MOST, MOST).astype('f4')


def links(field, head, water, kinds, a0, b0, a, b):
    """Where the links between neighbouring stream nodes run in the bent land:
    rows and columns within the square, the water's level and its depth."""
    stream, wet, k = kinds[2], ~kinds[0], GRID/CELL
    def moved(y, x):
        # The shifts tell where a place came from. Find where this one went.
        r, c = y+a0+0., x+b0+0.
        i, j = r.copy(), c.copy()
        for _ in range(12):
            e, s = (nd.map_coordinates(f, (i/k, j/k), order=1, mode='nearest')/CELL for f in field)
            i, j = .4*i+.6*(r-s), .4*j+.6*(c-e)
        return i-a, j-b
    for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
        rows, cols = stream.shape
        one = np.s_[:rows-dy, max(0, -dx):cols-max(0, dx)]
        two = np.s_[dy:, max(0, dx):cols-max(0, -dx)]
        y, x = np.nonzero(wet[one] & wet[two] & (stream[one] | stream[two]))
        if not len(y): continue
        x = x+max(0, -dx)
        p, q = (y, x), (y+dy, x+dx)
        (y0, x0), (y1, x1) = moved(*p), moved(*q)
        d0, d1 = (np.where(stream[at], water[at], water[to]).astype('f4') for at, to in ((p, q), (q, p)))
        for t in np.linspace(0, 1, 9):
            i, j = np.rint(y0+(y1-y0)*t).astype(int), np.rint(x0+(x1-x0)*t).astype(int)
            ok = (i >= 0) & (j >= 0) & (i < SIDE) & (j < SIDE)
            yield i[ok], j[ok], (head[p]+(head[q]-head[p])*t)[ok], (d0+(d1-d0)*t)[ok]


def bent(land, field, r, c):
    """One square of the bent land, packed."""
    a, b = (r-land.row0)*(SIDE-1), (c-land.col0)*(SIDE-1)
    k = GRID/CELL
    i, j = np.meshgrid(np.arange(a, a+SIDE), np.arange(b, b+SIDE), indexing='ij')
    e, s = (nd.map_coordinates(f, (i/k, j/k), order=1, mode='nearest')/CELL for f in field)
    still = np.hypot(e, s) < .02
    raw = (land.folder/f'{r}_{c}.bin')
    if still.all():
        return raw.read_bytes() if raw.exists() else None
    a0, b0 = max(0, a-PAD), max(0, b-PAD)
    part = np.s_[a0:a+SIDE+PAD, b0:b+SIDE+PAD]
    head, water = land.head[part].astype('f4'), land.water[part]
    v, u = np.clip(i+s-a0, 0, head.shape[0]-1.001), np.clip(j+e-b0, 0, head.shape[1]-1.001)
    if (water == 255).all():
        return None
    y, x = np.floor(v).astype(int), np.floor(u).astype(int)
    fy, fx = v-y, u-x
    corner = [(y, x, (1-fy)*(1-fx)), (y, x+1, (1-fy)*fx), (y+1, x, fy*(1-fx)), (y+1, x+1, fy*fx)]
    # Dry ground, lakes, streams and sea, each made only from its own kind, so
    # that lakes stay level and no bank sinks under its river.
    kinds = [water == 0, (water > 0) & (water <= 220), (water > 220) & (water < 255), water == 255]
    share = [sum(w*m[p, q] for p, q, w in corner) for m in kinds]
    kind = np.argmax(np.stack(share), 0)
    out, code = np.zeros(kind.shape, 'f4'), np.zeros(kind.shape, 'f4')
    for n, m in enumerate(kinds):
        here = kind == n
        if not here.any(): continue
        weight = np.maximum(share[n][here], 1e-6)
        mean = lambda f: sum(w[here]*(m*f)[p[here], q[here]] for p, q, w in corner)/weight
        out[here] = mean(head)
        if n: code[here] = mean(water.astype('f4'))
    smooth = nd.map_coordinates(head, (v, u), order=3, mode='nearest')
    dry = share[0] > .999
    # A curve through a cliff swings past both ends of it. Hold it near its corners.
    ends = np.stack([head[p, q] for p, q, _ in corner])
    low, high = ends.min(0), ends.max(0)
    room = .2*(high-low)
    out[dry] = np.clip(smooth, np.maximum(low-room, 1), high+room)[dry]
    # A stream is one node wide and would come out in pieces. Every link of it
    # is drawn again from end to end.
    for y, x, level, deep in links(field, head, water, kinds, a0, b0, a, b):
        free = (kind[y, x] == 0) | (kind[y, x] == 2) & (share[2][y, x] < .6)
        y, x = y[free], x[free]
        kind[y, x], out[y, x], code[y, x] = 2, level[free], deep[free]
    code = np.where(kind == 0, 0, np.where(kind == 1, np.clip(np.rint(code), 1, 220), np.where(kind == 2, np.clip(np.rint(code), 221, 254), 255)))
    # The sea lies at 0, and no land does.
    out = np.where(kind == 3, 0, np.maximum(out, 1))
    out, code = np.where(still, land.head[a:a+SIDE, b:b+SIDE], np.rint(out)).astype('<u2'), np.where(still, land.water[a:a+SIDE, b:b+SIDE], code).astype('u1')
    if (code == 255).all():
        return None

    # The rest is kept at every second node.
    two = np.s_[::2, ::2]
    still, e, s = still[two], e[two], s[two]
    part = np.s_[a0//2:(a+SIDE+PAD)//2+1, b0//2:(b+SIDE+PAD)//2+1]
    v, u = (i[two]+s)/2-a0//2, (j[two]+e)/2-b0//2
    linear = lambda f: nd.map_coordinates(f.astype('f4'), (v, u), order=1, mode='nearest')
    old = lambda f: f[a//2:a//2+HALF, b//2:b//2+HALF]
    shore = np.where(still, old(land.shore), np.rint(linear(land.shore[part]))).astype('<i2')
    P = land.planes
    # Runoff: of the nodes about it the one that carries most, turned with the land.
    flow = P[0][part]
    y, x = np.clip(np.floor(v).astype(int), 0, flow.shape[0]-2), np.clip(np.floor(u).astype(int), 0, flow.shape[1]-2)
    near = np.stack([flow[y+p, x+q] for p in (0, 1) for q in (0, 1)])
    far = np.stack([np.hypot(v-y-p, u-x-q) for p in (0, 1) for q in (0, 1)])
    pick = np.argmax((near >> 3)-2.*far, 0)
    run = np.take_along_axis(near, pick[None], 0)[0]
    ez, ex = np.gradient(e, 2.)
    sz, sx = np.gradient(s, 2.)
    angle = (run & 7)*np.pi/4
    p, q = np.cos(angle), np.sin(angle)
    turn = np.rint(np.arctan2((1+ex)*q-sx*p, (1+sz)*p-ez*q)/(np.pi/4)).astype(int) & 7
    planes = [np.where(still, old(P[0]), (run & 248) | turn)]
    planes.append(np.where(still, old(P[1]), np.rint(linear(P[1][part]))))
    for n in range(2, 10):
        lo, hi = (np.rint(np.sqrt(np.clip(linear(((P[n][part] >> shift) & 15).astype('f4')**2), 0, 225))).astype('u1') for shift in (0, 4))
        planes.append(np.where(still, old(P[n]), lo | hi << 4))
    planes.append(np.where(still, old(P[10]), P[10][part][np.clip(np.rint(v).astype(int), 0, flow.shape[0]-1), np.clip(np.rint(u).astype(int), 0, flow.shape[1]-1)]))
    planes += [np.where(still, old(P[n]), np.rint(linear(P[n][part]))) for n in (11, 12)]
    return gzip.compress(wring(out)+code.tobytes()+wring(shore)+b''.join(f.astype('u1').tobytes() for f in planes), 9, mtime=0)


def maps(land, field, to):
    """The same shifts for the two maps of everything."""
    m = land.map
    rows, cols = m['rows'], m['cols']
    def drawn(a, cell, order):
        z, x = np.meshgrid(m['north']+(np.arange(a.shape[0])+.5)*cell, m['west']+(np.arange(a.shape[1])+.5)*cell, indexing='ij')
        e, s = (nd.map_coordinates(f, ((z-land.top)/GRID, (x-land.left)/GRID), order=1, mode='constant') for f in field)
        i, j = np.indices(a.shape)
        moved = nd.map_coordinates(a.astype('f4'), (i+s/cell, j+e/cell), order=order, mode='nearest')
        return np.where(np.hypot(e, s) < 1, a, np.rint(moved))
    far = unwring(gzip.decompress((land.folder/'far.bin').read_bytes()), (2*rows, 2*cols))
    (to/'far.bin').write_bytes(gzip.compress(wring(np.clip(drawn(far, m['cell']/2, 3), 0, 65535).astype('<u2')), 9, mtime=0))
    raw = np.frombuffer(gzip.decompress((land.folder/'chart.bin').read_bytes()), 'u1').reshape(5, rows, cols)
    tall = np.cumsum(raw[0].astype('i8')+(raw[1].astype('i8') << 8), 1) & 65535
    tall = np.clip(drawn(tall, m['cell'], 1), 0, 65535).astype('<u2')
    tall[:, 1:] = np.diff(tall, axis=1)
    rest = [drawn(p, m['cell'], 1).astype('u1') for p in raw[2:]]
    (to/'chart.bin').write_bytes(gzip.compress(b''.join(p.tobytes() for p in ((tall & 255).astype('u1'), (tall >> 8).astype('u1'), *rest)), 9, mtime=0))


def _one(at):
    blob = bent(LAND, FIELD, *at)
    if blob: (OUT/f'{at[0]}_{at[1]}.bin').write_bytes(blob)
    return at, len(blob or b'')


if __name__ == '__main__':
    source, OUT, sheet = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    survey = json.loads(sheet.read_text())
    OUT.mkdir(parents=True, exist_ok=True)
    towns = json.loads(gzip.decompress((source/'towns.bin').read_bytes()))
    LAND = Land(source, survey)
    FIELD = shifts(LAND, survey, towns)
    only = [tuple(map(int, t.split('_'))) for t in sys.argv[4:]]
    # Land may have moved a little way out into a square of the map that had none.
    m = LAND.map
    first = lambda n: int((n+HOME)//SQUARE)
    cols, rows = (range(first(a), first(a+n*m['cell'])+1) for a, n in ((m['west'], m['cols']), (m['north'], m['rows'])))
    all_ = sorted(set(LAND.at) | {(r+i, c+j) for r, c in LAND.at for i in (-1, 0, 1) for j in (-1, 0, 1) if r+i in rows and c+j in cols})
    with mp.get_context('fork').Pool(6) as pool:
        done = pool.map(_one, only or all_, chunksize=1)
    have = {at for at, size in done if size}
    print(f'{len(have)} squares, {sum(size for _, size in done)/1e6:.1f} MB', flush=True)
    if not only:
        maps(LAND, FIELD, OUT)
        for name in ('towns', 'ways'): (OUT/f'{name}.bin').write_bytes((source/f'{name}.bin').read_bytes())
        survey['tiles'] = [f'{r}_{c}' for r, c in sorted(have)]
        sheet.write_text(json.dumps(survey, indent=1)+'\n')
