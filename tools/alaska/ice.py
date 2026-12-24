"""Glaciers: flowing ice that scours, carries and drops the land.

Ice thickens where more snow falls than melts and creeps and slides downhill
under its own weight (the shallow-ice equations, with drag from valley walls
felt over a few ice thicknesses). Its sliding bed grinds rock away in
proportion to speed. The load rides with the ice and is dropped where the ice
melts, which builds moraines, dams lakes and feeds outwash plains.
"""
import numpy as np
from numba import njit, prange
from scipy import ndimage as nd
from climate import snow_budget
from rivers import DC, DR

CREEP = .45*2*2.4e-24*(910*9.81)**3/5*3.156e7  # valley walls hold back about half
SLIDE = .025  # m/yr per (thickness x slope)^3: 35 m/yr under 100 kPa


@njit(cache=True)
def _creep(high, low, thick, across, cell, w):
    """How freely ice of one thickness crosses a face, and how fast it slides."""
    along = (high-low)/cell
    g2 = along*along+across*across
    g2 /= 1+g2
    slide = min(SLIDE*thick**3*g2, 900/(np.sqrt(g2)+3e-3))
    # No glacier here outruns 1000 m a year, surges aside.
    fluid = min(CREEP*thick**5*g2+slide*thick, 1000*thick/(np.sqrt(g2)+4e-3))
    return fluid*w, slide*np.sqrt(g2)


@njit(cache=True)
def _ease(new, old, r):
    for c in range(new.shape[1]):
        if new[r, c] > 0 and old[r, c] > 0:
            new[r, c] = old[r, c]**.8*new[r, c]**.2
        old[r, c] = new[r, c]


@njit(cache=True)
def _line(now, s, bed, budget, E, S, dt, k, rows, cols, down):
    """Solve one whole row, or column if `down`, against its neighbours."""
    n = rows if down else cols
    up, val = np.empty(n), np.empty(n)
    for i in range(n):
        r, c = (i, k) if down else (k, i)
        e = E[r, c] if c < cols-1 else 0.
        l = E[r, c-1] if c > 0 else 0.
        o = S[r, c] if r < rows-1 else 0.
        u = S[r-1, c] if r > 0 else 0.
        den = 1+e+l+o+u
        total = s[r, c]+dt*budget[r, c]
        if down:
            if c < cols-1:
                total += e*now[r, c+1]
            if c > 0:
                total += l*now[r, c-1]
            before, after = u, o
        else:
            if r < rows-1:
                total += o*now[r+1, c]
            if r > 0:
                total += u*now[r-1, c]
            before, after = l, e
        if i > 0:
            den -= before*up[i-1]
            total += before*val[i-1]
        up[i] = after/den
        val[i] = total/den
    x = 0.
    for i in range(n-1, -1, -1):
        r, c = (i, k) if down else (k, i)
        x = val[i]+(up[i]*x if i < n-1 else 0.)
        x = max(x, bed[r, c])
        now[r, c] = x


@njit(cache=True)
def _trade(E, S, give, take, r, c, rows, cols):
    """Ice offered to a cell, and ice its neighbours will accept from it."""
    x = y = 0.
    for d in range(4):
        a, b = r+DR[d], c+DC[d]
        if not (0 <= a < rows and 0 <= b < cols):
            continue
        if DR[d] == 0:
            q = E[r, c] if b > c else -E[r, b]
        else:
            q = S[r, c] if a > r else -S[a, c]
        if q > 0:
            y += q*take[a, b]
        elif q < 0:
            x -= q*give[a, b]
    return x, y


