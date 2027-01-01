// Builds deterministic procedural textures (surfaceNoise, crownAtlas, jointMap,
// waveSlopes, and 128^3 cloud billows) off the main thread, with IndexedDB caching
// so repeat loads restore all five in milliseconds.

import { cacheGet, cacheSet } from '../bootCache'
import { surfaceNoiseBytes } from './weather'
import { crownAtlasBytes } from './canopy'
import { jointMapBytes } from './alpine/joints'
import { waveSlopesBytes } from './water/textures'
import { billows } from '../weather/clouds'
import { rankedNoise } from '../render/wear'
import { opticsTableBytes } from '../sky/optics'

type Kind = 'surfaceNoise' | 'crownAtlas' | 'jointMap' | 'waveSlopes' | 'cloudBillows' | 'wearNoise' | 'optics'

const specs: Record<Kind, { expected: number; build: () => Uint8Array }> = {
  surfaceNoise: { expected: 512 * 512 * 4, build: () => surfaceNoiseBytes(512) },
  crownAtlas: { expected: 512 * 512 * 4, build: () => crownAtlasBytes() },
  jointMap: { expected: 512 * 512 * 4, build: () => jointMapBytes() },
  waveSlopes: { expected: 512 * 512 * 4, build: () => waveSlopesBytes(512) },
  cloudBillows: { expected: 128 * 128 * 128, build: () => billows() },
  wearNoise: { expected: 256 * 256 * 4, build: () => rankedNoise(256) },
  optics: { expected: 256 * 4 * 4 * 2, build: () => opticsTableBytes() },
}

async function loadOrBuild(kind: Kind) {
  const { expected, build } = specs[kind]
  const key = `proctex:${kind}`
  const hit = await cacheGet(key)
  if (hit && hit.byteLength === expected) {
    const bytes = new Uint8Array(hit)
    self.postMessage({ kind, bytes }, { transfer: [bytes.buffer] })
    return
  }
  const bytes = build()
  void cacheSet(key, bytes)
  const copy = bytes.slice()
  self.postMessage({ kind, bytes: copy }, { transfer: [copy.buffer] })
}

self.onmessage = async ({ data }: MessageEvent<{ kinds: Kind[] }>) => {
  for (const kind of data.kinds) {
    try {
      await loadOrBuild(kind)
    } catch {
      // Main thread retains its coarse placeholder on unexpected worker failure.
    }
  }
  self.postMessage({ done: true })
}
