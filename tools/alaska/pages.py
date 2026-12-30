"""Cut the world into pages the game can stream. See src/pages/README.md.

    python tools/alaska/pages.py world public/worldsim src/survey.json OUT [--box WEST NORTH EAST SOUTH] [--workers 8]
    python tools/alaska/pages.py synthetic OUT [--pages 2]
    python tools/alaska/pages.py check OUT
    python tools/alaska/pages.py test

Every node of every level is one pure function of its place on a single 16 m
lattice through home. That is what makes neighbours agree exactly on the nodes
they share, and a coarse page agree with the fine one under it. Needs numpy.
"""
import argparse, base64, gzip, hashlib, json, multiprocessing, struct, tempfile, zlib
from collections import defaultdict
from pathlib import Path
import numpy as np

VERSION = 1
CELL, CELLS, BORDER, LEVELS = 16, 256, 4, 3
NODES = CELLS+2*BORDER+1
COARSE = 4  # the whole map, at 16 << 4 = 256 m
FLOOR, STEP = 1000., .1  # heights count decimetres up from 1000 m below the sea
LIMIT = STEP/2+1e-9  # no stored node is further than this from the bake
HEAD = struct.Struct('<4sHH8sBBHiiHHIIHHff')  # 52 bytes, then 8 spare and the checksum
FINE, BROAD = ('water',), ('flow', 'glacier', *(f'habitat{k}' for k in range(9)), 'gravel', 'snow')


def smooth(lo, hi, x):
    t = np.clip((x-lo)/(hi-lo), 0, 1)
    return t*t*(3-2*t)


def lattice(left, top, cols, rows, step):
    """Metres east and south of home at each node, as a row and a column."""
    return (left+np.arange(cols))[None]*float(step), (top+np.arange(rows))[:, None]*float(step)


