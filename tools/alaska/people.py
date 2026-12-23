"""People last: where a living can be made, how to get there, and what to call it.

The land offers fish, harbours, ore, timber, game and somewhere flat to land.
Every place is scored on what lies within a day's travel. The best one is
settled, takes its share of the bounty and the next is chosen, so camps spread
out as real ones do. Trails and roads then take the cheapest ground between
neighbours, and each route built makes the next one along it cheaper.
"""
import numpy as np
from numba import njit
from scipy import ndimage as nd
from rivers import DC, DD, DR, _pop, _push
from world import noise, ramp


@njit(cache=True)
def travel(cost, start_r, start_c, limit):
    """Cheapest cost to every cell from one place, and the way back."""
    rows, cols = cost.shape
    far = np.full(rows*cols, np.inf)
    back = np.full(rows*cols, -1, np.int64)
    keys, items = np.empty(rows*cols*4), np.empty(rows*cols*4, np.int64)
    i = start_r*cols+start_c
    far[i] = 0
    n = _push(keys, items, 0, 0., i)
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
            if 0 <= a < rows and 0 <= b < cols:
                j = a*cols+b
                t = d+.5*(cost[r, c]+cost[a, b])*DD[k]
                if t < far[j] and n < len(keys)-9:
                    far[j], back[j] = t, i
                    n = _push(keys, items, n, t, j)
    return far.reshape(cost.shape), back


def bounty(world):
    """What the land offers, each 0 to 1."""
    m, h, cell = world.maps, world.h, world.cell
    km = 1000/cell
    sea, land = m['sea'] > 0, (m['sea'] == 0)
    dry = land & (m['lake'] <= 0) & (m['ice'] <= 5)
    river = (m['flow'] > 6e7) & land
    # Shelter: sea close by, but land on most sides within a few kilometres.
    open_sea = nd.uniform_filter(sea.astype('f'), int(9*km)|1)
    shore = nd.maximum_filter(sea, 3) & land
    deep = nd.maximum_filter(np.where(sea, -h, 0), int(1.2*km)|1)
    harbour = shore*ramp(.62, .3, open_sea)*ramp(.03, .12, open_sea)*ramp(3, 18, deep)
    fish = np.maximum(ramp(6e7, 9e8, np.where(river, m['flow'], 0)), .7*harbour)
    rough = nd.maximum_filter(m['slope'], 3)
    flat = ramp(.05, .012, rough)*dry*(1-ramp(.55, .9, m['wetness']))
    # Hot water around cooling granite leaves metal along breaks in the rock.
    granite = nd.gaussian_filter((m['kind'] == 1).astype('f'), 1.2*km)
    contact = 4*granite*(1-granite)
    ore = contact*ramp(.4, 1.6, noise(cell, 11, world.seed+90, 3))*ramp(0, 250, h)*dry
    placer = ramp(8e6, 6e7, m['flow'])*nd.gaussian_filter(ore, 5*km)*3*land*(m['slope'] < .08)
    timber = m['cover'][0]+m['cover'][1]
    game = np.clip(m['cover'][5]+m['cover'][8]*.6+m['cover'][3]*.5, 0, 1)
    warm = ramp(-14, 2, m['mean'])
    return dict(harbour=harbour, fish=fish, flat=flat, ore=ore, placer=np.clip(placer, 0, 1),
                timber=timber, game=game, warm=warm, river=river, dry=dry)


KINDS = {  # what each kind of place lives on, how many, spacing in km, people
    'port': (dict(harbour=2.2, fish=.6, flat=1.2, timber=.4, warm=.7), 7, 26, 900),
    'river town': (dict(fish=1.6, flat=1.3, timber=.5, game=.5, warm=.3), 7, 27, 260),
    'mine': (dict(ore=2.6, placer=1.2, flat=.5), 7, 17, 60),
    'gold camp': (dict(placer=2.6, flat=.4, timber=.4), 6, 15, 18),
    'lodge': (dict(lake=1.6, game=.8, timber=.9, flat=.4, view=.9), 8, 18, 9),
    'Arctic village': (dict(fish=.8, shore=1.4, game=.8, flat=.8, cold=1.2), 4, 27, 320),
    'homestead': (dict(flat=1.2, timber=1.1, game=.8, warm=.6, fish=.3), 9, 13, 5),
}
NEEDS = {'port': 'harbour', 'mine': 'ore', 'gold camp': 'placer', 'lodge': 'lake', 'river town': 'fish', 'Arctic village': 'shore', 'homestead': 'flat'}


