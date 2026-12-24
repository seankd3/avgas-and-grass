import { worldReady } from '../../land'
import { core, erode, type Square } from './erode'
import { finish } from './finish'
import { ground } from './ground'
import { rings } from './rings'

// Raw squares, kept while their neighbours may still need them.
const raw = new Map<string, Square | undefined>()
const most = 40
function square(ring: number, i: number, j: number) {
  const key = ring + ',' + i + ',' + j
  if (raw.has(key)) {
    const s = raw.get(key)
    raw.delete(key)
    raw.set(key, s)
    return s
  }
  const { scale } = rings[ring]
  // The wide ring sees the same land shrunk, and its rocks grow with it.
  const s = erode(i * core, j * core, scale === 1 ? ground : {
    height: (x, z) => ground.height(x * scale, z * scale) / scale,
    site: (x, z) => ground.site(x * scale, z * scale),
  })
  raw.set(key, s)
  if (raw.size > most) raw.delete(raw.keys().next().value!)
  return s
}

self.onmessage = async ({ data: { ring, i, j } }: MessageEvent<{ ring: number; i: number; j: number }>) => {
  if (worldReady) await worldReady
  const near: (Square | undefined)[] = []
  for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) near.push(square(ring, i + a, j + b))
  const tile = finish(near, rings[ring].scale)
  self.postMessage({ ring, i, j, tile }, { transfer: tile ? [tile.heights.buffer, tile.texels.buffer] : [] })
}
