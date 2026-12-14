import * as T from 'three'
import { clamp, random, smooth } from '../../land'

// Seamless broken slabs. Store the surface gradient, distance from a joint
// and a mineral value per slab. The icefall stretches these same fractures
// across the flow. Bake once so neither material searches for cells per pixel.
export function jointMap() {
  const size = 512, cells = 16, pitch = size / cells
  const rng = random(8137)
  const height = new Float32Array(size * size)
  const data = new Uint8Array(size * size * 4)
  const nearest = new Float32Array(height.length).fill(Infinity)
  const second = new Float32Array(height.length).fill(Infinity)
  const at = (x: number, y: number) => (x & (size - 1)) + (y & (size - 1)) * size
  for (let i = 0; i < cells * cells; i++) {
    const x = (i % cells + rng()) * pitch
    const y = (Math.floor(i / cells) + rng()) * pitch
    const mineral = rng()
    const tilt = rng() - 0.5, dip = rng() - 0.5
    const radius = 2 * pitch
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
        height[k] = mineral * 3 + (dx * tilt + dy * dip) * 0.45
        data[4 * k + 3] = mineral * 255
      }
    }
  }
  for (let k = 0; k < height.length; k++) {
    const edge = (Math.sqrt(second[k]) - Math.sqrt(nearest[k])) / pitch
    data[4 * k + 2] = 255 * clamp(edge * 2)
    height[k] -= 3 * (1 - smooth(0, 0.28, edge))
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = at(x, y)
      data[k * 4] = 255 * clamp(0.5 + (height[at(x - 1, y)] - height[at(x + 1, y)]) * 0.32)
      data[k * 4 + 1] = 255 * clamp(0.5 + (height[at(x, y - 1)] - height[at(x, y + 1)]) * 0.32)
    }
  const map = new T.DataTexture(data, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}
