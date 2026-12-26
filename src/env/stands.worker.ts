import { worldReady } from '../land'
import { serve } from './lanes'
import { plantPacked } from './plant'

// Install the handler at once. The land can still be loading when the first
// plots arrive, and again whenever the player travels.
serve(async ({ i, j }: { id: number; i: number; j: number }) => {
  if (worldReady) await worldReady
  const data = plantPacked(i, j)
  return { result: { data }, transfer: [data.buffer] }
})
