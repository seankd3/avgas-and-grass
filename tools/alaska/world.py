"""The map frame, resampling and the seeded noise every layer shares.

Arrays are [row, column] with row 0 at the northern edge and column 0 at the
western edge. Distances are metres, heights are metres above today's sea and
times are years.
"""
from dataclasses import dataclass, field
import numpy as np
from scipy import ndimage as nd, sparse as sp

WIDTH, HEIGHT = 208_000, 304_000


class Frame:
    """The part of the map in view: metres from the south-west corner."""
    west = south = 0.
    width, height = WIDTH, HEIGHT


def zoom(west=0., south=0., width=WIDTH, height=HEIGHT):
    """Point every grid function at one part of the map, or back at it all."""
    Frame.west, Frame.south, Frame.width, Frame.height = west, south, width, height


@dataclass
class World:
    """State of the land. Every array in `maps` has the shape of `h`."""
    cell: float
    h: np.ndarray
    seed: int
    maps: dict = field(default_factory=dict)
    vents: list = field(default_factory=list)
    places: list = field(default_factory=list)
    ways: list = field(default_factory=list)

    @property
    def shape(self):
        return self.h.shape

    def refine(self, cell):
        """Carry the same world onto a finer grid."""
        shape = shape_of(cell)
        self.h = resample(self.h, shape)
        self.maps = {k: resample(v, shape, 1) for k, v in self.maps.items()}
        self.cell = cell
        return self


def shape_of(cell):
    return round(Frame.height/cell), round(Frame.width/cell)


def axes(cell):
    """Kilometres east and north of the south-west corner at cell centres."""
    rows, cols = shape_of(cell)
    east = ((Frame.west+(np.arange(cols)+.5)*cell)/1000).astype('f')
    north = ((Frame.south+Frame.height-(np.arange(rows)+.5)*cell)/1000).astype('f')
    return east[None, :], north[:, None]


def spread(a, r, c, order=3):
    """Interpolate `a` on every pairing of rows `r` and columns `c`."""
    a = np.asarray(a, dtype='f')
    if order == 3:
        a = nd.spline_filter(a, output='f')
    def basis(x, n):
        x = np.clip(np.asarray(x, 'f8'), 0, n-1)
        i = np.minimum(np.floor(x), max(0, n-2)).astype(int)
        t = x-i
        if order == 3:
            weights = np.stack([(1-t)**3, 3*t**3-6*t**2+4, -3*t**3+3*t**2+3*t+1, t**3], 1)/6
            at = i[:, None]+np.arange(-1, 3)
        else:
            weights, at = np.stack([1-t, t], 1), i[:, None]+np.arange(2)
        at = np.abs(at)
        at = np.where(at > n-1, 2*(n-1)-at, at)
        rows = np.repeat(np.arange(len(x)), at.shape[1])
        return sp.csr_matrix((weights.ravel().astype('f'), (rows, at.ravel())), (len(x), n))
    left = basis(r, a.shape[0])@a
    return np.asarray(basis(c, a.shape[1])@left.T).T.astype('f')


def blur(a, sigma):
    """A wide Gaussian, worked on a coarser grid where nobody can tell."""
    k = int(sigma//5)
    if k < 2:
        return nd.gaussian_filter(np.asarray(a, 'f'), sigma, mode='nearest')
    rows, cols = a.shape
    pad = np.pad(np.asarray(a, 'f'), ((0, -rows % k), (0, -cols % k)), 'edge')
    small = pad.reshape(pad.shape[0]//k, k, pad.shape[1]//k, k).mean((1, 3))
    small = nd.gaussian_filter(small, sigma/k, mode='nearest')
    return spread(small, (np.arange(rows)+.5)/k-.5, (np.arange(cols)+.5)/k-.5, 1)


def resample(a, shape, order=3):
    """Cell-centred resize. Smooths first when shrinking."""
    a = np.asarray(a, dtype='f')
    if a.shape == tuple(shape):
        return a.copy()
    ratio = a.shape[0]/shape[0], a.shape[1]/shape[1]
    if ratio[0] > 1:
        a = nd.gaussian_filter(a, ratio[0]*.42, mode='nearest')
    r = (np.arange(shape[0])+.5)*ratio[0]-.5
    c = (np.arange(shape[1])+.5)*ratio[1]-.5
    return spread(a, r, c, order)


def drape(a, cell, order=3):
    """Lay an array that covers the whole map over the part in view."""
    if (Frame.width, Frame.height) == (WIDTH, HEIGHT):
        return resample(a, shape_of(cell), order)
    a = np.asarray(a, dtype='f')
    coarse = WIDTH/a.shape[1]
    east, north = axes(cell)
    r = (HEIGHT-north[:, 0]*1000)/coarse-.5
    c = east[0]*1000/coarse-.5
    return spread(a, r, c, order)


def ramp(lo, hi, x):
    t = np.clip((x-lo)/(hi-lo), 0, 1)
    return t*t*(3-2*t)


def noise(cell, scale, seed, octaves=4, gain=.5, stretch=(1, 1)):
    """Fractal noise with unit variance. `scale` is the largest feature, km.

    The random lattice is fixed in kilometres, so each grid level sees the
    same pattern.
    """
    east, north = axes(cell)
    total = np.zeros(shape_of(cell), dtype='f')
    weight = 0.
    for o in range(octaves):
        wave = scale/2**o
        if wave*1000 < cell*1.5:
            break
        rng = np.random.default_rng([seed, o, int(scale*1000)])
        size = int(HEIGHT/1000/wave/stretch[0])+8, int(WIDTH/1000/wave/stretch[1])+8
        lattice = rng.standard_normal(size).astype('f')
        r = north[:, 0]/wave/stretch[0]+2+rng.random()
        c = east[0]/wave/stretch[1]+2+rng.random()
        total += gain**o*spread(lattice, r, c)
        weight += gain**(2*o)
    return total/np.sqrt(weight)*1.35
