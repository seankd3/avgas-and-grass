"""Names people might have given what they found here.

Each name comes from something true about the place: the river it sits on, the
rock, the trees, the ice above it. Nothing is copied from a real map.
"""
import numpy as np

WORDS = {
    'river': ['Otter', 'Snag', 'Driftwood', 'Whitefish', 'Sweeper', 'Grayling', 'Silty', 'Swallow Bank', 'Moose Calf', 'Longwater'],
    'sea': ['Kelp', 'Murre', 'Halibut', 'Anchor Rock', 'Fogbound', 'Sealskin', 'Eider', 'Tidewrack', 'Cormorant', 'Graywhale'],
    'rock': ['Rust', 'Greenstone', 'Split Rock', 'Lodestone', 'Cinnabar', 'Hammer', 'Tin Cup', 'Blue Vein', 'Broken Pick', 'Assay'],
    'gold': ['Color', 'Pay Streak', 'Last Pan', 'Bedrock', 'Nugget', 'Sluice', 'Paystone', 'Grubstake', 'Dust', 'Riffle'],
    'ice': ['Blue Ice', 'Moraine', 'Cold Boot', 'Icefall', 'Serac', 'Meltwater', 'Ptarmigan', 'Hanging Ice'],
    'lake': ['Loon', 'Swan', 'Pike', 'Mirror', 'Beaver House', 'Two Moose', 'Teal', 'Lily', 'Still'],
    'wood': ['Spruce Hen', 'Birch', 'Burnt Spruce', 'Alder', 'Woodsmoke', 'Marten', 'Snowshoe', 'Cranberry', 'Axe Handle'],
    'tundra': ['Caribou', 'Longspur', 'Cottongrass', 'Snowy Owl', 'Lemming', 'Polygon', 'Fox Den', 'Northlight'],
    'fire': ['Cinder', 'Ash', 'Steam', 'Pumice', 'Kettle', 'Hot Spring'],
}
ENDS = {
    'port': ['Harbor', 'Cove', 'Landing', 'Bay'], 'river town': ['Crossing', 'Landing', 'Forks', 'Bend'],
    'mine': ['Mine', 'Lode'], 'gold camp': ['Creek', 'Bar', 'Gulch'], 'lodge': ['Lake Lodge', 'Lodge'],
    'Arctic village': ['Point', 'Spit', 'Inlet'], 'homestead': ['Homestead', 'Cabin', 'Clearing'],
}


def name(world):
    m, cell = world.maps, world.cell
    rng = np.random.default_rng([world.seed, 95])
    used = set()
    for p in world.places:
        r, c = p['row'], p['col']
        n = int(5000/cell)
        near = np.s_[max(0, r-n):r+n+1, max(0, c-n):c+n+1]
        about = []
        if p['kind'] in ('port', 'Arctic village'):
            about += ['sea', 'sea']
        if p['kind'] == 'mine':
            about += ['rock', 'rock', 'rock']
        if p['kind'] == 'gold camp':
            about += ['gold', 'gold', 'gold']
        if p['kind'] == 'lodge':
            about += ['lake', 'lake']
        if m['flow'][near].max() > 3e8:
            about.append('river')
        if (m['ice'][near] > 20).mean() > .05:
            about.append('ice')
        if (m.get('lava', np.zeros_like(m['ice']))[near] > 20).mean() > .1:
            about.append('fire')
        about.append('wood' if m['cover'][:4, r, c].sum() > .25 else 'tundra')
        # Run dry of apt names and people reach for a direction.
        fresh = [w for a in about for w in WORDS[a] if w not in used]
        spare = [f'{d} {w}' for d in ('Upper', 'Lower', 'Little', 'Far') for a in about for w in WORDS[a] if f'{d} {w}' not in used]
        first = str(rng.choice(fresh or spare))
        used.add(first)
        p['name'] = f"{first} {rng.choice(ENDS[p['kind']])}"
    return world
