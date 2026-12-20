import * as T from 'three'
import { clamp, random, smooth } from '../../land'

const size = 512
export const jointBytes = size * size * 4

// Seamless stratified fractured rock. RG store the surface gradient, B stores
// crevice/bedding cavity AO, and A stores mineral/strata lithology. Used both
// at macro mountain scale (bedding ribs and couloirs) and close cliff scale.
export function jointPixels() {
  const mask = size - 1, cells = 12, pitch = size / cells
  const rng = random(8137)
  const vorHeight = new Float32Array(size * size)
  const vorMineral = new Float32Array(size * size)
  const height = new Float32Array(size * size)
  const data = new Uint8Array(jointBytes)
  const nearest = new Float32Array(height.length).fill(Infinity)
  const second = new Float32Array(height.length).fill(Infinity)
  const at = (x: number, y: number) => (x & mask) + (y & mask) * size
  // A texel has a site in its own cell and one across its closest edge.
  // In cell units that edge is t <= 1/2 away, so the second site is at most
  // sqrt((1 + t)^2 + (1 - t)^2) <= sqrt(2.5) away. Scan only that disk.
  const radius = Math.ceil(Math.sqrt(2.5) * pitch)
  for (let i = 0; i < cells * cells; i++) {
    const x = (i % cells + rng()) * pitch
    const y = (Math.floor(i / cells) + rng()) * pitch
    const mineral = rng()
    const tilt = rng() - 0.5, dip = rng() - 0.5
    for (let v = Math.ceil(y - radius); v <= y + radius; v++) {
      const row = (v & mask) * size
      const dy = v - y
      const dy2 = dy * dy
      const span = Math.sqrt(radius * radius - dy2)
      for (let u = Math.ceil(x - span); u <= x + span; u++) {
        const k = row + (u & mask)
        const dx = u - x
        const d = dx * dx + dy2
        if (d >= second[k]) continue
        if (d >= nearest[k]) {
          second[k] = d
          continue
        }
        second[k] = nearest[k]
        nearest[k] = d
        vorHeight[k] = mineral * 3.6 + (dx * tilt + dy * dip) * 0.36
        vorMineral[k] = mineral
      }
    }
  }
  const tau = Math.PI * 2
  // Integer frequencies sample just one period of phases on this grid.
  // Keep the waves in double precision until the original rounding steps.
  const wave = (sample: (t: number) => number) => Float64Array.from({ length: size }, (_, i) => sample(i / size))
  const sin = wave(t => Math.sin(tau * t))
  const cos = wave(t => Math.cos(tau * t))
  const bendX = wave(t => 7 * Math.cos(tau * (t + 0.43)))
  const bendY = wave(t => 6 * Math.sin(tau * (t + 0.11)))
  const shiftY = wave(u => 13 * Math.sin(tau * (u * 2 - 0.31)))
  const foldX = wave(u => 0.055 * Math.sin(tau * (u * 2 + 0.17)))
  const foldXY = wave(t => 0.022 * Math.sin(tau * (t + 0.61)))
  for (let y = 0; y < size; y++) {
    const vn = y / size
    const shiftX = 15 * Math.sin(tau * (vn * 2 + 0.19))
    const warpY = 0.048 * Math.sin(tau * (vn * 2 + 0.31))
    const ribOffset = 0.25 * Math.sin(tau * vn * 3)
    for (let x = 0; x < size; x++) {
      const k = y * size + x
      const un = x / size
      // Domain-warp Voronoi lookups with periodic tectonic folding so fracture
      // lines bend organically instead of reading as straight polygonal cells.
      const wx = Math.round(shiftX + bendX[(x * 3 - y * 2) & mask] + 3.5 * sin[(x * 7 + y * 5) & mask])
      const wy = Math.round(shiftY[x] + bendY[(y * 3 + x * 2) & mask] + 3.5 * cos[(x * 5 - y * 7) & mask])
      const wk = at(x + wx, y + wy)
      // Broad folded sedimentary/metamorphic bedding ledges along horizontal V.
      const fold = foldX[x] + foldXY[(x * 4 - y) & mask]
      const bedPhase = (vn + fold) * 8
      const bedSaw = bedPhase - Math.floor(bedPhase)
      const bedLedge = smooth(0, 0.22, bedSaw) * (1 - 0.48 * smooth(0.72, 1, bedSaw))
      const bedCrack = 1 - smooth(0, 0.14, Math.min(bedSaw, 1 - bedSaw))
      // Bold erosion couloirs and rock buttresses running down steep faces (along V).
      const warp = warpY + 0.020 * cos[(y * 5 - x * 2) & mask]
      const chuteWave = 0.5 + 0.5 * Math.sin(tau * ((un + warp) * 5 + 0.13))
      const chuteRib = smooth(0.18, 0.86, chuteWave)
      const chuteTrough = 1 - smooth(0.0, 0.32, chuteWave)
      // Nested cross-bed micro-fracture ribs for raking sunlight.
      const rib = 0.5 + 0.5 * Math.sin(tau * (un * 17 + vn * 6 + ribOffset))
      const edge = (Math.sqrt(second[wk]) - Math.sqrt(nearest[wk])) / pitch
      const jointCrack = (1 - smooth(0, 0.24, edge)) * (0.45 + 0.55 * (1 - chuteRib * 0.45))
      height[k] =
        vorHeight[wk] +
        bedLedge * 3.2 +
        chuteRib * 3.1 +
        (rib - 0.5) * 1.25 -
        2.7 * jointCrack -
        2.4 * bedCrack -
        2.9 * chuteTrough
      const cavity = Math.fround(clamp(1 - 0.46 * jointCrack - 0.42 * bedCrack - 0.44 * chuteTrough))
      const slabMineral = vorMineral[wk]
      const strataBand = 0.5 + 0.5 * Math.sin(tau * (vn * 5 + fold * 3 + 0.23))
      const couloirTone = 0.5 + 0.5 * Math.sin(tau * ((un + warp) * 3 + 0.41))
      data[4 * k + 2] = 255 * cavity
      data[4 * k + 3] = 255 * clamp(0.40 * slabMineral + 0.36 * strataBand + 0.24 * couloirTone)
    }
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = at(x, y)
      const gx = (height[at(x - 1, y)] - height[at(x + 1, y)]) * 0.55 +
        (height[at(x - 2, y)] - height[at(x + 2, y)]) * 0.35
      const gy = (height[at(x, y - 1)] - height[at(x, y + 1)]) * 0.55 +
        (height[at(x, y - 2)] - height[at(x, y + 2)]) * 0.35
      data[k * 4] = 255 * clamp(0.5 + gx * 0.48)
      data[k * 4 + 1] = 255 * clamp(0.5 + gy * 0.48)
    }
  return data
}

export function jointMap(data = jointPixels()) {
  const map = new T.DataTexture(data, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
