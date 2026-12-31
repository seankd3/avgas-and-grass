"""Running water: drainage, valley cutting, sediment and deltas.

Every step floods the land from the sea to find how lakes spill, then solves
the stream-power law with deposition from the mouths upward (Braun and Willett
2013; Yuan and others 2019). The solution is implicit, so a step may span tens
of thousands of years. Slopes that outgrow their rock fail into the valley.
Sediment that reaches the sea builds deltas and a shelf.
"""
import numpy as np
from numba import njit

DR = np.array([-1, 0, 1, 0, -1, -1, 1, 1])
DC = np.array([0, 1, 0, -1, 1, -1, 1, -1])
DD = np.array([1, 1, 1, 1, 2**.5, 2**.5, 2**.5, 2**.5])


@njit(cache=True)
def _push(keys, items, n, key, item):
    i = n
    while i > 0:
        p = (i-1) >> 1
        if keys[p] <= key:
            break
        keys[i], items[i] = keys[p], items[p]
        i = p
    keys[i], items[i] = key, item
    return n+1


@njit(cache=True)
def _pop(keys, items, n):
    top = items[0]
    n -= 1
    key, item = keys[n], items[n]
    i = 0
    while True:
        c = 2*i+1
        if c >= n:
            break
        if c+1 < n and keys[c+1] < keys[c]:
            c += 1
        if keys[c] >= key:
            break
        keys[i], items[i] = keys[c], items[c]
        i = c
    keys[i], items[i] = key, item
    return top, n


@njit(cache=True)
def ocean(h, sea, east=False):
    """Cells below sea level that connect to the map's sea edges. The
    eastern edge of the whole map is land, that of a part may not be."""
    rows, cols = h.shape
    wet = np.zeros((rows, cols), np.bool_)
    queue = np.empty(rows*cols, np.int32)
    n = 0
    for r in range(rows):
        for c in range(cols):
            if (r == 0 or c == 0 or r == rows-1 or (east and c == cols-1)) and h[r, c] < sea:
                wet[r, c] = True
                queue[n] = r*cols+c
                n += 1
    k = 0
    while k < n:
        r, c = divmod(queue[k], cols)
        k += 1
        for d in range(4):
            a, b = r+DR[d], c+DC[d]
            if 0 <= a < rows and 0 <= b < cols and not wet[a, b] and h[a, b] < sea:
                wet[a, b] = True
                queue[n] = a*cols+b
                n += 1
    return wet


def drain(h, sea, wander, seed, gates=None, fine='f8'):
    """Flood inward from the sea.

    Returns the land cells ordered from mouths to divides, the cell each drains
    to, the spill level and the ocean mask.
    `wander` lets a channel pick among downhill neighbours in proportion to
    their slope, which frees rivers from the eight grid directions. `gates`
    marks cells whose water leaves the map overland. `fine` is the precision
    of the spill levels, which a map of a billion cells cannot afford in full.
    """
    return _drain(np.asarray(h, fine), sea, wander, seed, gates)


