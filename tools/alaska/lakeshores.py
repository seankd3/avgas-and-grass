"""Gives the lakes about home a shore of bays and points, and lets its streams wander.

    python lakeshores.py FROM TO SURVEY

The lakes were laid out from cell to cell, so their edges run along the rows of
the survey with square corners. Beyond home bend.py has bent all that. Here the
land stays where it is and only the waterline moves, by up to some 100 m: over
low banks into bays, and back from shoals that become points. Streams that ran in
ruled lines over flat ground swing to either side by up to some 60 m. Nothing
changes by a house, a road or a strip, nor where a stream meets a lake. Run it
once, after bend.py and before rims.py, and with TO another folder than FROM,
for each square reads its neighbours.
"""
import gzip, json, sys
from pathlib import Path
import numpy as np
import scipy.ndimage as nd
from bend import SIDE, HALF, CELL, SQUARE, HOME, COUNT, FEW, ramp, unwring, wring

SWINGS = [(270, 48), (115, 18)]
BANDS = [(330, 82), (140, 40), (57, 14)]  # reach and size in metres


def lattice(x, z, reach, seed):
    """Smooth noise about 0, up to 1 either way, the same for a place in any square."""
    u, v = .8*x/reach+.6*z/reach, .8*z/reach-.6*x/reach
    i, j = np.floor(u).astype('i8'), np.floor(v).astype('i8')
    f, g = u-i, v-j
    f, g = f*f*(3-2*f), g*g*(3-2*g)
    def dice(a, b):
        n = ((a*374761393+b*668265263+seed*1442695041) & 0xffffffff).astype('u8')
        n = ((n ^ (n >> 13))*1274126177) & 0xffffffff
        return (n ^ (n >> 16))/4294967295.
    low, high = (dice(i, j+q)*(1-f)+dice(i+1, j+q)*f for q in (0, 1))
    return 2*(low*(1-g)+high*g)-1


def ways(raw):
    """Every place on or right beside a road or trail about home, from the map the game lays them by."""
    n = 2*(HALF-1)+(HALF-1)*3+1
    gap = np.frombuffer(raw, 'u1', n*n).reshape(n, n)
    i, j = np.nonzero((gap != 255) & (np.abs(gap.astype('f4')-128)/2 < 16))
    return np.stack([j*20.-HOME, i*20.-HOME], 1)


def places(survey, towns):
    """Everything people or the survey have set at a spot."""
    out = [np.reshape(r, (-1, 2)) for r in survey['roads']]
    for s in survey['outposts']+survey['strips']:
        a, t = np.radians(s['degrees']), np.linspace(-.5, .5, 60)[:, None]*(s['length']+300)
        across = np.linspace(-1, 1, 5)*(s['width']/2+40)
        for q in (1, -1):
            out.append(np.stack([(s['x']+np.cos(a)*across-q*np.sin(a)*t).ravel(), (s['z']+np.sin(a)*across+q*np.cos(a)*t).ravel()], 1))
    def points(v):
        if isinstance(v, dict):
            if 'x' in v and 'z' in v: yield v['x'], v['z']
            for w in v.values(): yield from points(w)
        elif isinstance(v, list):
            for w in v: yield from points(w)
    out.append(np.array([*points(towns), *points(survey.get('sites', {})), *points(survey.get('falls', [])), (0., 0.)], float))
    return np.concatenate(out)


def window(folder, r, c):
    n = 3*(SIDE-1)+1
    head, water = np.zeros((n, n), 'i4'), np.full((n, n), 255, 'u1')
    for i in range(3):
        for j in range(3):
            path = folder/f'{r-1+i}_{c-1+j}.bin'
            if not path.exists(): continue
            raw = gzip.decompress(path.read_bytes())
            at = np.s_[i*(SIDE-1):i*(SIDE-1)+SIDE, j*(SIDE-1):j*(SIDE-1)+SIDE]
            head[at] = unwring(raw, (SIDE, SIDE))
            water[at] = np.frombuffer(raw, 'u1', COUNT, 2*COUNT).reshape(SIDE, SIDE)
    return head, water


def gap(free, held, left, top):
    """Metres from anything that has to stay."""
    i, j = np.rint((held[:, 1]-top)/CELL).astype(int), np.rint((held[:, 0]-left)/CELL).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < free.shape[0]) & (j < free.shape[1])
    free[i[ok], j[ok]] = False
    return nd.distance_transform_edt(free)*CELL if ok.any() else np.full(free.shape, 1e4)


