import * as T from 'three'
import { townGap } from '../clearings'
import { surveyLimit } from '../land'
import { coverWidth, region, surveyWidth } from '../worldsim'
import { buildReliefBytes } from './relief'

// 20 m texels centred on nodes from -22000 through +22000. Sample both maps
// at (worldXZ + 22010.) / 44020., with v increasing south. These are linear
// data textures. Only the terrain material owns their lifetime.
const side = coverWidth, broad = 2 * surveyLimit / (side - 1)
const count = side * side

function texture(bytes: Uint8Array, size: number) {
  const map = new T.DataTexture(bytes, size, size, T.RGBAFormat, T.UnsignedByteType)
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Five million normals take a good part of a second, so the page works them out
// beside the rest of the loading. Until then the ground reads as level.
function reliefTexture(head: Uint16Array, water: Uint8Array) {
  if (typeof Worker === 'undefined') return texture(buildReliefBytes(head, water), surveyWidth)
  const map = texture(new Uint8Array([128, 128, 128, 255]), 1)
  const worker = new Worker(new URL('./relief.worker.ts', import.meta.url), { type: 'module' })
  const show = (bytes: Uint8Array) => {
    worker.terminate()
    // A texture cannot change size once it is on the card.
    map.dispose()
    map.image = { data: bytes, width: surveyWidth, height: surveyWidth }
    map.needsUpdate = true
  }
  worker.onmessage = ({ data }: MessageEvent<Uint8Array>) => show(data)
  worker.onerror = () => show(buildReliefBytes(head, water))
  worker.postMessage({ head, water })
  return map
}

/** Side of the nearest road, then half its width, at the 20 m nodes. */
function wayBytes(ways?: Uint8Array) {
  const bytes = new Uint8Array(2 * count).fill(255)
  if (ways) for (let i = 0; i < count; i++) {
    bytes[2 * i] = ways[i]
    bytes[2 * i + 1] = ways[count + i]
  }
  return bytes
}

export function createTerrainFields() {
  if (!region?.surface) return
  const { habitat, flow, glacier, head, water, surface: extra } = region
  if (extra.length !== 2 * count) throw Error('Invalid world surface data')
  const hydroBytes = new Uint8Array(4 * count)
  const surfaceBytes = new Uint8Array(4 * count)
  const linear = Uint8Array.from({ length: 16 }, (_, k) => Math.round(k * k * 255 / 225))
  // The three low bits of flow hold direction and must never influence
  // interpolated discharge.
  for (let i = 0, o = 0; i < count; i++, o += 4) {
    hydroBytes[o] = Math.round(((flow[i] >>> 3) * 255) / 31)
    hydroBytes[o + 1] = linear[habitat[6 * count + i] & 15] // moisture
    hydroBytes[o + 2] = linear[habitat[7 * count + i] & 15] // soil
    hydroBytes[o + 3] = extra[i] // river gravel and outwash
    surfaceBytes[o] = extra[count + i] // snow
    surfaceBytes[o + 1] = glacier[i]
    surfaceBytes[o + 2] = linear[habitat[5 * count + i] & 15] // rock and scree
    surfaceBytes[o + 3] = Math.round(255 * Math.max(0, 1 - habitat[8 * count + i] / 42)) // burn
  }
  // People drain the ground they live on: no bog pools under a porch.
  for (const { streets } of region.towns)
    for (const { center, radius } of streets) {
      const at = (n: number) => Math.round((n + surveyLimit) / broad), reach = radius + 24
      for (let j = at(center.z - reach); j <= at(center.z + reach); j++)
        for (let i = at(center.x - reach); i <= at(center.x + reach); i++) {
          if (i < 0 || j < 0 || i >= side || j >= side) continue
          const dry = 105 + 8 * Math.max(0, townGap(i * broad - surveyLimit, j * broad - surveyLimit) - 4), o = 4 * (j * side + i) + 1
          hydroBytes[o] = Math.min(hydroBytes[o], dry)
        }
    }
  const hydro = texture(hydroBytes, side)
  const surface = texture(surfaceBytes, side)
  const relief = reliefTexture(head, water)
  const ways = new T.DataTexture(wayBytes(region.ways), side, side, T.RGFormat, T.UnsignedByteType)
  ways.needsUpdate = true
  return { hydro, surface, relief, ways, dispose() { hydro.dispose(); surface.dispose(); relief.dispose(); ways.dispose() } }
}