@njit(cache=True)
def _drain(h, sea, wander, seed, gates):
    rows, cols = h.shape
    np.random.seed(seed)
    wet = ocean(h, sea, gates is not None)
    level = h.copy()
    done = np.zeros(rows*cols, np.uint8)
    receiver = np.empty(rows*cols, np.int32)
    for i in range(rows*cols):
        receiver[i] = i
    order = np.empty(rows*cols, np.int32)
    # Only the part the flood's edge needs is ever touched.
    keys = np.empty(rows*cols+8, h.dtype)
    items = np.empty(rows*cols+8, np.int32)
    n = m = 0
    for r in range(rows):
        for c in range(cols):
            i = r*cols+c
            if wet[r, c]:
                done[i] = 2
                continue
            rim = False
            for d in range(8):
                a, b = r+DR[d], c+DC[d]
                if 0 <= a < rows and 0 <= b < cols and wet[a, b]:
                    rim = True
                    receiver[i] = a*cols+b
                    break
            if rim or (gates is not None and gates[r, c]):
                done[i] = 1
                n = _push(keys, items, n, level[r, c], i)
    while n:
        i, n = _pop(keys, items, n)
        done[i] = 2
        order[m] = i
        m += 1
        r, c = divmod(i, cols)
        z = level[r, c]
        if h[r, c] >= z and not (gates is not None and gates[r, c]):
            best, pick, total = 0., -1, 0.
            for d in range(8):
                a, b = r+DR[d], c+DC[d]
                if not (0 <= a < rows and 0 <= b < cols):
                    continue
                j = a*cols+b
                if done[j] != 2:
                    continue
                s = (z-(sea if wet[a, b] else level[a, b]))/DD[d]
                if s <= 0:
                    continue
                if wander > 0:
                    w = s**(1/wander)
                    total += w
                    if np.random.random()*total < w:
                        pick = d
                elif s > best:
                    best, pick = s, d
            if pick >= 0:
                receiver[i] = (r+DR[pick])*cols+c+DC[pick]
        for d in range(8):
            a, b = r+DR[d], c+DC[d]
            if not (0 <= a < rows and 0 <= b < cols):
                continue
            j = a*cols+b
            if done[j]:
                continue
            done[j] = 1
            receiver[j] = i
            if level[a, b] <= z:
                level[a, b] = z+1e-4*DD[d]
            n = _push(keys, items, n, level[a, b], j)
    return order[:m].copy(), receiver, level.astype(np.float32), wet


@njit(cache=True)
def gather(order, receiver, amount):
    """Sum `amount` down the drainage tree."""
    total = amount.copy().ravel()
    for k in range(len(order)-1, -1, -1):
        i = order[k]
        j = receiver[i]
        if j != i:
            total[j] += total[i]
    return total.reshape(amount.shape)


@njit(cache=True)
def cut(h, lift, order, receiver, level, wet, flow, softness, repose,
        rain, settle, sea, cell, dt, rounds, fed):
    """One implicit erosion step. Returns new heights and sediment outflow.

    flow is discharge in m3/yr, lift the metres added this step and settle the
    share of its load a river drops for each cell of its basin (Yuan's G).
    `fed` lists sediment arriving from beyond the map, as (cell, metres of one
    cell). The precision of `flow` is the precision of the work.
    """
    # Everything is laid out from mouths to divides first, so that the sweeps
    # below run straight through memory.
    kind, m, cols = flow.dtype, len(order), h.shape[1]
    rise, old, lake, q = lift.ravel(), h.ravel(), level.ravel(), flow.ravel()
    soft, stand, sunk, wetting = softness.ravel(), repose.ravel(), wet.ravel(), rain.ravel()
    place = np.full(h.size, -1, np.int32)
    for k in range(m):
        place[order[k]] = k
    below = np.empty(m, np.int32)  # -1 is the sea, -2 a gate
    start, still, wear = np.empty(m, kind), np.empty(m, kind), np.empty(m, kind)
    lays, stands = np.empty(m, kind), np.empty(m, kind)
    for k in range(m):
        i = order[k]
        j = receiver[i]
        start[k] = old[i]+rise[i]
        step = cell if abs(i-j) == 1 or abs(i-j) == cols else cell*2**.5
        wear[k] = soft[i]*q[i]**.45*dt/step
        lays[k] = settle*wetting[i]*cell*cell/q[i]
        stands[k] = stand[i]*step
        # Still water: everything settles until the basin is full.
        still[k] = lake[i] if lake[i] > old[i]+.01 else -np.inf
        below[k] = place[j]
        if sunk[j]:
            below[k] = -1
        elif j == i:
            # The river beyond a gate holds this level.
            below[k], still[k] = -2, old[i]
    now, load = start.copy(), np.empty(m, kind)
    for turn in range(rounds+1):
        load[:] = 0
        for i, amount in fed:
            if place[int(i)] >= 0:
                load[place[int(i)]] += amount
        for k in range(m-1, -1, -1):
            load[k] += start[k]-now[k]
            if below[k] >= 0:
                load[below[k]] += load[k]
        if turn == rounds:
            break
        for k in range(m):
            j = below[k]
            if j == -2:
                now[k] = still[k]
                continue
            base = sea if j == -1 else now[j]
            carried = max(0., load[k]-(start[k]-now[k]))
            if still[k] > -1e9:
                now[k] = max(start[k], min(start[k]+carried, max(still[k], base)))
                continue
            f = wear[k]
            z = (start[k]+min(lays[k]*carried, carried)+f*base)/(1+f)
            if z < base:
                z = min(base, start[k]+carried)
            now[k] = min(z, base+stands[k])
    new = np.empty(h.size, np.float32)
    out = np.zeros(h.size, kind)
    for i in range(h.size):
        if place[i] < 0:
            new[i] = old[i]+rise[i]
    for k in range(m-1, -1, -1):
        i = order[k]
        new[i] = now[k]
        out[i] = load[k]
        if below[k] == -1:
            out[receiver[i]] += load[k]
    return new.reshape(h.shape), out.reshape(h.shape)


