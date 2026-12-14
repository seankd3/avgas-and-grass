import * as T from 'three'
import { clamp, random } from '../../land'

function tile(bytes: Uint8Array, size: number) {
  const texture = new T.DataTexture(bytes, size, size)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

// Periodic wave trains with a spread of headings. Packing slopes rather than
// normals lets unresolved capillary waves average out in the mip chain.
export function waveSlopes() {
  const n = 256,
    rng = random(709)
  const height = new Float32Array(n * n)
  const sine = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * i) / n))
  for (let i = 0; i < 42; i++) {
    const frequency = 5 + rng() ** 2 * 37,
      angle = (rng() - 0.5) * 2.3
    const dx = Math.round(Math.sin(angle) * frequency)
    const dy = Math.round(Math.cos(angle) * frequency)
    const phase = Math.floor(rng() * n)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        height[y * n + x] += sine[(dx * x + dy * y + phase) & 255] / frequency
  }
  const bytes = new Uint8Array(n * n * 4)
  const at = (x: number, y: number) => height[(y & 255) * n + (x & 255)]
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4
      bytes[i] = clamp(0.5 + (at(x - 1, y) - at(x + 1, y)) * 1.15) * 255
      bytes[i + 1] = clamp(0.5 + (at(x, y - 1) - at(x, y + 1)) * 0.94) * 255
      bytes[i + 2] = clamp(0.5 + at(x, y) * 0.36) * 255
      bytes[i + 3] = rng() * 255
    }
  return tile(bytes, n)
}

// Overlapping river stones. Pack albedo, warmth and relief, with fine sand
// between stones. Light the relief in the shader using the actual sun.
export function gravel() {
  const n = 512,
    rng = random(1926)
  const bytes = new Uint8Array(n * n * 4)
  for (let i = 0; i < n * n; i++) {
    bytes[i * 4] = 26 + 52 * rng()
    bytes[i * 4 + 1] = 160
    bytes[i * 4 + 2] = bytes[i * 4 + 3] = 128
  }
  for (let i = 0; i < 11500; i++) {
    const cx = Math.floor(n * rng()),
      cy = Math.floor(n * rng())
    const radius = 1.4 + 12 * rng() ** 6,
      aspect = 1 + rng() * 0.9
    const angle = Math.PI * rng(),
      a = Math.cos(angle),
      b = Math.sin(angle)
    const tone = 51 + 180 * rng() ** 1.5,
      warmth = rng()
    const r = Math.ceil(radius)
    for (let y = -r; y <= r; y++)
      for (let x = -r; x <= r; x++) {
        const u = (a * x + b * y) / radius,
          v = ((a * y - b * x) * aspect) / radius
        const edge = 1 - u * u - v * v
        if (edge <= 0) continue
        const k = (((cy + y) & 511) * n + ((cx + x) & 511)) * 4
        bytes[k] = tone * (0.45 + 0.55 * Math.sqrt(edge)) * (0.85 + 0.24 * rng())
        bytes[k + 1] = 255 * warmth
        bytes[k + 2] = 128 + 115 * (a * u - b * v)
        bytes[k + 3] = 128 + 115 * (b * u + a * v)
      }
  }
  return tile(bytes, n)
}
