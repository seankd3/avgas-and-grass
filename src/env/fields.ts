import * as T from 'three'
import { region } from '../worldsim'

// 40 m texels centred on every second node from -22000 through +22000.
// Sample both maps at (worldXZ + 22020.) / 44040., with v increasing south.
// These are linear data textures. Only the terrain material owns their lifetime.
const side = 1101
const count = side * side
const stride = 2 * side - 1
const cells = stride * stride

function texture(bytes: Uint8Array, size: number) {
  const map = new T.DataTexture(bytes, size, size, T.RGBAFormat, T.UnsignedByteType)
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// 40 m texels centred on every second 20 m node (1101 x 1101), matching hydro
// and surface UVs at (p + 22020) / 44040. Normals and fine concavity are still
// differentiated over the 20 m immediate neighbours so narrow gullies and arêtes
// stay sharp at 4x lower VRAM and GPU cache footprint.
export function buildReliefBytes(head: Uint16Array, water: Uint8Array, fullWidth = stride) {
  const outSide = (fullWidth + 1) >> 1
  const total = fullWidth * fullWidth
  const bed = new Float32Array(total)
  for (let i = 0; i < total; i++) {
    const code = water[i]
    const depth = code === 255 ? 0 : code > 220 ? code - 220 : code
    bed[i] = (head[i] - depth) * 0.1
  }
  const bytes = new Uint8Array(4 * outSide * outSide)
  const last = fullWidth - 1
  for (let oz = 0, p = 0; oz < outSide; oz++) {
    const z = oz * 2
    const z0 = z > 0 ? z - 1 : 0
    const z1 = z < last ? z + 1 : last
    const bz0 = z > 4 ? z - 4 : 0
    const bz1 = z + 4 < last ? z + 4 : last
    const dzSpan = (z1 - z0) * 20
    const row = z * fullWidth
    const rowN = z0 * fullWidth
    const rowS = z1 * fullWidth
    const rowBN = bz0 * fullWidth
    const rowBS = bz1 * fullWidth
    for (let ox = 0; ox < outSide; ox++, p++) {
      const x = ox * 2
      const i = row + x
      const x0 = x > 0 ? x - 1 : 0
      const x1 = x < last ? x + 1 : last
      const bx0 = x > 4 ? x - 4 : 0
      const bx1 = x + 4 < last ? x + 4 : last
      const dxSpan = (x1 - x0) * 20
      const hC = bed[i]
      const hW = bed[row + x0]
      const hE = bed[row + x1]
      const hN = bed[rowN + x]
      const hS = bed[rowS + x]
      const nxRaw = (hW - hE) / dxSpan
      const nzRaw = (hN - hS) / dzSpan
      const inv = 1 / Math.hypot(nxRaw, 1, nzRaw)
      const c20 = Math.max(-1, Math.min(1, (hW + hE + hN + hS - 4 * hC) / 20))
      const c80 = Math.max(
        -1,
        Math.min(1, (bed[row + bx0] + bed[row + bx1] + bed[rowBN + x] + bed[rowBS + x] - 4 * hC) / 80),
      )
      const o = p * 4
      bytes[o] = Math.round((nxRaw * inv * 0.5 + 0.5) * 255)
      bytes[o + 1] = Math.round((nzRaw * inv * 0.5 + 0.5) * 255)
      bytes[o + 2] = Math.round((c20 * 0.5 + 0.5) * 255)
      bytes[o + 3] = Math.round((c80 * 0.5 + 0.5) * 255)
    }
  }
  return bytes
}

export function createTerrainFields() {
  if (!region?.surface) return
  const { habitat, flow, head, water, surface: extra } = region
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
  const hydro = texture(hydroBytes, side)
  const surface = texture(surfaceBytes, side)
  const relief = texture(buildReliefBytes(head, water), side)
  const glacierGrid = extra.subarray(count, 2 * count)
  function hasGlacier(minX: number, minZ: number, maxX: number, maxZ: number) {
    const x0 = Math.max(0, Math.floor((minX - 640 + 22000) / 40))
    const x1 = Math.min(side - 1, Math.ceil((maxX + 640 + 22000) / 40))
    const z0 = Math.max(0, Math.floor((minZ - 640 + 22000) / 40))
    const z1 = Math.min(side - 1, Math.ceil((maxZ + 640 + 22000) / 40))
    if (x0 > x1 || z0 > z1) return false
    for (let z = z0; z <= z1; z++) {
      const row = z * side
      for (let x = x0; x <= x1; x++) {
        if (glacierGrid[row + x] > 12) return true
      }
    }
    return false
  }
  return { hydro, surface, relief, hasGlacier, dispose() { hydro.dispose(); surface.dispose(); relief.dispose() } }
}
