import { worldReady } from '../land'
import { serve } from './lanes'
import { plantPacked } from './plant'
import { trailsReady } from '../wildlife/trails'

// Install the handler at once. The land can still be loading when the first
// plots arrive, and again whenever the player travels.
serve(async ({ i, j }: { id: number; i: number; j: number }) => {
  if (worldReady) await Promise.all([worldReady, trailsReady])
  const data = plantPacked(i, j)
  return { result: { data }, transfer: [data.buffer] }
})