class Shipped:
    """The world the game ships: 10 m around home, 200 m beyond."""
    REACH, SIDE, WIDE = 22_000, 4401, 2201

    def __init__(self, folder, sheet):
        folder, self.map = Path(folder), json.loads(Path(sheet).read_text())['map']
        stamp = hashlib.sha256(json.dumps(self.map, sort_keys=True).encode())

        def read(name):
            raw = gzip.decompress((folder/f'{name}.bin').read_bytes())
            stamp.update(raw)
            return np.frombuffer(raw, 'u1')
        m = self.map
        self.box = m['west'], m['north'], m['west']+m['cols']*m['cell'], m['north']+m['rows']*m['cell']
        chart = read('chart').reshape(5, m['rows'], m['cols'])
        self.tall = np.cumsum(chart[0].astype('u4')+(chart[1].astype('u4') << 8), 1, dtype='u4').astype('u2')*.1-FLOOR
        self.lake, self.canopy, self.far_ice = (chart[k].astype('f8') for k in (2, 3, 4))
        n, w = self.SIDE, self.WIDE
        self.head, self.code = np.zeros((n, n), 'u2'), np.zeros((n, n), 'u1')
        self.broad = np.zeros((15, w, w), 'u1')  # flow, glacier, shore low and high, nine of plants, gravel, snow
        for j in range(5):
            for k in range(5):
                raw = read(f'{j}-{k}')
                a, b = raw[:3*881*881].reshape(3, 881, 881), raw[3*881*881:].reshape(13, 441, 441)
                t = np.s_[880*j:880*j+881, 880*k:880*k+881]
                self.head[t] = np.cumsum(a[0].astype('u4')+(a[1].astype('u4') << 8), 1, dtype='u4').astype('u2')
                self.code[t] = a[2]
                self.broad[:13, 440*j:440*j+441, 440*k:440*k+441] = b
        self.broad[13:] = read('surface').reshape(2, w, w)
        self.shore = (self.broad[2].astype('u2') | (self.broad[3].astype('u2') << 8)).view('i2')
        self.id = stamp.digest()

    def far(self, a, x, z, cubic=False):
        """The 200 m map between its cell centres, as farHeight and far do in worldsim.ts."""
        m, (rows, cols) = self.map, a.shape
        u = np.clip((x[0]-m['west'])/m['cell']-.5, 0, cols-1.001)
        v = np.clip((z[:, 0]-m['north'])/m['cell']-.5, 0, rows-1.001)

        def along(b, u, n):
            i = np.floor(u).astype(int)
            t = u-i
            if not cubic:
                return b[:, i]*(1-t)+b[:, i+1]*t
            p, q, r, s = b[:, np.maximum(0, i-1)], b[:, i], b[:, np.minimum(n-1, i+1)], b[:, np.minimum(n-1, i+2)]
            return q+.5*t*(r-p+t*(2*p-5*q+4*r-s+t*(3*(q-r)+s-p)))
        r0, r1 = max(0, int(v.min())-2), min(rows, int(v.max())+4)
        return along(along(a[r0:r1], u, cols).T, v-r0, r1-r0).T

    def fine(self, x, z):
        # The curve dips below the deepest node beside a trench.
        h, lakes = np.maximum(-FLOOR, self.far(self.tall, x, z, True)), np.rint(self.far(self.lake, x, z))
        water = np.where(h < 0, 255, np.clip(lakes, 0, 220))
        near_x, near_z = np.flatnonzero(np.abs(x[0]) < self.REACH), np.flatnonzero(np.abs(z[:, 0]) < self.REACH)
        if not len(near_x) or not len(near_z):
            return h, water.astype('u1')
        at = np.ix_(near_z, near_x)
        x, z = x[:, near_x], z[near_z]
        u, v = (x+self.REACH)/10, (z+self.REACH)/10
        a, b = np.floor(u).astype(int), np.floor(v).astype(int)
        tx, tz = u-a, v-b
        head = self.head
        y = ((1-tz)*((1-tx)*head[b, a]+tx*head[b, a+1])+tz*((1-tx)*head[b+1, a]+tx*head[b+1, a+1]))*.1
        # A stream is one 10 m node wide, so picking the nearest node would
        # break it into puddles. Take the nearest wet one within half a cell.
        code, best = np.zeros(y.shape, 'u1'), np.full(y.shape, 9.)
        for dz in (0, -1, 1):
            for dx in (0, -1, 1):
                c, r = np.rint(u).astype(int)+dx, np.rint(v).astype(int)+dz
                c, r = np.clip(c, 0, self.SIDE-1), np.clip(r, 0, self.SIDE-1)
                off = np.maximum(np.abs(c-u), np.abs(r-v))
                here = self.code[r, c]
                take = (here > 0) & (here < 255) & (off <= .8) & (off < best)
                best = np.where(take, off, best)
                code, y = np.where(take, here, code), np.where(take, head[r, c]*.1, y)
        shore = self.close(self.shore, x, z)*.1
        sea = shore <= 0
        y, code = np.where(sea, np.maximum(-26, shore*.16), y), np.where(sea, 255, code)
        edge = self.REACH-np.maximum(np.abs(x), np.abs(z))
        t = smooth(0, 300, edge)
        h[at] += (y-h[at])*t
        water[at] = np.where(edge < 150, water[at], code)
        return h, water.astype('u1')

    def close(self, a, x, z):
        u, v = (x+self.REACH)/20, (z+self.REACH)/20
        i, j = np.minimum(self.WIDE-2, np.floor(u).astype(int)), np.minimum(self.WIDE-2, np.floor(v).astype(int))
        tx, tz = u-i, v-j
        return (1-tz)*((1-tx)*a[j, i]+tx*a[j, i+1])+tz*((1-tx)*a[j+1, i]+tx*a[j+1, i+1])

    def cover(self, x, z):
        out = {k: np.zeros((z.shape[0], x.shape[1]), 'u1') for k in BROAD}
        shore = np.rint(np.clip(self.far(self.tall, x, z, True)*7, -300, 300)*10)
        out['glacier'] = np.rint(self.far(self.far_ice, x, z)).astype('u1')
        # The 200 m map knows how much forest there is but not which trees.
        out['habitat5'] = (np.rint(np.sqrt(self.far(self.canopy, x, z)/255)*15).astype('u1') << 4)
        near_x, near_z = np.flatnonzero(np.abs(x[0]) < self.REACH), np.flatnonzero(np.abs(z[:, 0]) < self.REACH)
        if len(near_x) and len(near_z):
            at = np.ix_(near_z, near_x)
            x, z = x[:, near_x], z[near_z]
            shore[at] = np.rint(self.close(self.shore, x, z))
            for name, k in (('glacier', 1), ('gravel', 13), ('snow', 14)):
                out[name][at] = np.rint(self.close(self.broad[k], x, z)).astype('u1')
            i, j = np.rint((x+self.REACH)/20).astype(int), np.rint((z+self.REACH)/20).astype(int)
            out['flow'][at], out['habitat8'][at] = self.broad[0][j, i], self.broad[12][j, i]
            for k in range(8):
                pair = 0
                for shift in (0, 4):
                    root = ((self.broad[4+k] >> shift) & 15).astype('f8')
                    pair = pair | (np.rint(np.sqrt(self.close(root*root, x, z))).astype('u1') << shift)
                out[f'habitat{k}'][at] = pair
        out['shore'] = shore.astype('<i2')
        return out


