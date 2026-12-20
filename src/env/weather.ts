import * as T from 'three'
import type { Station } from '../weather/fronts'
import { Atmosphere, presets } from '../weather/atmosphere'
import { weatherAudio } from '../weather/audio'
import { windshield } from '../weather/glass'
import { precipitation } from '../weather/precipitation'
import { SkyClock } from '../sky/clock'
import { skyDome } from '../weather/sky'
import { blend, clamp, random, smooth } from '../land'

// One periodic, mipmapped field for the sky, water and ground. RG store the
// local gradient, B the fractal height and A the fine grain of the aggregate.
export function surfaceNoise() {
  const size = 512
  const mask = size - 1
  const rng = random(4218)
  const field = new Float32Array(size * size)
  const bytes = new Uint8Array(size * size * 4)
  const fxTab = new Float32Array(size)
  const iTab = new Int32Array(size)
  const jTab = new Int32Array(size)
  for (let n = 8; n <= size; n <<= 1) {
    const nMask = n - 1
    const grid = new Float32Array(n * n)
    for (let k = 0; k < grid.length; k++) grid[k] = rng()
    const amplitude = 0.41 * (8 / n) ** 0.72
    const step = n / size
    for (let x = 0; x < size; x++) {
      const u = x * step
      const i = u | 0
      const t = u - i
      fxTab[x] = t * t * (3 - 2 * t)
      iTab[x] = i
      jTab[x] = (i + 1) & nMask
    }
    for (let y = 0; y < size; y++) {
      const v = y * step
      const row = v | 0
      const ty = v - row
      const fy = ty * ty * (3 - 2 * ty)
      const oneMinusFy = 1 - fy
      const a = row * n
      const b = ((row + 1) & nMask) * n
      const yOff = y * size
      for (let x = 0; x < size; x++) {
        const fx = fxTab[x]
        const i = iTab[x]
        const j = jTab[x]
        const r0 = grid[a + i] + (grid[a + j] - grid[a + i]) * fx
        const r1 = grid[b + i] + (grid[b + j] - grid[b + i]) * fx
        field[yOff + x] += (r0 * oneMinusFy + r1 * fy - 0.5) * amplitude
      }
    }
  }
  for (let y = 0; y < size; y++) {
    const row = y * size
    const rowU = ((y + 2) & mask) * size
    const rowD = ((y - 2) & mask) * size
    for (let x = 0; x < size; x++) {
      const i = (row + x) << 2
      const dx = field[row + ((x + 2) & mask)] - field[row + ((x - 2) & mask)]
      const dz = field[rowU + x] - field[rowD + x]
      bytes[i] = 255 * clamp(0.5 + dx * 7)
      bytes[i + 1] = 255 * clamp(0.5 + dz * 7)
      bytes[i + 2] = 255 * clamp(0.5 + field[row + x])
      bytes[i + 3] = 255 * clamp(0.5 + (rng() - 0.5) * 0.76 + dx * 4 + dz * 2)
    }
  }
  const map = new T.DataTexture(bytes, size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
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
    update(camera: T.Camera, cockpit?: T.Object3D, audio?: AudioNode) {
      system.visibility = dome.update(camera)
      drops(camera)
      glass(cockpit)
      sound.update(cockpit ? audio : undefined)
    },
  })
  const drops = precipitation(scene, system)
  const glass = windshield(field, system, dome.incident)
  const sound = weatherAudio(system)
  // main disposes scene materials when live play replaces this world.
  dome.sky.material.addEventListener('dispose', () => {
    glass.dispose()
    sound.dispose()
    field.dispose()
    sun.shadow.dispose()
  })
  const light = (focus: T.Vector3) => {
    const source = clock.sun.y < -0.015 ? clock.moon : clock.sun
    sunlight.copy(source)
    sun.position.copy(focus).addScaledVector(source, 115)
    sun.target.position.copy(focus)
  }
  light(sun.target.position)
  // Preserve landscape's light(focus) call and expose the fixed-step
  // simulation separately from per-view rendering and audio.
  const clouds = {
    volumetric: dome.volumetric,
    setDeferredPrecip: drops.setDeferred,
    renderDeferredPrecip: drops.renderDeferred,
  }
  return Object.assign(light, { system, clouds })
}
