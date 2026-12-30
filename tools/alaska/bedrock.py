"""Hand the game the rock under the square around home.

    python tools/alaska/bedrock.py artifacts/alaska/run/today.pkl

Writes src/env/alpine/bedrock.json: rock kinds at 200 m, as run lengths, on the
same cells as chart.bin. Kinds are those of geology.py. A slim .npz with h, ice,
sea and kind serves as well as the whole pickle.

Rock changes far more slowly than rivers move. A map from an earlier run of the
same plates and seed still fits, so the land only has to line up with the
shipped chart, not match it to the metre. Refuses a map that does not line up.
"""
import argparse, gzip, json
from pathlib import Path
import numpy as np

REACH = 24_000  # half the square, with room to look around at its edge


def read(path):
    if path.suffix == '.npz':
        return np.load(path)
    from bake import load
    world, _ = load(path)
    return dict(world.maps, h=world.h)


def shipped(path, rows, cols):
    planes = np.frombuffer(gzip.decompress(path.read_bytes()), 'u1').reshape(5, rows, cols)
    steps = planes[0].astype('i8')+(planes[1].astype('i8') << 8)
    return np.cumsum(steps, 1) % 65536*.1-1000


def lines_up(land, chart, reach=3):
    """Lay one coast over the other at every shift of a few cells."""
    def overlap(r, c):
        a, b = np.roll(land, (r, c), (0, 1)) > 0, chart > 0
        return (a & b).sum()/(a | b).sum()
    fits = {(r, c): overlap(r, c) for r in range(-reach, reach+1) for c in range(-reach, reach+1)}
    best = max(fits, key=fits.get)
    print(f'best shift {best}: land overlaps {fits[best]:.4f}, {max(v for s, v in fits.items() if s != best):.4f} at any other. '
          f'Typical height gap {np.median(np.abs(land-chart)[chart > 1]):.2f} m')
    return best == (0, 0) and fits[best] > .97


if __name__ == '__main__':
    ask = argparse.ArgumentParser()
    ask.add_argument('world', type=Path)
    ask.add_argument('--chart', type=Path, default='public/worldsim/chart.bin')
    ask.add_argument('--sheet', type=Path, default='src/survey.json')
    ask.add_argument('--out', type=Path, default='src/env/alpine/bedrock.json')
    a = ask.parse_args()
    m = json.loads(a.sheet.read_text())['map']
    world = read(a.world)
    land = np.clip(world['h']+world['ice'].astype('f')*(world['ice'] > 5), -999, 5500)
    if land.shape != (m['rows'], m['cols']) or not lines_up(land, shipped(a.chart, *land.shape)):
        raise SystemExit('This is not the land the game ships.')
    col, row = (int((-REACH-m[k])//m['cell']) for k in ('west', 'north'))
    n = 2*REACH//m['cell']+1
    kind = world['kind'][row:row+n, col:col+n].ravel()
    starts = np.flatnonzero(np.diff(kind, prepend=9))
    runs = [[int(kind[s]), int(e-s)] for s, e in zip(starts, [*starts[1:], kind.size])]
    a.out.write_text(json.dumps(dict(map=m, col=col, row=row, cols=n, rows=n, runs=sum(runs, [])), separators=(',', ':'))+'\n')
    print(f'{a.out}: {a.out.stat().st_size/1000:.1f} kB, shares', np.round(np.bincount(kind, minlength=4)/kind.size, 3))
