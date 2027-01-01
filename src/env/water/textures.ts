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
export function waveSlopesBytes(n = 512) {
  const mask = n - 1,
    rng = random(709)
  const height = new Float32Array(n * n)
  const sine = Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * i) / n))
  for (let i = 0; i < 64; i++) {
    const frequency = 5 + rng() ** 2.1 * 68,
      angle = (rng() - 0.5) * 2.5
    const dx = Math.round(Math.sin(angle) * frequency)
    const dy = Math.round(Math.cos(angle) * frequency)
    const phase = Math.floor(rng() * n)
    const amp = 1 / Math.pow(frequency, 0.92)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++)
        height[y * n + x] += sine[(dx * x + dy * y + phase) & mask] * amp
  }
  const bytes = new Uint8Array(n * n * 4)
  const at = (x: number, y: number) => height[(y & mask) * n + (x & mask)]
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4
      bytes[i] = clamp(0.5 + (at(x - 1, y) - at(x + 1, y)) * 1.18) * 255
      bytes[i + 1] = clamp(0.5 + (at(x, y - 1) - at(x, y + 1)) * 0.96) * 255
      bytes[i + 2] = clamp(0.5 + at(x, y) * 0.34) * 255
      bytes[i + 3] = rng() * 255
    }
  return bytes
}
export function waveSlopes(n = 512) {
  return tile(waveSlopesBytes(n), n)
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

let waterTexturesStarted = false
const waterTextureStarters = new Set<() => void>()

/** Begin fetching water froth & pebble textures after Frame 0 so they never contend with boot fetches. */
export function startWaterTextures() {
  if (waterTexturesStarted) return
  waterTexturesStarted = true
  for (const fn of waterTextureStarters) fn()
  waterTextureStarters.clear()
}

// Keep a lightweight placeholder usable while the images and full 512x512 wave map
// build asynchronously, on network failure, and in simulations without a DOM.
export function waterTextures() {
  const hasDom = typeof document !== 'undefined'
  const fallback = hasDom
    ? tile(new Uint8Array([96, 160, 128, 128]), 1)
    : gravel()
  const waves = hasDom && typeof Worker !== 'undefined' ? waveSlopes(64) : waveSlopes(512)
  const uniforms = {
    waves: { value: waves },
    stones: { value: fallback as T.Texture },
    stoneNormal: { value: fallback as T.Texture },
    pebblesReady: { value: false },
    frothMap: { value: waves as T.Texture },
  }
  const owned = new Set<T.Texture>([fallback, waves])
  let disposed = false
  let began = false
  const beginLoads = () => {
    if (began || disposed || !hasDom) return
    began = true
    const loader = new T.TextureLoader()
    function load(file: string, ready: (texture: T.Texture) => void) {
      const texture = loader.load(`${import.meta.env.BASE_URL}textures/water/${file}.webp`, map => {
        if (!disposed) ready(map)
      })
      texture.wrapS = texture.wrapT = T.RepeatWrapping
      texture.generateMipmaps = true
      texture.minFilter = T.LinearMipmapLinearFilter
      texture.anisotropy = 4 // Three clamps this to the device limit.
      owned.add(texture)
    }
    // Swap the pair together. Never use a packed fallback as an RGB normal.
    let diffuse: T.Texture | undefined, normal: T.Texture | undefined
    function bindPair() {
      if (!diffuse || !normal) return
      uniforms.stones.value = diffuse
      uniforms.stoneNormal.value = normal
      uniforms.pebblesReady.value = true
      owned.delete(fallback)
      fallback.dispose()
    }
    load('pebbles-diff', map => {
      diffuse = map
      map.colorSpace = T.SRGBColorSpace
      bindPair()
    })
    load('pebbles-nor', map => {
      normal = map
      bindPair()
    })
    load('froth', map => { uniforms.frothMap.value = map })
  }
  if (hasDom) {
    if (waterTexturesStarted || typeof Worker === 'undefined') beginLoads()
    else waterTextureStarters.add(beginLoads)
  }
  return {
    uniforms,
    upgradeWaves(bytes: Uint8Array, size: number) {
      if (disposed) return
      const full = tile(bytes, size)
      const prev = uniforms.waves.value
      uniforms.waves.value = full
      if (uniforms.frothMap.value === prev) uniforms.frothMap.value = full
      owned.add(full)
      owned.delete(prev)
      prev.dispose()
    },
    dispose() {
      disposed = true
      waterTextureStarters.delete(beginLoads)
      for (const texture of owned) texture.dispose()
      owned.clear()
    },
  }
}
