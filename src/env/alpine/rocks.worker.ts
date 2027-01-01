import { worldReady } from '../../land'
import { trailsReady } from '../../wildlife/trails'
import { serve } from '../lanes'
import { setLoad, type Load } from './flow'
import { layPlot, packPlot, type Order } from './rocks'

serve(async (order: Order & { id: number }) => {
  if (worldReady) await Promise.all([worldReady, trailsReady])
  const plot = packPlot(layPlot(order))
  return { result: { plot }, transfer: [plot.buffer] }
})
// The page sends its map of the rock on the ice before the first plot that needs it.
self.addEventListener('message', ({ data }: MessageEvent<{ load?: Load }>) => {
  if ('load' in data) setLoad(data.load)
})
