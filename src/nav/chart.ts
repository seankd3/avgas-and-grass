import { strips } from '../land'
import { worldWorker } from '../worldsim'
import { projection } from './course'

export const chartGrid = projection(strips)
export type Chart = { sheet: ImageBitmap; water: ImageBitmap }

// The module is replaced with land.ts on a terrain edit. Share the print across
// both instruments and reuse it on aircraft rebuilds.
let cached: Promise<Chart> | undefined
export function chart() {
  return cached ??= new Promise<Chart>((resolve, reject) => {
    const worker = worldWorker(name => new Worker(new URL('./chart.worker.ts', import.meta.url), { type: 'module', name }), true)
    worker.onmessage = ({ data }) => {
      worker.terminate()
      resolve(data)
    }
    worker.onerror = e => {
      worker.terminate()
      cached = undefined
      reject(e)
    }
  })
}