class Synthetic:
    """A made-up coast for tests: ridges, a lake, a river, ice and deep sea.
    Plain arithmetic only, so a node never depends on what it is worked out with."""
    def __init__(self, pages=2):
        size = pages*CELLS*CELL
        self.size, self.box = size, (-size, 0, 0, size)
        self.id = hashlib.sha256(f'synthetic {VERSION} {pages}'.encode()).digest()

    @staticmethod
    def noise(x, z, wave):
        u, v = x/wave, z/wave
        i, j = np.floor(u).astype('i8'), np.floor(v).astype('i8')
        a, b = smooth(0, 1, u-i), smooth(0, 1, v-j)

        def lot(i, j):
            n = (i*374761393+j*668265263) & 0xffffffff
            n = ((n ^ (n >> 13))*1274126177) & 0xffffffff
            return (n ^ (n >> 16))/4294967295
        return (1-b)*((1-a)*lot(i, j)+a*lot(i+1, j))+b*((1-a)*lot(i, j+1)+a*lot(i+1, j+1))

    def ground(self, x, z):
        # The south-west is open sea, the north-east is mountains.
        inland = np.maximum(x+self.size*.42, self.size*.42-z)
        h, tall = np.zeros(np.broadcast(x, z).shape), 1.
        for k in range(8):
            h += tall*(1-np.abs(2*self.noise(x, z, 3100/2**k)-1))
            tall *= .48
        land = smooth(0, self.size*.5, inland)
        h = np.where(inland > 0, inland*.004+land*1900*np.maximum(0, h-.7), np.maximum(-400, inland*.16))
        wet = np.sqrt((x+self.size*.2)**2+(z-self.size*.3)**2)/900
        return 120+(h-120)*smooth(1, 1.6, wet), inland, wet

    def fine(self, x, z):
        h, inland, wet = self.ground(x, z)
        lake = wet < 1
        water = np.where(lake, np.clip(np.rint(180*(1-wet)), 1, 220), np.where(inland <= 0, 255, 0))
        river = (np.abs(x+self.size*.2+(z-self.size*.3)*.3) <= 16) & (z < self.size*.3) & (inland > 0) & ~lake
        return h, np.where(river, 235, water).astype('u1')

    def cover(self, x, z):
        h, inland, _ = self.ground(x, z)
        byte = lambda a: np.rint(np.clip(a, 0, 1)*255).astype('u1')
        nib = lambda a: np.rint(np.sqrt(np.clip(a, 0, 1))*15).astype('u1')
        wood = smooth(700, 300, h)*(inland > 0)*self.noise(x, z, 700)
        out = {k: np.zeros(h.shape, 'u1') for k in BROAD}
        out['shore'] = np.rint(np.clip(inland, -300, 300)*10).astype('<i2')
        out['flow'] = np.full(h.shape, (9 << 3) | 2, 'u1')
        out['glacier'], out['snow'], out['gravel'] = byte(smooth(1100, 1500, h)), byte(smooth(800, 1300, h)), byte(smooth(60, 5, h)*(inland > 0))
        out['habitat0'] = nib(wood*.7) | (nib(wood*.3) << 4)
        out['habitat5'] = nib(smooth(600, 1200, h)) | (nib(wood) << 4)
        out['habitat8'] = np.full(h.shape, 90, 'u1')
        return out


