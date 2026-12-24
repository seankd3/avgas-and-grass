import * as T from 'three'
import { coverWidth, region, surveyWidth, surveyStep } from '../worldsim'

// 20 m texels centred on nodes from -22000 through +22000. Sample both maps
// at (worldXZ + 22010.) / 44020., with v increasing south. These are linear
// data textures. Only the terrain material owns their lifetime.
const side = coverWidth
const count = side * side

function texture(bytes: Uint8Array, size: number) {
  const map = new T.DataTexture(bytes, size, size, T.RGBAFormat, T.UnsignedByteType)
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

const bearings = Array.from({ length: 8 }, (_, k) => [Math.cos((k * Math.PI) / 4), Math.sin((k * Math.PI) / 4)])
const openRanges = [3, 9, 27]

// One 10 m texel per survey node (4401 x 4401). Sample at (worldXZ + 22005) /
// 44010. Distant gullies and ribs are drawn from these normals long after the
// mesh has dropped them, so half resolution reads as melted hillsides.
// RG normal, B concavity over 10 and 40 m, A how much sky the ground sees.
export function buildReliefBytes(head: Uint16Array, water: Uint8Array, side = surveyWidth, step = surveyStep) {
  const total = side * side
  const bed = new Float32Array(total)
  for (let i = 0; i < total; i++) {
    const code = water[i]
    const depth = code === 255 ? 0 : code > 220 ? code - 220 : code
    bed[i] = (head[i] - depth) * 0.1
  }
  const bytes = new Uint8Array(4 * total)
  const last = side - 1
  // Sky visibility changes slowly. Measure every fourth node and interpolate.
  const pitch = 4, open = Math.ceil(last / pitch) + 1
  const sky = new Float32Array(open * open)
  const clip = (n: number) => (n < 0 ? 0 : n > last ? last : n)
  for (let v = 0; v < open; v++)
    for (let u = 0; u < open; u++) {
      const x = Math.min(last, u * pitch), z = Math.min(last, v * pitch), h = bed[z * side + x]
      let blocked = 0
      for (const [dx, dz] of bearings) {
        let rise = 0
        for (const r of openRanges) {
          const far = bed[clip(z + Math.round(dz * r)) * side + clip(x + Math.round(dx * r))]
          if ((far - h) / (r * step) > rise) rise = (far - h) / (r * step)
        }
        // sin² of the horizon angle is the share of a diffuse sky it hides.
        blocked += (rise * rise) / (1 + rise * rise)
      }
      sky[v * open + u] = 255 * (1 - blocked / bearings.length)
    }
  // Rounding, clamping and the 0..255 scale in one step, five million times.
  const signed = (n: number) => (n <= -1 ? 0 : n >= 1 ? 255 : (n * 127.5 + 128) | 0)
  for (let z = 0, i = 0; z < side; z++) {
    const zn = z > 0 ? z - 1 : 0, zs = z < last ? z + 1 : last
    const north = zn * side, south = zs * side, farN = clip(z - 4) * side, farS = clip(z + 4) * side
    const row = z * side, dz = 1 / ((zs - zn) * step)
    const v = Math.floor(z / pitch), fz = z / pitch - v
    const upper = v * open, lower = Math.min(open - 1, v + 1) * open
    for (let x = 0; x < side; x++, i++) {
      const xw = x > 0 ? x - 1 : 0, xe = x < last ? x + 1 : last
      const h = bed[i], w = bed[row + xw], e = bed[row + xe], n = bed[north + x], s = bed[south + x]
      const nx = (w - e) / ((xe - xw) * step), nz = (n - s) * dz
      const inv = 1 / Math.sqrt(nx * nx + 1 + nz * nz)
      const o = i * 4
      bytes[o] = signed(nx * inv)
      bytes[o + 1] = signed(nz * inv)
      let near = (w + e + n + s - 4 * h) / step
      let far = (bed[row + (x > 4 ? x - 4 : 0)] + bed[row + (x + 4 < last ? x + 4 : last)] + bed[farN + x] + bed[farS + x] - 4 * h) / (4 * step)
      near = near < -1 ? -1 : near > 1 ? 1 : near
      far = far < -1 ? -1 : far > 1 ? 1 : far
      bytes[o + 2] = signed(near * 0.65 + far * 0.75)
      const u = x >> 2, fx = (x & 3) * 0.25, u1 = u + 1 < open ? u + 1 : u
      const top = sky[upper + u] + (sky[upper + u1] - sky[upper + u]) * fx
      const bottom = sky[lower + u] + (sky[lower + u1] - sky[lower + u]) * fx
      bytes[o + 3] = (top + (bottom - top) * fz + 0.5) | 0
    }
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
  const hydro = texture(hydroBytes, side)
  const surface = texture(surfaceBytes, side)
  const relief = texture(buildReliefBytes(head, water), surveyWidth)
  return { hydro, surface, relief, dispose() { hydro.dispose(); surface.dispose(); relief.dispose() } }
}
