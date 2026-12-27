import { worldReady } from '../../land'
import { trailsReady } from '../../wildlife/trails'
import { serve } from '../lanes'
import { layers, plot } from './scrubPlots'

serve(async ({ i, j, layer }: { id: number; i: number; j: number; layer: number }) => {
  if (worldReady) await Promise.all([worldReady, trailsReady])
  const result = plot(i, j, layers[layer])
  return { result, transfer: [result.plants.buffer, result.ends.buffer] }
})