def predict(a):
    """Each value less what the plane through its neighbours expects."""
    d = a.astype('<u2')
    d[1:] -= a[:-1].astype('<u2')
    d[:, 1:] -= d[:, :-1].copy()
    return d


def pack(source, world, level, col, row, left, top, cols, rows, off=0.):
    """One sheet of nodes as the bytes of a file, and its height codes."""
    step = CELL << level
    x, z = lattice(left, top, cols, rows, step)
    h, water = source.fine(x, z)
    code = np.rint((h+FLOOR)/STEP)
    assert code.min() >= 0 and code.max() <= 65535, f'height out of range: {h.min():.0f} to {h.max():.0f} m'
    worst = float(np.abs(code*STEP-FLOOR-h).max())
    assert worst <= LIMIT, f'height off by {worst} m'
    code = code.astype('<u2')
    c = source.cover(x[:, ::2], z[::2])
    split = lambda d: [(d & 255).astype('u1'), (d >> 8).astype('u1')]
    planes = [*split(predict(code)), *split(predict(c['shore'].view('<u2'))), water, *(c[k] for k in BROAD)]
    raw = b''.join(p.tobytes() for p in planes)
    body = gzip.compress(raw, 7, mtime=0)
    head = HEAD.pack(b'GGPG', VERSION, 64, world, level, 0, 0, col, row, cols, rows, len(raw), len(body),
                     int(code.min()), int(code.max()), worst, off)+bytes(8)
    return head+struct.pack('<I', zlib.crc32(body, zlib.crc32(head)))+body, code, water, c['shore']


