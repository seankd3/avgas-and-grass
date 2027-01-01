import * as T from 'three'
import type { Station } from '../weather/fronts'
import { Atmosphere, presets } from '../weather/atmosphere'
import { weatherAudio } from '../weather/audio'
import { windshield } from '../weather/glass'
import { blowingSnow, type Bare } from '../weather/blowing'
import { precipitation } from '../weather/precipitation'
import { SkyClock } from '../sky/clock'
import { skyDome } from '../weather/sky'
import { blend, clamp, random, smooth } from '../land'

// One periodic, mipmapped field for the sky, water and ground. RG store the
// local gradient, B the fractal height and A the fine grain of the aggregate.
export function surfaceNoiseBytes(size = 512) {
  const rng = random(4218)
  const field = new Float32Array(size * size)
  const bytes = new Uint8Array(size * size * 4)
  for (let n = 8; n <= size; n *= 2) {
    const grid = Float32Array.from({ length: n * n }, rng)
    const amplitude = 0.41 * (8 / n) ** 0.72
    for (let y = 0; y < size; y++) {
      const v = (y * n) / size,
        row = Math.floor(v)
      const a = row * n,
        b = ((row + 1) % n) * n
      const fy = smooth(0, 1, v - row)
      for (let x = 0; x < size; x++) {
        const u = (x * n) / size,
          i = Math.floor(u),
          j = (i + 1) % n
        const fx = smooth(0, 1, u - i)
        const value = blend(
          blend(grid[a + i], grid[a + j], fx),
          blend(grid[b + i], grid[b + j], fx),
          fy,
        )
        field[y * size + x] += (value - 0.5) * amplitude
      }
    }
  }
  const at = (x: number, y: number) => field[((y + size) % size) * size + ((x + size) % size)]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const dx = at(x + 2, y) - at(x - 2, y),
        dz = at(x, y + 2) - at(x, y - 2)
      bytes[i] = 255 * clamp(0.5 + dx * 7)
      bytes[i + 1] = 255 * clamp(0.5 + dz * 7)
      bytes[i + 2] = 255 * clamp(0.5 + field[i / 4])
      bytes[i + 3] = 255 * clamp(0.5 + (rng() - 0.5) * 0.76 + dx * 4 + dz * 2)
    }
  }
  return bytes
}

export function surfaceNoise(size = 512, fastPlaceholder = false) {
  let bytes: Uint8Array
  if (fastPlaceholder && size === 512) {
    // Build a 64x64 tile in <0.5 ms and upsample into 512x512 so WebGL immutable storage
    // matches the full 512x512 worker upgrade without reallocation or shader uniform churn.
    const small = surfaceNoiseBytes(64)
    bytes = new Uint8Array(512 * 512 * 4)
    for (let y = 0; y < 512; y++) {
      const sy = (y >> 3) * 64
      for (let x = 0; x < 512; x++) {
        const si = (sy + (x >> 3)) * 4
        const di = (y * 512 + x) * 4
        bytes[di] = small[si]
        bytes[di + 1] = small[si + 1]
        bytes[di + 2] = small[si + 2]
        bytes[di + 3] = small[si + 3]
      }
    }
  } else {
    bytes = surfaceNoiseBytes(size)
  }
  const map = new T.DataTexture(bytes, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

// Terrain, tree cards and water retain this vector by reference. Keep the
// celestial elevation intact even when the light skims a nearby ridge.
export const sunlight = new T.Vector3(-1, 0.39, -0.58).normalize()

export function weather(scene: T.Scene, field: T.Texture) {
  const clock = new SkyClock()
  const sun = new T.DirectionalLight(0xffdcaa, 4.1)
  const hemi = new T.HemisphereLight(0xc3deff, 0xc0a591, 1.45)
  scene.add(sun, sun.target, hemi)
  const atmosphere = new Atmosphere()
  const dome = skyDome(scene, field, sun, hemi, clock, atmosphere)
  const system = Object.assign(atmosphere, {
    sun,
    clock,
    incident: dome.incident,
    visibility: presets.clear.range,
    stripWind: undefined as ((station: Station) => { x: number; z: number }) | undefined,
    /** Open water, where no snow can lie or blow. */
    bare: undefined as Bare | undefined,
    update(camera: T.Camera, cockpit?: T.Object3D, audio?: AudioNode) {
      system.visibility = dome.update(camera)
      drops(camera)
      drift(camera, system.bare)
      glass(cockpit)
      sound.update(cockpit ? audio : undefined)
    },
  })
  const drops = precipitation(scene, system)
  system.layers = drops.layers
  const drift = blowingSnow(drops.layers, system, field)
  const glass = windshield(field, system, dome.incident)
  const sound = weatherAudio(system)
  // main disposes scene materials when live play replaces this world.
  dome.sky.material.addEventListener('dispose', () => {
    glass.dispose()
    drift.dispose()
    sound.dispose()
    field.dispose()
    sun.shadow.dispose()
  })
  const light = (focus: T.Vector3) => {
    const { source } = clock
    sunlight.copy(source)
    sun.position.copy(focus).addScaledVector(source, 115)
    sun.target.position.copy(focus)
  }
  light(sun.target.position)
  // Preserve landscape's light(focus) call and expose the fixed-step
  // simulation separately from per-view rendering and audio.
  const clouds = {
    volumetric: dome.volumetric,
    setDeferredPrecip: drops.layers.setDeferred,
    renderDeferredPrecip: drops.layers.renderDeferred,
    async precompile(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera) {
      await dome.precompile(renderer)
      await drops.layers.precompile(renderer, camera)
      await glass.precompile(renderer, camera)
    },
  }
  return Object.assign(light, { system, clouds, cloudVolume: dome.volume })
}
