import { placesFrom, type StripLike } from '../places'

// A world like the one the map team is building: a base and a spread of named places.
export const strips: StripLike[] = [
  { name: 'Spruce Creek', x: 0, z: -190, length: 500, width: 34, y: 8 },
  { name: 'Otter Bar', x: 110, z: -2470, length: 410, width: 36, y: 3.8 },
  { name: 'Nikolai Village', type: 'village', surface: 'gravel', x: 1800, z: -900, length: 600, width: 30, y: 40 },
  { name: 'Caribou Bench Mine', type: 'mine', surface: 'dirt', x: -1600, z: -2600, length: 280, width: 20, y: 310 },
  { name: 'Kettle River Lodge', type: 'lodge', surface: 'grass', x: 900, z: 1400, length: 350, width: 25, y: 22 },
  { name: 'Hungry Ridge', type: 'strip', surface: 'tundra', x: -2200, z: 600, length: 140, width: 14, y: 520 },
  { name: 'Moose Lake', type: 'lake', surface: 'water', x: 2400, z: 2000, length: 900, width: 200, y: 60 },
]
export const places = placesFrom(strips)
export const flat = (x: number, z: number) => 10 + 0 * (x + z)
