import { surveyAltitude, worldReady } from '../../land'
import { trailsReady } from '../../wildlife/trails'
import { serve } from '../lanes'
import { coverPlots } from './coverPlots'
import type { Request } from './nursery'
import { layers, plot } from './scrubPlots'
import { grassLayers, grassPlot } from './swardPlots'

let cover: ReturnType<typeof coverPlots> | undefined
// Orders carry a number. The shapes of the plants come first and carry none.
self.addEventListener('message', ({ data }: MessageEvent<{ prints?: Float32Array[] }>) => {
  if (data.prints) cover = coverPlots(surveyAltitude, data.prints)
})

serve(async ({ kind, i, j, layer }: Request & { id: number }) => {
  if (worldReady) await Promise.all([worldReady, trailsReady])
  if (kind === 'scrub') {
    const result = plot(i, j, layers[layer])
    return { result, transfer: [result.plants.buffer, result.ends.buffer] }
  }
  if (kind === 'grass') {
    const result = grassPlot(i, j, grassLayers[layer])
    return { result, transfer: [result.data.buffer] }
  }
  const result = cover!(i, j, layer === 1)
  return { result, transfer: [result.meshIdx.buffer, result.matrices.buffer] }
})
