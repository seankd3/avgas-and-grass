import { worldReady } from '../../land'
import type { LandMove } from '../../worldsim'
import { core, erode, type Square } from './erode'
import { finish } from './finish'
import { ground } from './ground'
import { rings } from './rings'

// Raw squares, kept while their neighbours may still need them.
const raw = new Map<string, Square | undefined>()
const most = 60
const grounds = rings.map(r => ground(r.scale))
function square(ring: number, i: number, j: number) {
  const key = ring + ',' + i + ',' + j
  if (raw.has(key)) {
    const s = raw.get(key)
    raw.delete(key)
    raw.set(key, s)
    return s
  }
  const s = erode(i * core, j * core, grounds[ring])
  raw.set(key, s)
  if (raw.size > most) raw.delete(raw.keys().next().value!)
  return s
}

self.onmessage = async ({ data }: MessageEvent<{ ring: number; i: number; j: number } | LandMove>) => {
  if ('land' in data || 'trailsBytes' in data) return // worldsim.ts / trails.ts sees to it
  const { ring, i, j } = data
  let tile: ReturnType<typeof finish>
  // Always answer. A square that fails stays as smooth as the survey, and the
  // worker goes on to the next.
  try {
    if (worldReady) await worldReady
    const near: (Square | undefined)[] = []
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) near.push(square(ring, i + a, j + b))
    tile = finish(near, rings[ring].scale, rings[ring].gain)
  } catch (error) {
    console.error('Could not work the ground at', ring, i, j, error)
  }
  self.postMessage({ ring, i, j, tile }, { transfer: tile ? [tile.heights.buffer, tile.texels.buffer] : [] })
}
