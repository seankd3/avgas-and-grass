"""Checks on the physics, each on a small made-up land. Run: python check.py"""
import numpy as np
import ice, people, rivers
from bake import wash
from climate import weather
from world import World, axes, shape_of


def hills(n=90, seed=2):
    rng = np.random.default_rng(seed)
    y, x = np.indices((n, n))
    h = 1700*np.exp(-((x-45)**2+(y-40)**2)/500)+140*np.sin(x/4.1)*np.sin(y/5.3)-60
    return (h+rng.normal(0, 4, h.shape)).astype('f')


def water_reaches_the_sea():
    h = hills()
    order, receiver, length, level, wet = rivers.drain(h, 0., .8, 1)
    flow = rivers.gather(order, receiver, np.ones(h.shape))
    assert len(order) == (~wet).sum(), 'every land cell drains once'
    assert np.isclose(flow[wet].sum()-wet.sum(), (~wet).sum()), 'no water is lost on the way'
    assert (level >= h-1e-3).all(), 'lakes lie on the land'


def rivers_keep_their_sediment():
    h = hills()
    order, receiver, length, level, wet = rivers.drain(h, 0., .8, 1)
    rain = np.full(h.shape, .8)
    flow = rivers.gather(order, receiver, rain*400.**2)
    new, load = rivers.cut(h, np.zeros_like(h), order, receiver, length, level, wet, flow,
                           np.full(h.shape, 6e-6), np.full(h.shape, .6), rain, .7, 0., 400., 5e4, 4, np.zeros(h.shape))
    lost = (h-new)[~wet].sum()
    assert np.isclose(lost, load[wet].sum(), rtol=1e-3), 'rock cut equals rock delivered'
    assert lost > 0 and new.max() < h.max(), 'land wears down'


def glaciers_conserve_ice():
    """Once made ice from nothing, then heaped it into 80 km towers."""
    bed = hills().astype('f8')
    H = np.zeros_like(bed)
    speed, e, s, a, b, top = (np.zeros_like(bed) for _ in range(6))
    ledger, snow = np.zeros(1), np.where(bed > 500, 2., 0.)
    for _ in range(400):
        ice._step(bed, H, snow, 400., 3., -1e5, speed, e, s, a, b, top, 4, ledger)
    assert abs(ledger[0]) < 1e-6*H.sum(), 'no ice from nothing'
    assert H.sum() < 400*3*snow.sum()*1.001, 'no more ice than snow'
    assert H.sum() > 400*3*snow.sum()*.9, 'nor is ice lost without melting'
    assert H.max() < 2500, f'no towers: {H.max():.0f} m'


def travel_finds_the_pass():
    cost = np.ones((40, 40))
    cost[:, 20] = 500
    cost[33, 20] = 1
    far, back = people.travel(cost, 5, 5, 1e9)
    k, path = 5*40+35, []
    while k >= 0:
        path.append(divmod(int(k), 40))
        k = back[k]
    assert (33, 20) in path, 'the road goes through the gap'


def a_range_casts_a_rain_shadow():
    """Storms come mostly from the south, spend their water on the way up a
    range that lies across them and leave the far side dry. The drier side
    must come from the mountains, not from distance to the sea alone."""
    cell = 2000.
    _, north = axes(cell)
    flat = np.broadcast_to(np.where((north > 60) & (north < 250), 60., -300.), shape_of(cell)).astype('f')
    ridge = flat+(2600*np.exp(-((north-120)/11)**2)*(flat > 0)).astype('f')
    rain = {name: weather(h, cell)[2][:, 40:64].mean(1) for name, h in (('flat', flat), ('ridge', ridge))}
    row = lambda n: int(np.argmin(np.abs(north[:, 0]-n)))
    front, back = row(112), row(150)
    assert rain['ridge'][front] > 1.5*rain['flat'][front], 'the near side is wetter than a plain'
    assert rain['ridge'][back] < .75*rain['flat'][back], 'the far side is drier than a plain'
    assert rain['ridge'][front] > 3*rain['ridge'][back], 'and far drier than the near side'


def rivers_run_downhill():
    h = hills()
    order, receiver, length, level, wet = rivers.drain(h, 0., .8, 1)
    flow = rivers.gather(order, receiver, np.ones(h.shape)).ravel()
    down = level.ravel()[order]-np.where(wet.ravel()[receiver[order]], 0, level.ravel()[receiver[order]])
    assert (down >= -1e-3).all(), 'no river climbs'
    dry = ~wet.ravel()[receiver[order]]
    assert (flow[receiver[order]][dry] >= flow[order][dry]).all(), 'and none loses water on the way'


def the_same_seed_grows_the_same_land():
    def grow():
        rng = np.random.default_rng(4)
        shape = shape_of(4000.)
        world = World(4000., (rng.random(shape)*900-120).astype('f'), 4)
        for k in range(3):
            world.h, _ = wash(world, 5e4, np.full(shape, 20., 'f'), np.full(shape, .8, 'f'),
                              np.ones(shape, 'f'), np.full(shape, .6, 'f'), 0., k)
        return world.h
    assert np.array_equal(grow(), grow()), 'chance is tied to the seed'


if __name__ == '__main__':
    for check in (water_reaches_the_sea, rivers_keep_their_sediment, glaciers_conserve_ice, travel_finds_the_pass,
                  a_range_casts_a_rain_shadow, rivers_run_downhill, the_same_seed_grows_the_same_land):
        check()
        print('ok', check.__name__.replace('_', ' '), flush=True)