def unpack(blob):
    """Read a file back the way the game does. Raises if a byte is wrong."""
    magic, version, size, world, level, _, _, col, row, cols, rows, raw, body, low, high, worst, off = HEAD.unpack_from(blob)
    if magic != b'GGPG' or version != VERSION or len(blob) != size+body:
        raise ValueError('not a page')
    if zlib.crc32(blob[64:], zlib.crc32(blob[:60])) != struct.unpack_from('<I', blob, 60)[0]:
        raise ValueError('damaged page')
    data = np.frombuffer(gzip.decompress(blob[64:]), 'u1')
    assert len(data) == raw
    n, wide = cols*rows, (cols+1)//2*((rows+1)//2)
    d = data[:n].astype('u2') | (data[n:2*n].astype('u2') << 8)
    code = np.cumsum(np.cumsum(d.reshape(rows, cols), 0, dtype='u2'), 1, dtype='u2')
    rest = data[2*n+2*wide:]
    return dict(world=world, level=level, col=col, row=row, code=code, off=off, water=rest[:n].reshape(rows, cols),
                broad=rest[n:].reshape(-1, (rows+1)//2, (cols+1)//2))


def miss(source, col, row, cells, level):
    """Furthest a coarser sheet strays from the 16 m nodes it stands in for."""
    k = 1 << level
    grid = lambda left, top, n, step: np.rint((source.fine(*lattice(left, top, n, n, step))[0]+FLOOR)/STEP)*STEP
    true = grid(col*cells*k, row*cells*k, cells*k+1, CELL)
    few = grid(col*cells, row*cells, cells+1, CELL*k)
    at = np.arange(cells*k+1)/k
    i = np.minimum(cells-1, at.astype(int))
    t = at-i
    part = few[:, i]*(1-t)+few[:, i+1]*t
    t = t[:, None]
    return float(np.abs(part[i]*(1-t)+part[i+1]*t-true).max())


def cut(job):
    """Write one page. Returns its size and error, or nothing for open sea."""
    source, folder, level, c, r = LAND[0], *job
    blob, code, water, shore = pack(source, source.id[:8], level, c, r, c*CELLS-BORDER, r*CELLS-BORDER, NODES, NODES,
                                    miss(source, c, r, CELLS, level) if level else 0.)
    # Open sea far from any shore needs no detail. The game draws nothing
    # below -26 m.
    if (water == 255).all() and (shore == -3000).all() and code.max()*STEP-FLOOR <= -26:
        return
    (folder/f'{c}_{r}.page').write_bytes(blob)
    return len(blob), HEAD.unpack_from(blob)[-1]


LAND = []  # the source, where forked workers find it without a copy


def write(source, out, box=None, workers=1):
    LAND[:] = [source]
    if workers > 1:
        with multiprocessing.get_context('fork').Pool(workers) as pool:
            return lay(source, out, box, lambda jobs: pool.imap(cut, jobs, 4))
    return lay(source, out, box, lambda jobs: map(cut, jobs))


def lay(source, out, box, run):
    out, world, name = Path(out), source.id[:8], source.id[:8].hex()
    west, north, east, south = source.box
    use = box or source.box
    totals, sheets = [], []
    for level in range(LEVELS):
        size = (CELL << level)*CELLS
        c0, r0 = int(np.floor(west/size)), int(np.floor(north/size))
        cols, rows = int(np.ceil(east/size))-c0, int(np.ceil(south/size))-r0
        have = np.zeros((rows, cols), bool)
        folder = out/name/str(level)
        folder.mkdir(parents=True, exist_ok=True)
        jobs = [(folder, level, c, r) for r in range(r0, r0+rows) for c in range(c0, c0+cols)
                if (c+1)*size > use[0] and c*size < use[2] and (r+1)*size > use[1] and r*size < use[3]]
        made = [(job, got) for job, got in zip(jobs, run(jobs)) if got]
        for (_, _, c, r), _ in made:
            have[r-r0, c-c0] = True
        sheets.append(dict(col=c0, row=r0, cols=cols, rows=rows,
                           have=base64.b64encode(np.packbits(have, bitorder='little').tobytes()).decode()))
        totals.append(dict(level=level, pages=len(made), bytes=sum(got[0] for _, got in made), error=round(max((got[1] for _, got in made), default=0.), 2)))
    # The whole map, always loaded. An even first node keeps its plants on the
    # same lattice as everyone else's.
    step = CELL << COARSE
    left, top = int(np.floor(west/step/2))*2, int(np.floor(north/step/2))*2
    cols, rows = int(np.ceil(east/step/2))*2-left+1, int(np.ceil(south/step/2))*2-top+1
    blob = pack(source, world, COARSE, left, top, left, top, cols, rows)[0]
    (out/name/'coarse.page').write_bytes(blob)
    totals.append(dict(level=COARSE, pages=1, bytes=len(blob)))
    # Last, so a half-written world is never opened.
    (out/'world.json').write_text(json.dumps(dict(
        version=VERSION, id=name, cell=CELL, box=source.box, coarse=dict(col=left, row=top, cols=cols, rows=rows), levels=sheets), indent=1)+'\n')
    return totals


def check(out):
    """Read every page back. Shared nodes must agree, sideways and between levels."""
    out = Path(out)
    sheet = json.loads((out/'world.json').read_text())
    seen, fine = defaultdict(dict), {}
    for level in range(LEVELS):
        pages = seen[level]
        for file in sorted((out/sheet['id']/str(level)).glob('*.page')):
            p = unpack(file.read_bytes())
            assert p['world'].hex() == sheet['id'] and p['level'] == level and file.stem == f"{p['col']}_{p['row']}", file
            # Only the strips neighbours share are kept, so a whole world fits in memory.
            n, k = CELLS, 2*BORDER+1
            for plane, half in ((p['code'], 1), (p['water'], 1), *((b, 2) for b in p['broad'])):
                m, w = n//half, 2*(BORDER//half)+1
                pages.setdefault((p['col'], p['row']), []).append(
                    [plane[:, :w].copy(), plane[:, m:m+w].copy(), plane[:w].copy(), plane[m:m+w].copy()])
            inner = p['code'][BORDER:-BORDER, BORDER:-BORDER]
            if level:
                for dz in (0, 1):
                    for dx in (0, 1):
                        under = fine.get((level-1, 2*p['col']+dx, 2*p['row']+dz))
                        half = np.s_[dz*n//2:dz*n//2+n//2+1, dx*n//2:dx*n//2+n//2+1]
                        assert under is None or (inner[half] == under).all(), f'{file} disagrees with the page under it'
            fine[level, p['col'], p['row']] = inner[::2, ::2].copy()
        for (c, r), planes in pages.items():
            for other, mine, theirs in (((c+1, r), 1, 0), ((c, r+1), 3, 2)):
                for a, b in zip(planes, pages.get(other, [])):
                    assert (a[mine] == b[theirs]).all(), f'level {level}: {c},{r} and {other} disagree'
        print(f'level {level}: {len(pages)} pages agree', flush=True)


def test():
    with tempfile.TemporaryDirectory() as out:
        world = Synthetic(2)
        totals = write(world, out)
        assert totals[0]['pages'] == 3, 'open sea is left out'
        check(out)
        file = next((Path(out)/world.id[:8].hex()/'0').glob('*.page'))
        blob = bytearray(file.read_bytes())
        page = unpack(bytes(blob))
        x, z = lattice(page['col']*CELLS-BORDER, page['row']*CELLS-BORDER, NODES, NODES, CELL)
        assert np.abs(page['code']*STEP-FLOOR-world.fine(x, z)[0]).max() <= LIMIT, 'read back within the limit'
        for at in (5, 20, 61, 64, len(blob)//2, len(blob)-1):
            blob[at] ^= 16
            try:
                unpack(bytes(blob))
            except ValueError:
                blob[at] ^= 16
            else:
                raise AssertionError(f'damage at byte {at} went unseen')
        # One moved height on a border must be caught.
        fine, broken = world.fine, []
        def slip(x, z):
            h, w = fine(x, z)
            if x.size == NODES and x[0, 0] == (page['col']*CELLS-BORDER)*CELL and z[0, 0] == (page['row']*CELLS-BORDER)*CELL and x[0, 1]-x[0, 0] == CELL:
                h[100, :9] += .1
                h[100, -9:] += .1
                h[:9, 100] += .1
                h[-9:, 100] += .1
                broken.append(1)
            return h, w
        world.fine = slip
        write(world, out)
        try:
            check(out)
        except AssertionError:
            assert broken
        else:
            raise AssertionError('a broken seam went unseen')
    print('ok pages')


if __name__ == '__main__':
    ask = argparse.ArgumentParser()
    do = ask.add_subparsers(dest='do', required=True)
    a = do.add_parser('world'); a.add_argument('folder'); a.add_argument('sheet'); a.add_argument('out'); a.add_argument('--box', type=float, nargs=4); a.add_argument('--workers', type=int, default=1)
    a = do.add_parser('synthetic'); a.add_argument('out'); a.add_argument('--pages', type=int, default=2)
    a = do.add_parser('check'); a.add_argument('out')
    do.add_parser('test')
    args = ask.parse_args()
    if args.do == 'test':
        test()
    elif args.do == 'check':
        check(args.out)
    else:
        source = Shipped(args.folder, args.sheet) if args.do == 'world' else Synthetic(args.pages)
        for line in write(source, args.out, getattr(args, 'box', None), getattr(args, 'workers', 1)):
            print(json.dumps(line), flush=True)