def wander(head, water, r, c, held):
    """Moves the streams of the window sideways, in place. The lakes and the sea hold their ends."""
    left, top = (c-1)*SQUARE-HOME, (r-1)*SQUARE-HOME
    # Past the core nothing is seen of this square. What comes in from there still does so alike.
    a = SIDE-1-60
    core = np.s_[a:2*SIDE-1+60, a:2*SIDE-1+60]
    y, w = head[core], water[core]
    runs = (w > 220) & (w < 255)
    if not runs.any(): return False
    z, x = np.meshgrid((top+CELL*np.arange(head.shape[0]))[core[0]], (left+CELL*np.arange(head.shape[1]))[core[1]], indexing='ij')
    still = (w > 0) & ~runs
    meets = still & nd.binary_dilation(runs, np.ones((3, 3)))
    if not meets.any(): meets[0, 0] = True
    calm = ramp(60, 170, gap(np.ones(water.shape, bool), held, left, top)[core])*ramp(5, 110, nd.distance_transform_edt(~meets)*CELL)
    calm *= ramp(HOME+1500, HOME, np.maximum(np.abs(x), np.abs(z)))
    # Only where the valley floor is wide and flat. Elsewhere the ground has led it.
    rough = nd.maximum_filter(y, 9)-nd.minimum_filter(y, 9)
    calm *= ramp(110, 45, nd.gaussian_filter(rough.astype('f4'), 3))
    south, east = (calm*sum(size*lattice(x, z, far, 11*k+n+40) for k, (far, size) in enumerate(SWINGS))/CELL for n in (0, 1))
    # What would hardly move stays as it is, or every rounding would widen it, on a ford as well.
    moves = np.hypot(south, east) > .6
    south, east = south*moves, east*moves
    if not moves[runs].any(): return False
    old, code, wet = y.copy(), w.copy(), runs | still
    left_bed = runs & moves
    w[left_bed] = 0
    y[left_bed] += 4
    n, m = w.shape
    for dy, dx in ((0, 1), (1, 0), (1, 1), (1, -1)):
        one, two = np.s_[:n-dy, max(0, -dx):m-max(0, dx)], np.s_[dy:, max(0, dx):m-max(0, -dx)]
        p, q = np.nonzero(wet[one] & wet[two] & (runs[one] | runs[two]) & (moves[one] | moves[two]) & (np.abs(old[one]-old[two]) < 60))
        q = q+max(0, -dx)
        u, v = p+dy, q+dx
        d0, d1 = np.where(runs[p, q], code[p, q], code[u, v]).astype('f4'), np.where(runs[u, v], code[u, v], code[p, q]).astype('f4')
        for t in np.linspace(0, 1, 13):
            i = np.rint((p+south[p, q])*(1-t)+(u+south[u, v])*t).astype(int)
            j = np.rint((q+east[p, q])*(1-t)+(v+east[u, v])*t).astype(int)
            ok = (i >= 0) & (j >= 0) & (i < n) & (j < m)
            ok[ok] &= (w[i[ok], j[ok]] == 0)
            i, j = i[ok], j[ok]
            y[i, j] = np.rint(old[p, q]*(1-t)+old[u, v]*t)[ok]
            w[i, j] = np.clip(np.rint(d0*(1-t)+d1*t), 221, 254)[ok].astype('u1')
    # No bank lies under its stream, and a cut one slopes down to it.
    now = (w > 220) & (w < 255)
    far, by = nd.distance_transform_edt(~now, return_indices=True)
    level = y[tuple(by)]
    near = (w == 0) & (far <= 3) & (calm > 0)
    y[near] = np.clip(y, level+2, level+6+10*far*far)[near].astype('i4')
    return True


