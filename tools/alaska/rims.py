"""Closes the notches in the banks of lakes.

    python rims.py FOLDER SURVEY [check]

Bending the land can leave a node of dry ground well under the lake it touches,
and the water then hangs over a hole. Such a node is raised to its lake. Run it
on the bent land; `check` only counts. It reads one square at a time.
"""
import gzip, json, sys
from pathlib import Path
import numpy as np
import scipy.ndimage as nd
from bend import SIDE, COUNT, unwring, wring

DEEP = 9  # decimetres; the shore itself is drawn within this much of the water


def notches(head, water):
    """Rows, columns and right heights of dry nodes too far under a lake beside them."""
    lake = (water > 0) & (water <= 220)
    head = head.astype('i4')
    level = nd.maximum_filter(np.where(lake, head, -1), 3, mode='nearest')
    r, c = np.nonzero((water == 0) & (level-head > DEEP))
    return r, c, level[r, c]


def read(path):
    raw = gzip.decompress(path.read_bytes())
    return raw, unwring(raw, (SIDE, SIDE)), np.frombuffer(raw, 'u1', COUNT, 2*COUNT).reshape(SIDE, SIDE)


def close(folder, tiles, write=True):
    right = {}  # by node of the whole lattice, as squares share their edges
    for r, c in tiles:
        _, head, water = read(folder/f'{r}_{c}.bin')
        for i, j, y in zip(*notches(head, water)):
            at = r*(SIDE-1)+int(i), c*(SIDE-1)+int(j)
            right[at] = max(int(y), right.get(at, 0))
    touched = [(r, c) for r, c in tiles if any(0 <= a-r*(SIDE-1) < SIDE and 0 <= b-c*(SIDE-1) < SIDE for a, b in right)]
    for r, c in touched if write else ():
        path = folder/f'{r}_{c}.bin'
        raw, head, _ = read(path)
        for (a, b), y in right.items():
            i, j = a-r*(SIDE-1), b-c*(SIDE-1)
            if 0 <= i < SIDE and 0 <= j < SIDE: head[i, j] = y
        path.write_bytes(gzip.compress(wring(head)+raw[2*COUNT:], 9, mtime=0))
    return right, touched


if __name__ == '__main__':
    survey = json.loads(Path(sys.argv[2]).read_text())
    right, touched = close(Path(sys.argv[1]), [tuple(map(int, t.split('_'))) for t in survey['tiles']], 'check' not in sys.argv)
    print(f'{len(right)} notches in {len(touched)} squares', *(f'{r}_{c}' for r, c in touched))
