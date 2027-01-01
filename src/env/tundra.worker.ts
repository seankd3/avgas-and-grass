import { cacheGet, cacheSet } from '../bootCache'
import { growth, mineralBeds } from './tundra'

const CACHE_KEY = 'tundra:beds-6x1024'
const EXPECTED_BYTES = 4 * 1024 * 1024 * 6

;(async () => {
  const hit = await cacheGet(CACHE_KEY)
  if (hit && hit.byteLength === EXPECTED_BYTES) {
    const bytes = new Uint8Array(hit)
    self.postMessage({ part: 'all', bytes }, { transfer: [bytes.buffer] })
    return
  }
  // Build & send gravel + litter first so the runway shows grain right away.
  const mineral = mineralBeds()
  const mineralCopy = mineral.slice()
  self.postMessage({ part: 'mineral', bytes: mineralCopy }, { transfer: [mineralCopy.buffer] })
  const plant = growth()
  const combined = new Uint8Array(EXPECTED_BYTES)
  combined.set(mineral, 0)
  combined.set(plant, mineral.length)
  void cacheSet(CACHE_KEY, combined)
  self.postMessage({ part: 'growth', bytes: plant }, { transfer: [plant.buffer] })
})()