@njit(cache=True)
def deltas(h, load, wet, sea, cell, reach, plain, shelf):
    """Spread sediment from every mouth over the sea floor.

    Load is in metres of one cell. Sand fills outward from the mouth under a
    surface that starts just above sea level and falls at `shelf` per metre.
    Whatever will not fit within `reach` metres is lost to deep water.
    """
    rows, cols = h.shape
    out = h.copy()
    stamp = np.zeros(rows*cols, np.int32)
    keys = np.empty(rows*cols+8, np.float64)
    items = np.empty(rows*cols+8, np.int64)
    mouths = np.nonzero(wet.ravel() & (load.ravel() > 0))[0]
    mouths = mouths[np.argsort(-load.ravel()[mouths])]
    lost = 0.
    for t in range(len(mouths)):
        left = load.ravel()[mouths[t]]
        n = _push(keys, items, 0, 0., mouths[t])
        stamp[mouths[t]] = t+1
        while n and left > 0:
            far = keys[0]
            i, n = _pop(keys, items, n)
            r, c = divmod(i, cols)
            top = sea+plain-shelf*far
            if top-out[r, c] > 420:
                # Off the shelf edge, canyons take it to the deep.
                left *= .8
            elif top > out[r, c]:
                # Only part of a thin load settles in any one place.
                add = min(left, top-out[r, c])
                out[r, c] += add
                left -= add
            for d in range(8):
                a, b = r+DR[d], c+DC[d]
                if not (0 <= a < rows and 0 <= b < cols):
                    continue
                j = a*cols+b
                if stamp[j] == t+1 or not wet[a, b]:
                    continue
                go = far+DD[d]*cell*(1+.6*np.random.random())
                if go > reach:
                    continue
                stamp[j] = t+1
                n = _push(keys, items, n, go, j)
        lost += max(0., left)
    return out, lost


@njit(cache=True)
def settle_lakes(h, before, level, sweeps):
    """Mud drifts through still water: even out what a lake received."""
    rows, cols = h.shape
    count = 0
    for turn in range(2):
        if turn:
            at = np.empty(count, np.int32)
            count = 0
        for r in range(1, rows-1):
            for c in range(1, cols-1):
                if level[r, c] > before[r, c]+.5:
                    if turn:
                        at[count] = r*cols+c
                    count += 1
    move = np.empty(count, h.dtype)
    for _ in range(sweeps):
        for k in range(count):
            r, c = divmod(at[k], cols)
            total = 0.
            for d in range(4):
                a, b = r+DR[d], c+DC[d]
                if level[a, b] > before[a, b]+.5:
                    total += .2*(h[a, b]-h[r, c])
            move[k] = total
        for k in range(count):
            r, c = divmod(at[k], cols)
            h[r, c] += move[k]
    return h