def settle(world, give):
    m, h, cell = world.maps, world.h, world.cell
    km = 1000/cell
    big_lake = nd.gaussian_filter((m['lake'] > 2).astype('f'), .6*km)
    give = dict(give, lake=np.clip(big_lake*4, 0, 1),
                view=ramp(200, 1100, nd.maximum_filter(h, int(9*km)|1)-h),
                shore=(nd.maximum_filter(m['sea'] > 0, 3) & (m['sea'] == 0))*1.,
                cold=ramp(-5, -8, m['mean']))
    near = {}
    for name, a in give.items():
        if name in ('river', 'dry'):
            continue
        reach = 1.1 if name in ('harbour', 'flat', 'shore', 'lake', 'ore', 'placer') else 2.6
        b = nd.gaussian_filter(a.astype('f'), reach*km)
        near[name] = b/max(np.percentile(b[give['dry']], 99.7), 1e-6)
    rng = np.random.default_rng([world.seed, 91])
    room = np.ones_like(h)
    r, c = np.indices(h.shape)
    # Homes want firm, level, unflooded ground even where riches do not.
    ground = give['dry']*ramp(.16, .03, m['slope'])*ramp(.8, .5, m['wetness'])*ramp(1.5, 4, m['over'])*ramp(1500, 700, h)
    edge = np.minimum.reduce([r, c, h.shape[0]-1-r, h.shape[1]-1-c])*cell/1000
    ground = ground*ramp(2, 6, edge)
    places = []
    for kind, (wants, count, space, people) in KINDS.items():
        want = sum(w*np.clip(near[k], 0, 1.3) for k, w in wants.items())/sum(wants.values())
        want = want*ramp(.12, .5, near[NEEDS[kind]])*ground
        if 'warm' in wants:
            want = want*(.25+.75*near['warm'])
        if 'cold' in wants:
            want = want*(near['cold'] > .3)
        for _ in range(count):
            score = want*room
            i = int(np.argmax(score))
            if score.flat[i] < .16:
                break
            y, x = divmod(i, h.shape[1])
            size = people*score.flat[i]*2*np.exp(rng.normal(0, .35))
            places.append(dict(kind=kind, row=y, col=x, people=int(max(2, size)), score=float(score.flat[i])))
            far = np.hypot(r-y, c-x)*cell/1000
            room = room*(1-np.exp(-(far/(space*.62))**2))
            want = want*(1-.9*np.exp(-(far/space)**2))
    return places


def routes(world, places, give):
    """Roads between larger places, trails to smaller ones, or none at all."""
    m, cell = world.maps, world.cell
    km = cell/1000
    slope = m['slope']
    cost = km*(1+(slope/.055)**2+3.2*ramp(.5, .85, m['wetness'])+1.2*m['cover'][:2].sum(0)*.6)
    cost = cost+km*22*(m['flow'] > 1.5e8)+km*6*((m['flow'] > 3e7) & (m['flow'] <= 1.5e8))
    cost = np.where((m['lake'] > 0) | (m['ice'] > 5), km*90, cost)
    cost = np.where(m['sea'] > 0, km*400, cost).astype('f8')
    order = sorted(range(len(places)), key=lambda i: -places[i]['people'])
    built = []
    group = list(range(len(places)))
    pairs = []
    fields = {}
    for i in order:
        fields[i] = travel(cost, places[i]['row'], places[i]['col'], 170.)
        for j in order:
            if j <= i:
                continue
            d = fields[i][0][places[j]['row'], places[j]['col']]
            worth = np.sqrt(places[i]['people']*places[j]['people'])**.62*2.5
            if d < 170 and d < worth:
                pairs.append((d/worth, i, j))
    path_map = np.zeros(world.shape, 'u1')
    for _, i, j in sorted(pairs):
        find = lambda a: a if group[a] == a else find(group[a])
        a, b = find(i), find(j)
        if a == b:
            continue
        far, back = travel(cost, places[i]['row'], places[i]['col'], 170.)
        k = places[j]['row']*world.shape[1]+places[j]['col']
        line = []
        while k >= 0:
            line.append(divmod(int(k), world.shape[1]))
            k = back[k]
        size = min(places[i]['people'], places[j]['people'])
        kind = 'road' if size > 45 else 'trail'
        rr, cc = np.array(line).T
        cost[rr, cc] *= .3
        path_map[rr, cc] = np.maximum(path_map[rr, cc], 2 if kind == 'road' else 1)
        built.append(dict(kind=kind, ends=(i, j), line=line, km=float(sum(np.hypot(np.diff(rr), np.diff(cc)))*km)))
        group[a] = b
    return built, path_map


