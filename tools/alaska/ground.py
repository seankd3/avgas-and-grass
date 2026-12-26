"""Water in the ground, frost, soil and the lakes that thawing ice makes."""
import numpy as np
from numba import njit
from scipy import ndimage as nd
import rivers
from world import blur, noise, ramp


@njit(cache=True)
def above_water(order, receiver, wet, h, level, river):
    """Height of each cell over the stream or lake it drains to."""
    n = h.size
    foot = np.empty(n)
    hh, ll, w, s = h.ravel(), level.ravel(), river.ravel(), wet.ravel()
    for i in range(n):
        foot[i] = 0. if s[i] else ll[i]
    for k in range(len(order)):
        i = order[k]
        if not w[i] and receiver[i] != i:
            foot[i] = foot[receiver[i]]
    out = np.empty(n)
    for i in range(n):
        out[i] = max(0., hh[i]-foot[i])
    return out.reshape(h.shape)


@njit(cache=True)
def thaw_lakes(h, ready, cell, epochs, seed):
    """Ponds start in icy flats, eat their banks, and drain when they meet
    lower ground. Wind drives the longest erosion across its own path."""
    rows, cols = h.shape
    np.random.seed(seed)
    depth = np.zeros((rows, cols), np.float32)
    ice = ready.copy()
    for epoch in range(epochs):
        for _ in range(int(rows*cols*.0009)):
            r, c = np.random.randint(1, rows-1), np.random.randint(1, cols-1)
            if np.random.random() < ice[r, c]*.9:
                depth[r, c] = max(depth[r, c], .8)
        old = depth.copy()
        for r in range(1, rows-1):
            for c in range(1, cols-1):
                if old[r, c] > 0 or ice[r, c] <= 0:
                    continue
                push = .30*((old[r-1, c] > 0)+(old[r+1, c] > 0))+.11*((old[r, c-1] > 0)+(old[r, c+1] > 0))
                if np.random.random() < push*ice[r, c]*min(1., 200./cell)*.6:
                    depth[r, c] = .8
        for r in range(1, rows-1):
            for c in range(1, cols-1):
                if depth[r, c] <= 0:
                    continue
                depth[r, c] = min(3.5, depth[r, c]+.12*ice[r, c])
                ice[r, c] = max(0., ice[r, c]-.05)
                # A lower neighbour that holds no lake lets the water out.
                for d in range(4):
                    a, b = r+rivers.DR[d], c+rivers.DC[d]
                    if depth[a, b] <= 0 and h[a, b] < h[r, c]-1.6 and np.random.random() < .09:
                        depth[r, c] = 0.
                        ice[r, c] *= .25
                        break
        for r in range(rows):
            for c in range(cols):
                ice[r, c] = min(ready[r, c], ice[r, c]+.012*ready[r, c])
        # Water finds one level: an emptied cell takes its neighbours along.
        old = depth.copy()
        for r in range(1, rows-1):
            for c in range(1, cols-1):
                if old[r, c] > 0:
                    dry = 0
                    for d in range(4):
                        a, b = r+rivers.DR[d], c+rivers.DC[d]
                        dry += old[a, b] <= 0 and ice[a, b] < ready[a, b]*.3 and ready[a, b] > 0
                    if dry >= 2:
                        depth[r, c] = 0.
    return depth


def yield_of(mean, swing, rain):
    """Water that runs off after plants and sun have had theirs, m/yr."""
    loss = np.clip(.055*np.maximum(mean+swing, 0)**.9, .05, .6)
    return np.maximum(rain-np.minimum(loss, rain*.72), .03), loss


def settle(world, mean, swing, rain, kind, door=None, inflow=0., gates=None):
    """Fill `world.maps` with everything plants and people read."""
    h, cell, m = world.h, world.cell, world.maps
    ice = m['ice'] > 8
    surface = h+m['ice']
    order, receiver, length, level, wet = rivers.drain(surface, 0., .35, 5, gates)
    runoff, loss = yield_of(mean, swing, rain)
    water = (runoff*cell*cell).astype('f8')
    if door is not None:
        water[door] += inflow
    flow = rivers.gather(order, receiver, water)
    lake = np.where((level-surface > 1.2) & ~wet & ~ice, level-surface, 0)
    # Drop puddles smaller than the grid can speak for.
    tag, count = nd.label(lake > 0)
    size = np.bincount(tag.ravel())
    lake[size[tag] < max(2, 60_000/cell**2)] = 0
    dy, dx = np.gradient(nd.gaussian_filter(h, .8), cell)
    slope = np.hypot(dx, dy)
    big = flow > 2.2e7
    over = above_water(order, receiver, wet, surface, level, big | (lake > 0))
    south = dy/np.sqrt(1+slope**2)  # row grows southward, so falling south is negative
    sun = -south
    frost_t = mean+1.6*sun-.8+1.2*np.exp(-over/6)
    frozen = ramp(.4, -4.2, frost_t)
    # Rock weathers into soil, slopes shed it, valleys and wind collect it.
    till = m.get('till', np.zeros_like(h))
    silt = np.where(big, 1., 0)
    silt = blur(silt, 6000/cell)*ramp(.09, .02, slope)
    curve = nd.gaussian_laplace(h, 2.)/cell
    soil = np.exp(-(slope/.33)**2)*(1.1+.5*np.clip(curve*30, -1, 2))+np.minimum(till, 8)*.15+9*silt
    soil = np.clip(soil*ramp(-14, 0, mean+4), .02, 6)*(~ice)
    upstream = rivers.gather(order, receiver, np.full(h.shape, cell*1.))
    index = np.log(np.maximum(upstream, cell)/np.maximum(slope, .0015))
    tight = .35+.65*frozen  # frozen ground will not let water down
    wetness = ramp(8.6, 14.2, index+2.2*tight+1.5*np.log(np.clip(rain-loss*.7, .08, 3)/.5)+1.7*np.exp(-over/2.5))
    wetness *= ramp(.16, .02, slope)
    damp = .10+.20*ramp(.15, 1.2, rain)+.14*frozen*ramp(.25, .05, slope)
    wetness = np.maximum(wetness, damp)
    icy = ramp(-3.4, -7, mean)*ramp(.007, .002, nd.gaussian_filter(slope, 1.5))*ramp(130, 60, h)
    icy = icy+.32*ramp(-1, -4, mean)*ramp(.006, .002, nd.gaussian_filter(slope, 1.5))*np.exp(-over/9)
    icy = np.where(wet | (lake > 0) | big | ice, 0, np.clip(icy*(.75+.35*noise(cell, 9, world.seed+70, 2)), 0, 1))
    ponds = thaw_lakes(h.astype('f8'), icy.astype('f8'), cell, 70, 9)
    lake = np.maximum(lake, ponds)
    m.update(lake=lake.astype('f'), flow=flow.astype('f'), over=over.astype('f'), slope=slope.astype('f'),
             sun=sun.astype('f'), frozen=frozen.astype('f'), soil=soil.astype('f'), wetness=np.where(lake > 0, 1, wetness).astype('f'),
             mean=mean.astype('f'), swing=swing.astype('f'), rain=rain.astype('f'), sea=wet.astype('f'), kind=kind.astype('f'),
             runoff=runoff.astype('f'))
    m['receiver'] = receiver
    m['order'] = order
    return world
