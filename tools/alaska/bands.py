"""Work on a map too big for one core or one breath.

A band is a stretch of rows. Each is worked by its own process, with a few
rows to spare on both sides, and lands in memory they all share.
"""
import mmap, multiprocessing as mp, os
import numpy as np
import world
from world import HEIGHT, WIDTH, shape_of, zoom

BIG = 60_000_000  # below this a map is worked in one go
JOBS = int(os.environ.get('BANDS', os.cpu_count() or 4))
_work = None


def shared(shape, dtype):
    """An array every process can write to. It starts at zero."""
    n = int(np.prod(shape))*np.dtype(dtype).itemsize
    return np.frombuffer(mmap.mmap(-1, max(1, n)), dtype).reshape(shape)


def _run(k):
    return _work(k)


def each(work, count, jobs=JOBS):
    """Call `work` for 0 to count-1, spread over processes that see all we hold."""
    global _work
    _work = work
    if count < 2 or jobs < 2:
        return [work(k) for k in range(count)]
    with mp.get_context('fork').Pool(min(jobs, count), maxtasksperchild=8) as pool:
        return pool.map(_run, range(count), 1)


def banded(work, shape, pad=0, dtypes=('f4',), rows=512, step=1):
    """Fill arrays of `shape` from `work(a, b)`, which returns rows a to b.

    `pad` rows on each side are asked for and thrown away. `step` keeps every
    band's first row on a multiple of it.
    """
    rows = max(step, rows//step*step)
    out = [shared(shape, t) for t in dtypes]
    def one(k):
        lo, hi = k*rows, min(shape[0], (k+1)*rows)
        a, b = max(0, (lo-pad)//step*step), min(shape[0], hi+pad)
        got = work(a, b)
        for o, g in zip(out, got if isinstance(got, tuple) else (got,)):
            o[lo:hi] = g[lo-a:hi-a]
    each(one, -(-shape[0]//rows))
    return out[0] if len(out) == 1 else out


def look(a, b, cell):
    """Point the grid functions at rows a to b of the whole map."""
    zoom(0., HEIGHT-b*cell, WIDTH, (b-a)*cell)


def local(work, *arrays, pad, dtypes=('f4',)):
    """A filter that only looks `pad` rows away, on arrays of one shape."""
    shape = arrays[0].shape
    if arrays[0].size < BIG:
        got = work(*arrays)
        return list(got) if isinstance(got, tuple) else got
    return banded(lambda a, b: work(*(x[a:b] for x in arrays)), shape, pad, dtypes)


def noise(cell, *how):
    """`world.noise`, however big the part in view."""
    shape = shape_of(cell)
    if shape[0]*shape[1] < BIG:
        return world.noise(cell, *how)
    def work(a, b):
        look(a, b, cell)
        return world.noise(cell, *how)
    out = banded(work, shape)
    zoom()
    return out
