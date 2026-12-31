import type { Season } from '../../wilderness/seasons'

/** For what marks the ground from afar: shot striking it. The tracks lend their pen, and the season they mark in, when they are made. */
export const scars = { press: undefined as ((x: number, z: number) => void) | undefined, season: undefined as (() => Season) | undefined }