@njit(cache=True, parallel=True)
def _step(bed, H, budget, cell, dt, sea, speed, E, S, eased, souths, s, sweeps, ledger):
    """One implicit step, solved a whole line at a time, in place."""
    rows, cols = bed.shape
    w = dt/cell**2
    for r in prange(rows):
        for c in range(cols):
            s[r, c] = bed[r, c]+H[r, c]
    # Upstream thickness feeds each face, so bare ridges give no ice.
    for r in prange(rows):
        up, dn = max(r-1, 0), min(r+1, rows-1)
        for c in range(cols):
            fast = 0.
            E[r, c] = S[r, c] = 0.
            if c < cols-1:
                here, there = s[r, c], s[r, c+1]
                thick = H[r, c] if here > there else H[r, c+1]
                if thick > 0:
                    tilt = (s[dn, c]-s[up, c]+s[dn, c+1]-s[up, c+1])/(4*cell)
                    E[r, c], fast = _creep(here, there, thick, tilt, cell, w)
            if r < rows-1:
                here, there = s[r, c], s[r+1, c]
                thick = H[r, c] if here > there else H[r+1, c]
                if thick > 0:
                    lf, rt = max(c-1, 0), min(c+1, cols-1)
                    tilt = (s[r, rt]-s[r, lf]+s[r+1, rt]-s[r+1, lf])/(4*cell)
                    S[r, c], other = _creep(here, there, thick, tilt, cell, w)
                    fast = max(fast, other)
            speed[r, c] = fast if H[r, c] > 5 else 0.
    # Flow rises with the fifth power of thickness, so ease it from step to
    # step. Steady glaciers are unchanged and none can lurch back and forth.
    for r in prange(rows):
        _ease(E, eased, r)
        _ease(S, souths, r)
    now = s.copy()
    for _ in range(sweeps):
        for half in (0, 1):
            for k in prange((rows-half+1)//2):
                _line(now, s, bed, budget, E, S, dt, 2*k+half, rows, cols, False)
        for half in (0, 1):
            for k in prange((cols-half+1)//2):
                _line(now, s, bed, budget, E, S, dt, 2*k+half, rows, cols, True)
    # The solved surface says how much crosses each face. No cell may give
    # more than it holds and receives, nor rise above the ice that feeds it,
    # so what the solver leaves undone can neither make ice nor heap it up.
    crest = np.zeros((rows, cols))
    for r in prange(rows):
        for c in range(cols):
            top = s[r, c]
            for d in range(4):
                a, b = r+DR[d], c+DC[d]
                if 0 <= a < rows and 0 <= b < cols:
                    top = max(top, now[a, b])
            crest[r, c] = top-s[r, c]
    for r in prange(rows):
        for c in range(cols):
            if c < cols-1:
                E[r, c] *= now[r, c]-now[r, c+1]
            if r < rows-1:
                S[r, c] *= now[r, c]-now[r+1, c]
    give, take = np.zeros((rows, cols)), np.ones((rows, cols))
    came, out = np.zeros((rows, cols)), np.zeros((rows, cols))
    for turn in range(13):
        for r in prange(rows):
            for c in range(cols):
                came[r, c], out[r, c] = _trade(E, S, give, take, r, c, rows, cols)
        if turn == 12:
            break
        for r in prange(rows):
            for c in range(cols):
                if out[r, c] > 0:
                    give[r, c] = min(1., max(0., H[r, c]+dt*max(budget[r, c], 0.)+came[r, c]*take[r, c])/out[r, c])
        if turn < 10:
            for r in prange(rows):
                for c in range(cols):
                    if came[r, c] > 0:
                        take[r, c] = min(1., (crest[r, c]+give[r, c]*out[r, c])/came[r, c])
    made = 0.
    for r in prange(rows):
        row = 0.
        for c in range(cols):
            thick = H[r, c]+dt*max(budget[r, c], 0.)+came[r, c]*take[r, c]-give[r, c]*out[r, c]
            if thick < 0:
                row -= thick
                thick = 0.
            thick = max(0., thick+dt*min(budget[r, c], 0.))
            # Ice that floats breaks away.
            if thick < .5 or (bed[r, c] < sea and thick < (sea-bed[r, c])*1.12+5):
                thick = 0.
            H[r, c] = thick
        made += row
    ledger[0] += made
    _yield(bed, H, cell)


@njit(cache=True)
def _yield(bed, H, cell):
    """Ice pushed past its strength (about 400 kPa) gives way at once."""
    rows, cols = bed.shape
    for turn in range(2):
        for i in range(rows):
            r = i if turn == 0 else rows-1-i
            for j in range(cols):
                c = j if turn == 0 else cols-1-j
                if H[r, c] < 60:
                    continue
                for d in range(4):
                    a, b = r+DR[d], c+DC[d]
                    if not (0 <= a < rows and 0 <= b < cols):
                        continue
                    drop = bed[r, c]+H[r, c]-bed[a, b]-H[a, b]
                    if drop > 0 and H[r, c]*drop > 45*cell:
                        go = min(.22*H[r, c], .4*(drop-45*cell/H[r, c]))
                        H[r, c] -= go
                        H[a, b] += go


def flow(bed, ice, mean, swing, rain, cell, years, dt=2., sea=0., scour=None, every=100, rim=None, sweeps=4):
    """Run the glaciers. `mean` is temperature on the bed's own surface.

    Returns bed, thickness, sliding speed and the rock removed. `scour` is the
    rock's readiness to be ground, metres per metre of sliding, already scaled
    to the span of time this run stands for. `rim` is the ice beyond the edge
    of a part of the map, which comes and goes freely. Finer beds are stiffer
    and want a shorter `dt` and more `sweeps`.
    """
    bed, H = bed.astype('f8').copy(), ice.astype('f8').copy()
    first = bed.copy()
    speed, east, south, eased, souths, s, total = (np.zeros_like(bed) for _ in range(7))
    steps, counted = int(years/dt), 0
    ledger = np.zeros(1)
    for k in range(steps):
        if k % every == 0:
            snow, melt = snow_budget((mean-.0056*H).astype('f'), swing, rain)
            budget = (np.minimum(snow, 6.)-melt).astype('f8')
        if rim is not None:
            for side in (np.s_[:3], np.s_[-3:], np.s_[:, :3], np.s_[:, -3:]):
                H[side] = rim[side]
        _step(bed, H, budget, cell, dt, sea, speed, east, south, eased, souths, s, sweeps, ledger)
        if k >= steps*.35:
            total += speed
            counted += 1
        if scour is not None and k >= steps*.25 and k % 5 == 0:
            # Walls and floor share the drag over a few ice thicknesses.
            felt = nd.gaussian_filter(speed, 420/cell+.3)*(H > 15)
            # Grinding grows more slowly than speed as the bed fills with water.
            cut = np.minimum(scour*felt**.85*100**.15*dt*5, .7*dt)
            bed -= cut
            H += cut
    flow.conjured = ledger[0]/max(1., H.sum())
    return (x.astype('f') for x in (bed, H, total/max(1, counted), first-bed))


@njit(cache=True)
def carry(order, receiver, dug, ice, melt, snow, cell):
    """Take scoured rock down the ice surface and drop it where ice melts.

    Returns the till laid down and the load still aboard at each glacier's
    end, both in metres of one cell.
    """
    n = dug.size
    load, mass = np.zeros(n), np.zeros(n)
    till, out = np.zeros(n), np.zeros(n)
    d, thick, m, s = dug.ravel(), ice.ravel(), melt.ravel(), snow.ravel()
    for k in range(len(order)-1, -1, -1):
        i = order[k]
        if thick[i] <= 5:
            if load[i] > 0:
                out[i] = load[i]
            continue
        load[i] += d[i]
        mass[i] += s[i]
        lost = min(1., m[i]/max(mass[i], 1e-6)) if m[i] > 0 else 0.
        drop = load[i]*lost*.45
        till[i] += drop
        load[i] -= drop
        mass[i] = max(0., mass[i]-m[i])
        j = receiver[i]
        if j != i:
            load[j] += load[i]
            mass[j] += mass[i]
    return till.reshape(dug.shape), out.reshape(dug.shape)
