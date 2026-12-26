import * as land from '../land'
import { serve } from './lanes'
import { plantPacked } from './plant'
import { trailsReady } from '../wildlife/trails'

// Install the handler immediately. Simulated watersheds can still be loading
// when the first plots arrive, while the analytic map is ready synchronously.
const { worldReady } = land as typeof land & { worldReady?: Promise<void> }
serve(async ({ i, j }: { id: number; i: number; j: number }) => {
  if (worldReady) await Promise.all([worldReady, trailsReady])
  const data = plantPacked(i, j)
  return { result: { data }, transfer: [data.buffer] }
})
