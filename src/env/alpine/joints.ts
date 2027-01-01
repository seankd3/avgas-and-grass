import * as T from 'three'
import { clamp, random, smooth } from '../../land'

// Seamless stratified fractured rock. RG store the surface gradient, B stores
// crevice/bedding cavity AO, and A stores mineral/strata lithology. Used both
// at macro mountain scale (bedding ribs and couloirs) and close cliff scale.
export function jointMapBytes() {
  const size = 512, cells = 12, pitch = size / cells
  const rng = random(8137)
  const vorHeight = new Float32Array(size * size)
  const vorMineral = new Float32Array(size * size)
  const height = new Float32Array(size * size)
  const cavity = new Float32Array(size * size)
  const data = new Uint8Array(size * size * 4)
  const nearest = new Float32Array(height.length).fill(Infinity)
  const second = new Float32Array(height.length).fill(Infinity)
  const at = (x: number, y: number) => (x & (size - 1)) + (y & (size - 1)) * size
  for (let i = 0; i < cells * cells; i++) {
    const x = (i % cells + rng()) * pitch
    const y = (Math.floor(i / cells) + rng()) * pitch
    const mineral = rng()
    const tilt = rng() - 0.5, dip = rng() - 0.5
    const radius = Math.ceil(1.8 * pitch)
    for (let v = Math.floor(y) - radius; v <= y + radius; v++) {
      for (let u = Math.floor(x) - radius; u <= x + radius; u++) {
        const k = at(u, v)
        const dx = u - x, dy = v - y
        const d = dx * dx + dy * dy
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
  for (let y = 0; y < size; y++) {
    const vn = y / size
    for (let x = 0; x < size; x++) {
      const k = at(x, y)
      const un = x / size
      // Domain-warp Voronoi lookups with periodic tectonic folding so fracture
      // lines bend organically instead of reading as straight polygonal cells.
      const wx = Math.round(
        15 * Math.sin(tau * (vn * 2 + 0.19)) +
        7 * Math.cos(tau * (un * 3 - vn * 2 + 0.43)) +
        3.5 * Math.sin(tau * (un * 7 + vn * 5)),
      )
      const wy = Math.round(
        13 * Math.sin(tau * (un * 2 - 0.31)) +
        6 * Math.sin(tau * (vn * 3 + un * 2 + 0.11)) +
        3.5 * Math.cos(tau * (un * 5 - vn * 7)),
      )
      const wk = at(x + wx, y + wy)
      // Broad folded sedimentary/metamorphic bedding ledges along horizontal V.
      const fold = 0.055 * Math.sin(tau * (un * 2 + 0.17)) + 0.022 * Math.sin(tau * (un * 4 - vn + 0.61))
      const bedPhase = (vn + fold) * 8
      const bedSaw = bedPhase - Math.floor(bedPhase)
      const bedLedge = smooth(0, 0.22, bedSaw) * (1 - 0.48 * smooth(0.72, 1, bedSaw))
      const bedCrack = 1 - smooth(0, 0.14, Math.min(bedSaw, 1 - bedSaw))
      // Bold erosion couloirs and rock buttresses running down steep faces (along V).
      const warp = 0.048 * Math.sin(tau * (vn * 2 + 0.31)) + 0.020 * Math.cos(tau * (vn * 5 - un * 2))
      const chuteWave = 0.5 + 0.5 * Math.sin(tau * ((un + warp) * 5 + 0.13))
      const chuteRib = smooth(0.18, 0.86, chuteWave)
      const chuteTrough = 1 - smooth(0.0, 0.32, chuteWave)
      // Nested cross-bed micro-fracture ribs for raking sunlight.
      const rib = 0.5 + 0.5 * Math.sin(tau * (un * 17 + vn * 6 + 0.25 * Math.sin(tau * vn * 3)))
      const edge = (Math.sqrt(second[wk]) - Math.sqrt(nearest[wk])) / pitch
      const jointCrack = (1 - smooth(0, 0.24, edge)) * (0.45 + 0.55 * (1 - chuteRib * 0.45))
      height[k] =
        vorHeight[wk] * 1.25 +
        bedLedge * 1.5 +
        chuteRib * 1.3 +
        (rib - 0.5) * 0.35 -
        2.7 * jointCrack -
        1.1 * bedCrack -
        1.2 * chuteTrough
      cavity[k] = clamp(1 - 0.52 * jointCrack - 0.24 * bedCrack - 0.22 * chuteTrough)
      const slabMineral = vorMineral[wk]
      const strataBand = 0.5 + 0.5 * Math.sin(tau * (vn * 5 + fold * 3 + 0.23))
      const couloirTone = 0.5 + 0.5 * Math.sin(tau * ((un + warp) * 3 + 0.41))
      data[4 * k + 2] = 255 * cavity[k]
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

export function jointMap() {
  const map = new T.DataTexture(jointMapBytes(), 512, 512)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 2
  map.needsUpdate = true
  return map
}