@njit(cache=True)
def _runway(h, bad, wetness, stream, row, col, cell, want):
    """Try every spot and heading within 3 km. Returns the best."""
    rows, cols = h.shape
    best = (1e9, row, col, 0, 0.)
    span, half, points = int(3000/cell), want/cell/2, 9
    z = np.empty(points)
    for dr in range(-span, span+1):
        for dc in range(-span, span+1):
            r, c = row+dr, col+dc
            if not (0 <= r < rows and 0 <= c < cols) or bad[r, c]:
                continue
            for turn in range(0, 180, 15):
                a = np.radians(turn)
                spoiled, wet = False, 0.
                for k in range(points):
                    s = half*(2*k/(points-1)-1)
                    x, y = c+s*np.sin(a), r-s*np.cos(a)
                    i, j = int(y), int(x)
                    if not (0 < y < rows-1 and 0 < x < cols-1) or bad[int(round(y)), int(round(x))]:
                        spoiled = True
                        break
                    f, g = y-i, x-j
                    z[k] = (h[i, j]*(1-g)+h[i, j+1]*g)*(1-f)+(h[i+1, j]*(1-g)+h[i+1, j+1]*g)*f
                    wet += (.5*wetness[i, j]+.8*(stream[i, j] > 6e7))/points
                if spoiled:
                    continue
                mid, up, down = z.mean(), 0., 0.
                for k in range(points):
                    up += (k-(points-1)/2)*(z[k]-mid)
                    down += (k-(points-1)/2)**2
                step = up/down
                bump = 0.
                for k in range(points):
                    bump = max(bump, abs(z[k]-mid-step*(k-(points-1)/2)))
                fall = step*(points-1)/want
                score = abs(fall)*14+bump*20/want+wet+np.hypot(dr, dc)*cell/9000
                if score < best[0]:
                    best = (score, r, c, turn, fall)
    return best


def airstrips(world, places):
    """The best straight run near each place: level, dry and close to home."""
    m = world.maps
    bad = (m['sea'] > 0) | (m['lake'] > 0) | (m['ice'] > 5)
    for p in places:
        want = 1500 if p['people'] > 200 else 800 if p['people'] > 30 else 500
        score, r, c, turn, fall = _runway(world.h.astype('f8'), bad, m['wetness'], m['flow'], p['row'], p['col'], world.cell, want)
        if score < 1e8:
            surface = 'gravel bar' if m['flow'][r, c] > 3e7 else 'gravel' if m['wetness'][r, c] < .6 else 'tundra'
            p['strip'] = dict(row=r, col=c, heading=turn, slope=fall, metres=want, surface=surface)
    return places


def people(world):
    give = bounty(world)
    places = settle(world, give)
    ways, path_map = routes(world, places, give)
    airstrips(world, places)
    joined = {i for w in ways for i in w['ends']}
    for i, p in enumerate(places):
        p['by air only'] = i not in joined
    world.maps['ways'] = path_map
    world.places, world.ways = places, ways
    return world
