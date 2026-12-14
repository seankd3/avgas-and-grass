import * as land from '../land'
import { plantPacked } from './plant'

// Install the handler immediately. Simulated watersheds can still be loading
// when the first plots arrive, while the analytic map is ready synchronously.
const { worldReady } = land as typeof land & { worldReady?: Promise<void> }
self.onmessage = async ({ data: { id, i, j } }) => {
  if (worldReady) await worldReady
  const data = plantPacked(i, j)
  self.postMessage({ id, data }, { transfer: [data.buffer] })
}
