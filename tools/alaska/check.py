"""Checks on the physics, each on a small made-up land. Run: python check.py"""
import numpy as np
import ice, people, rivers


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


if __name__ == '__main__':
    for check in (water_reaches_the_sea, rivers_keep_their_sediment, glaciers_conserve_ice, travel_finds_the_pass):
        check()
        print('ok', check.__name__.replace('_', ' '), flush=True)
