import * as T from 'three'
import { region } from '../worldsim'

// 40 m texels centred on every second node from -22000 through +22000.
// Sample both maps at (worldXZ + 22020.) / 44040., with v increasing south.
// These are linear data textures. Only the terrain material owns their lifetime.
const side = 1101
const count = side * side
const stride = 2 * side - 1
const cells = stride * stride

function texture(bytes: Uint8Array) {
  const map = new T.DataTexture(bytes, side, side, T.RGBAFormat, T.UnsignedByteType)
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

export function createTerrainFields() {
  if (!region?.surface) return
  const { habitat, flow, surface: extra } = region
  if (extra.length !== 2 * count) throw Error('Invalid world surface data')
  const hydroBytes = new Uint8Array(4 * count)
  const surfaceBytes = new Uint8Array(4 * count)
  const linear = Uint8Array.from({ length: 16 }, (_, k) => Math.round(k * k * 255 / 225))
  for (let z = 0, p = 0; z < side; z++) {
    for (let x = 0; x < side; x++, p++) {
      const i = 2 * (z * stride + x)
      // Preserve narrow channels between decimated samples. The three low
      // bits hold direction and must never influence interpolated discharge.
      const next = i + (x === side - 1 ? 0 : 1)
      const south = z === side - 1 ? 0 : stride
      const area = Math.max(flow[i],flow[next],flow[i + south],flow[next + south]) >>> 3
      const age = habitat[8 * cells + i]
      const offset = p * 4
      hydroBytes[offset] = Math.round(area * 255 / 31)
      hydroBytes[offset + 1] = linear[habitat[6 * cells + i] & 15] // moisture
      hydroBytes[offset + 2] = linear[habitat[7 * cells + i] & 15] // soil
      hydroBytes[offset + 3] = (extra[p] & 15) * 17 // sediment
      surfaceBytes[offset] = (extra[p] >>> 4) * 17 // snow
      surfaceBytes[offset + 1] = extra[count + p] // glacier
      surfaceBytes[offset + 2] = linear[habitat[5 * cells + i] & 15] // rock and scree
      surfaceBytes[offset + 3] = Math.round(255 * Math.max(0, 1 - age / 42)) // burn
    }
  }
  const hydro = texture(hydroBytes)
  const surface = texture(surfaceBytes)
  return { hydro, surface, dispose() { hydro.dispose(); surface.dispose() } }
}
