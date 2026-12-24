import type { Kind, Traits } from './features'

export type About = 'shape' | 'colour' | 'animal' | 'plant' | 'weather' | 'person' | 'event' | 'work'
export interface Word {
  text: string
  about: About
  /** What the ground must look like for someone to have thought of it. */
  likes: Partial<Traits>
  kinds?: readonly Kind[]
}

const water: Kind[] = ['river', 'lake', 'bay'], rock: Kind[] = ['peak', 'range', 'pass', 'island'], heights: Kind[] = ['peak', 'range', 'pass']
const group = (about: About, likes: Partial<Traits>, texts: string, kinds?: readonly Kind[]): Word[] =>
  texts.split(', ').map(text => ({ text, about, likes, kinds }))

// Plain English and invented people. Where a place has a real Native name this
// list has no business guessing at it: see `consulted` in names.ts.
export const words: readonly Word[] = [
  ...group('shape', { long: 1 }, 'Rifle, Ribbon, Axe Handle, Longwater, Bootlace, Paddle, Shoestring', ['river', 'lake', 'glacier', 'bay']),
  ...group('shape', { round: 1 }, 'Kidney, Skillet, Saucer, Button, Wash Pan, Dollar', ['lake', 'bay', 'island']),
  ...group('shape', { crooked: 1 }, 'Crooked, Fishhook, Snarl, Oxbow, Doubling, Wandering, Hairpin', ['river']),
  ...group('shape', { fast: 1 }, 'Rattle, Whitewater, Tumbling, Stairstep, Boulder, Hurry, Roaring', ['river']),
  ...group('shape', { sharp: 1 }, 'Sawtooth, Awl, Broken Tooth, Spearhead, Chisel, Steeple, Cat Ear, Hatchet, Picket', heights),
  ...group('shape', { high: 0.3, sharp: -0.6 }, 'Saddle, Anvil, Haystack, Turtleback, Loaf, Bald, Table, Camelback', heights),
  ...group('shape', { high: 0.4 }, 'Gunsight, Keyhole, Windowsill, Doorstep, Back Door, Chimney', ['pass']),
  ...group('colour', { ice: 0.6 }, 'Milk, Gray, Chalk, Slate, Silty, Pewter', water),
  ...group('colour', { wood: 0.5 }, 'Tea, Amber, Blackwater, Rusty, Copperhead', ['river', 'lake']),
  ...group('colour', { bare: 0.5 }, 'Redstone, Ochre, Iron, Greenstone, Whiterock, Cinnabar, Smoky, Black Shale', rock),
  ...group('colour', { ice: 0.9 }, 'Blue Ice, Bottle Glass, White Apron, Dirty Shirt', ['glacier']),
  ...group('animal', { wood: 0.7 }, 'Moose, Cow Moose, Marten, Lynx, Porcupine, Grouse, Black Bear, Wolverine, Owl, Camp Robber, Snowshoe Hare, Woodpecker'),
  ...group('animal', { high: 0.6, bare: 0.4 }, 'Ptarmigan, Marmot, Wild Sheep, Ram, Golden Eagle, Raven, Caribou, Pika, Falcon, Lone Wolf'),
  ...group('animal', { coast: 0.9 }, 'Murre, Eider, Puffin, Halibut, Sea Lion, Cormorant, Kelp, Razor Clam, Crab', ['bay', 'island']),
  ...group('animal', { coast: 0.7 }, 'Gull, Herring, Tern, Heron, Sandpiper', water),
  ...group('animal', { wood: 0.3 }, 'Beaver, Muskrat, Grayling, Pike, Sockeye, Whitefish, Mink, Dolly Varden, Dipper, Merganser, Burbot', water),
  ...group('animal', { round: 0.4 }, 'Swan, Teal, Grebe, Goldeneye, Crane, Pintail, Mosquito, Two Swan', ['lake', 'river', 'bay']),
  ...group('plant', { wood: 0.9 }, 'Birch, Cottonwood, Alder, Burnt Tree, Cranberry, Leaning Spruce, Devils Club, Fireweed, Moss, Highbush'),
  ...group('plant', { bare: 0.7 }, 'Willow, Cottongrass, Crowberry, Blueberry, Lupine, Lichen, Dwarf Birch, Sedge'),
  ...group('weather', { coast: 0.6 }, 'Fogbound, Squall, Drizzle, Whitecap, Slack Tide, Graybeard, Southeaster, Rain Hat', ['bay', 'island', 'river', 'peak', 'range']),
  ...group('weather', { high: 0.8, ice: 0.3 }, 'Thunder, Windy, Cloud Cap, Whiteout, Northlight, Rime, Hailstone, Snowplume, Cold Shoulder, Long Winter', [...heights, 'glacier']),
  ...group('weather', { bare: 0.3 }, 'Overflow, Breakup, Early Snow, Sundog, Candle Ice, Frost, Icebound', water),
  ...group('person', { big: 0.2 }, 'Halvorsen, Tolliver, Maddox, Stoddard, Quimby, Lindqvist, Farraday, Prentiss, Hollis, Beecham, Corrigan, Renfrow, Ames, Winslow, Dunning, Ketteridge, Osgood, Thorsen, Mabry, Garrity'),
  ...group('person', { wood: 0.2 }, 'Big Nels, Old Tom, Swede, One Eye, Widow, Bachelor, Fiddler, Preacher, Parson, Dutch Henry, Cook'),
  ...group('event', { ice: 0.3 }, 'Lost Mitten, Lost Dog, Three Day, Cold Camp, Turnback, Bent Prop, Lost Sled, Dead Battery, Empty Stove, Broken Ski, Wet Match'),
  ...group('event', { wood: 0.3 }, 'Last Biscuit, Christmas, Fourth of July, Wrong Turn, Coffee Pot, Forgotten Cache, Sunday, Two Canoe, Short Rations, Borrowed Boat, Payday, Lucky Boot'),
  ...group('work', { bare: 0.3, fast: 0.4 }, 'Sluice, Pay Streak, Grubstake, Pickaxe, Tin Cup, Assay, Nugget, Dry Hole, Gold Pan, Claim Stake, Blue Vein, Windlass', ['river', 'peak', 'pass']),
  ...group('work', { wood: 0.4 }, 'Trapline, Cabin, Snowshoe, Whipsaw, Woodcutter, Portage, Smokehouse, Mail Sled, Survey, Tripod'),
]
