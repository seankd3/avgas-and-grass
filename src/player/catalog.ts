import type { Kit } from './inventory'

// Physical size (half extents in metres, x across, y up, z along the length) and mass of each piece
// of the pilot's kit, and the water its solid bulk pushes aside, m³: a toolbox floods, a jerry can's
// air is sealed in. (A job's freight brings its own size, from the career.)
export const catalog: Record<Kit, { half: [number, number, number]; mass: number; displaces: number; name: string }> = {
  shotgun: { half: [0.04, 0.1, 0.58], mass: 3.4, displaces: 0.0011, name: 'pump shotgun' },
  revolver: { half: [0.02, 0.085, 0.12], mass: 1.4, displaces: 0.0002, name: 'revolver' },
  jerrycan: { half: [0.085, 0.235, 0.175], mass: 4, displaces: 0.024, name: 'jerry can' },
  toolbox: { half: [0.25, 0.14, 0.11], mass: 9, displaces: 0.0014, name: 'toolbox' },
  // Alaska requires survival gear aboard: food, an axe, a sleeping bag, snowshoes, a first-aid kit.
  crate: { half: [0.3, 0.2, 0.2], mass: 12, displaces: 0.06, name: 'survival kit' },
  // An armful of broken limbs, or of green spruce boughs cut for their smoke.
  firewood: { half: [0.32, 0.12, 0.14], mass: 8, displaces: 0.015, name: 'firewood' },
  // A short scoop shovel with a D handle, a pair of snowshoes, and one spruce board of the two carried.
  shovel: { half: [0.13, 0.045, 0.53], mass: 1.9, displaces: 0.0009, name: 'shovel' },
  snowshoes: { half: [0.14, 0.04, 0.35], mass: 2.2, displaces: 0.004, name: 'snowshoes' },
  planks: { half: [0.125, 0.019, 0.75], mass: 5.5, displaces: 0.0142, name: 'board' },
}
