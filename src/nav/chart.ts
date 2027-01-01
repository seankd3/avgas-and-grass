import { strips } from '../land'
import { held, sharing, workerName, worldComplete } from '../worldsim'
import { learnNames, type Name } from '../names'
import { projection } from './course'

export const chartGrid = projection(strips)
export type Chart = { sheet: ImageBitmap; water: ImageBitmap; names: Name[] }

// The module is replaced with land.ts on a terrain edit. Share the print across
// both instruments and reuse it on aircraft rebuilds.
let cached: Promise<Chart> | undefined
export function chart() {
  return cached ??= (async () => {
    // Wait until full home survey & chart have streamed in so chart.worker never
    // competes with Frame 0 or re-downloads 17 MB of tiles when SharedArrayBuffer is available.
    if (worldComplete) await worldComplete
    return new Promise<Chart>((resolve, reject) => {
      const worker = new Worker(new URL('./chart.worker.ts', import.meta.url), {
        type: 'module',
        name: sharing ? 'world-sim-shared' : workerName('world-sim-chart'),
      })
      worker.onmessage = ({ data }) => {
        worker.terminate()
        learnNames(data.names)
        resolve(data)
      }
      worker.onerror = (e) => {
        worker.terminate()
        cached = undefined
        reject(e)
      }
      if (sharing) worker.postMessage({ land: held() })
    })
  })()
}
