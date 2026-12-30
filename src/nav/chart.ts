import { strips } from '../land'
import { workerName } from '../worldsim'
import { learnNames, type Name } from '../names'
import { projection } from './course'
import type { Shoreline } from './shorelines'

export const chartGrid = projection(strips)
export type Chart = { sheet: ImageBitmap; water: ImageBitmap; near: Shoreline[]; far: Shoreline[]; names: Name[] }

// The module is replaced with land.ts on a terrain edit. Share the print across
// both instruments and reuse it on aircraft rebuilds.
let cached: Promise<Chart> | undefined
export function chart() {
  return cached ??= new Promise<Chart>((resolve, reject) => {
    const worker = new Worker(new URL('./chart.worker.ts', import.meta.url), { type: 'module', name: workerName('world-sim-chart') })
    worker.onmessage = ({ data }) => {
      worker.terminate()
      learnNames(data.names)
      resolve(data)
    }
    worker.onerror = e => {
      worker.terminate()
      cached = undefined
      reject(e)
    }
  })
}
