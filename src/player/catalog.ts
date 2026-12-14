import type { Kind } from './inventory'

// Physical size (half extents in metres, x across, y up, z along the length) and mass of each item.
export const catalog: Record<Kind, { half: [number, number, number]; mass: number; name: string }> = {
  shotgun: { half: [0.04, 0.1, 0.58], mass: 3.4, name: 'pump shotgun' },
  revolver: { half: [0.02, 0.085, 0.12], mass: 1.4, name: 'revolver' },
  jerrycan: { half: [0.085, 0.235, 0.175], mass: 4, name: 'jerry can' },
  toolbox: { half: [0.25, 0.14, 0.11], mass: 9, name: 'toolbox' },
  crate: { half: [0.3, 0.2, 0.2], mass: 12, name: 'supply crate' },
}
