"""The map frame, resampling and the seeded noise every layer shares.

Arrays are [row, column] with row 0 at the northern edge and column 0 at the
western edge. Distances are metres, heights are metres above today's sea and
times are years.
"""
from dataclasses import dataclass, field
import numpy as np
from scipy import ndimage as nd

WIDTH, HEIGHT = 208_000, 304_000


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
        shape = (round(HEIGHT/cell), round(WIDTH/cell))
        self.h = resample(self.h, shape)
        self.maps = {k: resample(v, shape, 1) for k, v in self.maps.items()}
        self.cell = cell
        return self


def shape_of(cell):
    return round(HEIGHT/cell), round(WIDTH/cell)


def axes(cell):
    """Kilometres east and north of the south-west corner at cell centres."""
    rows, cols = shape_of(cell)
    east = (np.arange(cols, dtype='f')+.5)*cell/1000
    north = (HEIGHT-(np.arange(rows, dtype='f')+.5)*cell)/1000
    return east[None, :], north[:, None]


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
    grid = np.meshgrid(r, c, indexing='ij')
    return nd.map_coordinates(a, grid, order=order, mode='nearest').astype('f')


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
        r = north/wave/stretch[0]+2+rng.random()
        c = east/wave/stretch[1]+2+rng.random()
        grid = np.broadcast_arrays(r, c)
        total += gain**o*nd.map_coordinates(lattice, grid, order=3, mode='reflect')
        weight += gain**(2*o)
    return total/np.sqrt(weight)*1.35