def shore(head, water, r, c, held):
    """The new water and heights of the middle square, in place."""
    left, top = (c-1)*SQUARE-HOME, (r-1)*SQUARE-HOME
    core = np.s_[SIDE-1-40:2*SIDE-1+40, SIDE-1-40:2*SIDE-1+40]
    z, x = np.meshgrid((top+CELL*np.arange(head.shape[0]))[core[0]], (left+CELL*np.arange(head.shape[1]))[core[1]], indexing='ij')
    lake = (water > 0) & (water <= 220)
    if not lake[core].any(): return False
    out, near = nd.distance_transform_edt(~lake, return_indices=True)
    inside = nd.distance_transform_edt(lake)
    out, inside, near = out[core]*CELL, inside[core]*CELL, near[(slice(None), *core)]
    y, w, lake = head[core], water[core], lake[core]
    level, deep = head[tuple(near)], water[tuple(near)]
    free = np.ones(water.shape, bool)
    i, j = np.rint((held[:, 1]-top)/CELL).astype(int), np.rint((held[:, 0]-left)/CELL).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < free.shape[0]) & (j < free.shape[1])
    free[i[ok], j[ok]] = False
    calm = ramp(25, 85, nd.distance_transform_edt(free)[core]*CELL) if ok.any() else np.ones(y.shape)
    # A stream meets the lake where it always did.
    flows = (water > 220)
    calm = calm*ramp(10, 38, nd.distance_transform_edt(~flows)[core]*CELL)
    calm *= ramp(HOME+1500, HOME, np.maximum(np.abs(x), np.abs(z)))
    # A narrow arm keeps a way through.
    reach = nd.maximum_filter(inside, 15)
    sway = calm*sum(size*lattice(x, z, far, 5*k+3) for k, (far, size) in enumerate(BANDS))
    sway = np.where(sway < 0, np.maximum(sway, -.4*reach), np.minimum(sway, 1.6*reach))
    # Into the land over a low bank, and with a shelf that deepens from its edge.
    bay = ~lake & (w == 0) & (out < sway+CELL/2) & (y-level < 35)
    # Not up to the water of another lake that lies at its own level.
    other = nd.maximum_filter(np.where(lake, y, 0), 13) != nd.minimum_filter(np.where(lake, y, 99999), 13)
    bay &= ~other
    point = lake & (inside < -sway+CELL/2)
    if not (bay.any() or point.any()): return False
    run = np.where(bay, sway-out, 0)
    w[bay] = np.clip(np.minimum(3+.06*10*run, np.maximum(3, deep)), 2, 220)[bay].astype('u1')
    y[bay] = level[bay]
    y[point] = y[point]+2+np.clip(.22*(-sway-inside)[point], 0, 9).astype('i4')
    w[point] = 0
    # The bank that now meets the water comes down to it, and none of it lies under it.
    lake = (w > 0) & (w <= 220)
    gone, by = nd.distance_transform_edt(~lake, return_indices=True)
    rise = y-y[tuple(by)]
    beach = (w == 0) & (gone <= 4) & nd.binary_dilation(bay, iterations=5)
    y[beach] = (y[tuple(by)]+np.clip(rise, 2, 4+9*gone*gone))[beach].astype('i4')
    return True


if __name__ == '__main__':
    source, to, survey = Path(sys.argv[1]), Path(sys.argv[2]), json.loads(Path(sys.argv[3]).read_text())
    held = np.concatenate([places(survey, json.loads(gzip.decompress((source/'towns.bin').read_bytes()))), ways(gzip.decompress((source/'ways.bin').read_bytes()))])
    done = 0
    for name in survey['tiles']:
        r, c = map(int, name.split('_'))
        if not (-1 <= r <= 5 and -1 <= c <= 5): continue
        head, water = window(source, r, c)
        moved = wander(head, water, r, c, held)
        if not shore(head, water, r, c, held) and not moved: continue
        mine = np.s_[SIDE-1:2*SIDE-1, SIDE-1:2*SIDE-1]
        raw = gzip.decompress((source/f'{name}.bin').read_bytes())
        old = np.frombuffer(raw, 'u1', COUNT, 2*COUNT).reshape(SIDE, SIDE)
        code = water[mine]
        if (code == old).all(): continue
        blob = wring(head[mine].astype('<u2'))+code.astype('u1').tobytes()+raw[3*COUNT:]
        assert len(blob) == len(raw)
        (to/f'{name}.bin').write_bytes(gzip.compress(blob, 9, mtime=0))
        done += 1
        print(name, f'{int(((old == 0) & (code > 0)).sum())} nodes drowned, {int(((old > 0) & (code == 0)).sum())} laid dry', flush=True)
    print(done, 'squares changed')
