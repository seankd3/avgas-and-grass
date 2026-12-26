import type { sampleSurface } from '../src/surface'
import type { Going } from '../src/sim/soft'

// Lays any ground under the home strip. going.test.ts and tools/going.mjs put `lay` in the place of `sampleSurface`.

export const packed = { kind: 'gravel', compaction: 0.92, moisture: 0 } as const
export const turf = { kind: 'tundra', compaction: 0, moisture: 0 } as const
export type Ground = { going: Partial<Going>; on: typeof packed | typeof turf }
export const laid: { on?: Ground['on'] } = {}
type Sample = typeof sampleSurface
/** The real sum for the ground asked for, taken from open tundra beside the strip when it is turf. */
export const lay = (real: Sample): Sample => (x, z, wet, y, water, ice) =>
  laid.on?.kind === 'tundra' ? { ...real(x + 60, z, wet, 20, water, ice), ...laid.on, moisture: wet ?? 0 } : real(x, z, wet, y, water, ice)
