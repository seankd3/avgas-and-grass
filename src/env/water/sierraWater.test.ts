import * as T from 'three'
import type { WebGPURenderer } from 'three/webgpu'
import { expect, it, vi } from 'vitest'
import { seasonModifiers } from '../../wilderness/seasons'
import { Atmosphere } from '../../weather/atmosphere'
import { glacialRiver } from '../river'
import { sierraControls } from './sierraControls'
import { airWaterSun, refractedSun } from './sierraOptics'
import { createPortableSpectrum, createSpectrum, dispersion, periods, waveSeeds } from './sierraSpectrum'
import { waterTextures } from './textures'

it('round-trips Patch presets and resets to Alaskan defaults without exposing mutable state', () => {
  const water = sierraControls()
  const defaults = { wind: 50, clarity: 120, flow: 60, polar: false, light: 'auto', scene: 'cove' }
  expect(water.get()).toEqual(defaults)
  expect(water.set({ wind: -10, clarity: 200, flow: 46, polar: true })).toEqual({
    ...defaults,
    wind: 0,
    clarity: 160,
    flow: 45,
    polar: true,
  })
  expect(water.set({ wind: 221, clarity: 17, flow: 300 })).toMatchObject({
    wind: 150,
    clarity: 40,
    flow: 120,
  })
  water.get().wind = 33
  expect(water.set({ wind: NaN, clarity: 112, flow: -3 })).toMatchObject({
    wind: 150,
    clarity: 110,
    flow: 24,
  })
  for (const [id, scene, light, wind, clarity, flow] of [
    ['shore', 'cove', 'morning', 50, 100, 60],
    ['paddle', 'kayak', 'morning', 25, 130, 45],
    ['inlet', 'inlet', 'morning', 55, 110, 45],
    ['sunset', 'cruise', 'dusk', 85, 100, 60],
    ['drain', 'drain', 'morning', 50, 80, 48],
    ['race', 'race', 'morning', 30, 115, 30],
  ] as const) {
    expect(water.preset(id)).toEqual({ scene, light, wind, clarity, flow, polar: false })
  }
  expect(water.block.triggers.map((t) => t.id)).toEqual(['reset'])
  expect(water.reset()).toEqual(defaults)
})

const n = 64,
  tau = 2 * Math.PI
const mode = (i: number) => (i < n / 2 ? i : i - n)

it('normalizes directional seed energy by physical slope in both wind directions', () => {
  expect(periods).toEqual([26.4, 5.82])
  expect(dispersion(0)).toBe(0)
  expect(dispersion(100)).toBeCloseTo(Math.sqrt(1055), 10)
  for (const back of [false, true]) {
    const seed = waveSeeds(n, back)
    for (const band of [0, 1]) {
      let power = 0,
        direction = 0
      for (let i = 0; i < n * n; i++) {
        const x = mode(i % n),
          z = mode(Math.floor(i / n)),
          j = 4 * i + 2 * band
        const energy = seed[j] ** 2 + seed[j + 1] ** 2
        direction += z * energy
        power += 0.5 * energy * (Math.sin((tau * x) / n) ** 2 + Math.sin((tau * z) / n) ** 2)
      }
      expect(direction * (back ? -1 : 1)).toBeGreaterThan(0)
      expect((Math.sqrt(power) * n) / periods[band]).toBeCloseTo([0.081, 0.051][band], 7)
    }
  }
})

// Independently sum traveling heights, then take the same centered difference
// used by both render paths. Check boundary wrap as well as interior texels.
it('publishes FFT slopes matching a direct Fourier sum, with all seven half-float mip levels', () => {
  const { texture, update, dispose } = createPortableSpectrum()
  expect(texture.type).toBe(T.HalfFloatType)
  expect(texture.generateMipmaps).toBe(false)
  const levels = texture.mipmaps as T.CompressedTextureMipmap[]
  expect(levels.map((level) => level.width)).toEqual([64, 32, 16, 8, 4, 2, 1])
  const data = texture.image.data as Uint16Array
  for (const [time, back] of [
    [0, 0],
    [1.75, 0],
    [1.75, 1],
    [2.5, 0.5],
  ]) {
    const version = texture.version
    update(time, back)
    update(time, back)
    expect(texture.version).toBe(version + 1)
    const forward = waveSeeds(n),
      reverse = waveSeeds(n, true)
    const seed = forward.map((value, i) => value * (1 - back) + reverse[i] * back)
    for (const band of [0, 1]) {
      // Renormalize the mixed distribution directly, independently of rho.
      let variance = 0
      for (let i = 0; i < n * n; i++) {
        const j = 4 * i + 2 * band
        const x = (tau * (i % n)) / n,
          z = (tau * Math.floor(i / n)) / n
        variance += 0.5 * (seed[j] ** 2 + seed[j + 1] ** 2) * (Math.sin(x) ** 2 + Math.sin(z) ** 2)
      }
      const gain = ([0.081, 0.051][band] * periods[band]) / (n * Math.sqrt(variance))
      const q16 = (v: number) => T.DataUtils.fromHalfFloat(T.DataUtils.toHalfFloat(v))
      const height = (x: number, z: number) => {
        let h = 0
        for (let i = 0; i < n * n; i++) {
          const u = mode(i % n),
            v = mode(Math.floor(i / n)),
            j = 4 * i + band * 2
          const k = (tau * Math.hypot(u, v)) / periods[band]
          const phase = (tau * (u * x + v * z)) / n - time * dispersion(k)
          h += seed[j] * Math.cos(phase) - seed[j + 1] * Math.sin(phase)
        }
        return q16(h * gain)
      }
      for (const [x, z] of [
        [0, 0],
        [13, 7],
        [63, 59],
      ]) {
        const j = 4 * (x + z * n) + band * 2,
          k = (1.1 * n) / periods[band]
        expect(T.DataUtils.fromHalfFloat(data[j])).toBeCloseTo(
          q16(0.5 + k * (height(x - 1, z) - height(x + 1, z))),
          3,
        )
        expect(T.DataUtils.fromHalfFloat(data[j + 1])).toBeCloseTo(
          q16(0.5 + k * (height(x, z - 1) - height(x, z + 1))),
          3,
        )
      }
    }
    for (const value of levels[6].data) expect(T.DataUtils.fromHalfFloat(value)).toBeCloseTo(0.5, 3)
  }
  const released = vi.fn()
  texture.addEventListener('dispose', released)
  dispose()
  expect(released).toHaveBeenCalledTimes(1)

  // Also verify the Node 22 DataUtils.toHalfFloat fallback path when Float16Array is absent.
  const g = globalThis as { Float16Array?: unknown }
  const savedHalf = g.Float16Array
  try {
    g.Float16Array = undefined
    const fallback = createPortableSpectrum()
    fallback.update(0, 0)
    const fbData = (fallback.texture.mipmaps as { data: Uint16Array }[])[0].data
    const q16 = (v: number) => T.DataUtils.fromHalfFloat(T.DataUtils.toHalfFloat(v))
    const seed = waveSeeds(n, false)
    let variance = 0
    for (let i = 0; i < n * n; i++) {
      const j = 4 * i
      const x = (tau * (i % n)) / n, z = (tau * Math.floor(i / n)) / n
      variance += 0.5 * (seed[j] ** 2 + seed[j + 1] ** 2) * (Math.sin(x) ** 2 + Math.sin(z) ** 2)
    }
    const gain = (0.081 * periods[0]) / (n * Math.sqrt(variance))
    const hAt = (x: number, z: number) => {
      let h = 0
      for (let i = 0; i < n * n; i++) {
        const u = mode(i % n), v = mode(Math.floor(i / n)), j = 4 * i
        const phase = (tau * (u * x + v * z)) / n
        h += seed[j] * Math.cos(phase) - seed[j + 1] * Math.sin(phase)
      }
      return q16(h * gain)
    }
    const k = (1.1 * n) / periods[0]
    for (const [x, z] of [[0, 0], [13, 7], [63, 59]]) {
      const j = 4 * (x + z * n)
      expect(T.DataUtils.fromHalfFloat(fbData[j])).toBeCloseTo(q16(0.5 + k * (hAt(x - 1, z) - hAt(x + 1, z))), 3)
      expect(T.DataUtils.fromHalfFloat(fbData[j + 1])).toBeCloseTo(q16(0.5 + k * (hAt(x, z - 1) - hAt(x, z + 1))), 3)
    }
    fallback.dispose()
  } finally {
    g.Float16Array = savedHalf
  }
})

it('refracts the solar beam and preserves irradiance on a horizontal bed', () => {
  const out = new T.Vector4()
  airWaterSun(out, 1)
  expect(out.x).toBe(1)
  expect(out.y).toBeCloseTo((0.333 / 2.333) ** 2, 8)
  expect(airWaterSun(out, 0, 0, 0.25).toArray().slice(1)).toEqual([1, 0.75, 0.75])
  const ray = new T.Vector3(0.6, 0.8, 0)
  const bed = refractedSun(new T.Vector4(), ray)
  expect(bed.x).toBeCloseTo(0.6 / 1.333, 8)
  expect(bed.y * bed.w).toBeCloseTo(0.8, 8)
  expect(airWaterSun(out, ray.y).x * bed.y).toBeCloseTo(1, 8)
})

function rendererStub() {
  const batches: unknown[][] = []
  const renderer = {
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget() {},
    compute(nodes: unknown) {
      batches.push(Array.isArray(nodes) ? nodes : [nodes])
    },
    render() {},
  } as unknown as WebGPURenderer
  return { renderer, batches, getComputeCount: () => batches.flat().length }
}

it('dispatches WebGPU compute Stockham Radix-4 FFT passes cleanly and releases storage resources', () => {
  const { renderer, batches, getComputeCount } = rendererStub()
  const spectrum = createSpectrum(renderer)
  expect(spectrum.texture.width).toBe(64)
  expect(spectrum.texture.height).toBe(64)
  spectrum.update(1, 0.5)
  // Synthesis, six butterflies, then derivatives in one command buffer.
  expect(batches).toHaveLength(1)
  expect(new Set(batches[0]).size).toBe(8)
  expect(getComputeCount()).toBe(8)
  spectrum.update(1, 0.5)
  expect(batches).toHaveLength(1)
  spectrum.update(2, 0.5)
  expect(batches).toHaveLength(2)
  expect(batches[1]).toBe(batches[0])
  expect(getComputeCount()).toBe(16)
  const released = vi.spyOn(spectrum.texture, 'dispose')
  spectrum.dispose()
  expect(released).toHaveBeenCalledTimes(1)
})

it('keeps procedural fallbacks until both bed maps arrive and handles disposal during loading', () => {
  const maps: T.Texture[] = [],
    complete: (() => void)[] = []
  vi.stubGlobal('document', {})
  const loader = vi.spyOn(T.TextureLoader.prototype, 'load').mockImplementation((_url, ready) => {
    const map = new T.Texture<HTMLImageElement>()
    maps.push(map)
    complete.push(() => ready?.(map))
    return map
  })
  try {
    const { uniforms, dispose } = waterTextures()
    const packed = uniforms.stones.value
    const released = [packed, uniforms.waves.value, ...maps].map((map) => vi.spyOn(map, 'dispose'))
    complete[1]()
    expect(uniforms.stones.value).toBe(packed)
    expect(uniforms.pebblesReady.value).toBe(false)
    complete[0]()
    expect(uniforms.stones.value.colorSpace).toBe(T.SRGBColorSpace)
    expect(uniforms.stoneNormal.value).toBe(maps[1])
    expect(uniforms.pebblesReady.value).toBe(true)
    dispose()
    complete[2]()
    expect(uniforms.frothMap.value).toBe(uniforms.waves.value)
    for (const spy of released) expect(spy).toHaveBeenCalledTimes(1)
  } finally {
    loader.mockRestore()
    vi.unstubAllGlobals()
  }
})

it('couples controls to local wind and optics while preserving frozen and submerged state', () => {
  const scene = new T.Scene(),
    field = new T.Texture()
  const river = glacialRiver(scene, field, () => -2, false)
  const pool = river.createPool()
  pool.add({
    position: new Float32Array([-1, 0, -2, 1, 0, -2, 0, 0, -3]),
    lane: new Float32Array(6),
    flow: new Float32Array(12),
    response: new Float32Array(3),
    index: [0, 1, 2],
    sphere: new T.Sphere(new T.Vector3(0, 0, -2), 2),
  })
  pool.flush()
  const mesh = scene.children.find((o) => o instanceof T.Mesh && o.geometry.hasAttribute('flow')) as T.Mesh<
    T.BufferGeometry,
    T.Material
  >
  expect(mesh.renderOrder).toBe(3)
  const depth = mesh.children.find((o): o is T.Mesh<T.BufferGeometry, T.Material> => o instanceof T.Mesh)!
  expect(depth.geometry).toBe(mesh.geometry)
  expect(depth.material.colorWrite).toBe(false)
  expect(depth.material.depthWrite).toBe(true)
  expect(depth.renderOrder).toBeLessThan(1)
  expect(depth.material).toHaveProperty('positionNode')
  expect(Reflect.get(depth.material, 'positionNode')).toBe(Reflect.get(mesh.material, 'positionNode'))
  expect(scene.children.filter((o) => o instanceof T.Mesh && o.geometry.hasAttribute('flow'))).toEqual([mesh])
  const wx = new Atmosphere(),
    eye = new T.Vector3()
  wx.set({ wx: 8, wz: -2 }, 0)
  river.season(seasonModifiers('winter'))
  river.submergedSite(13, 21)
  river.waterControls.set({ wind: 0, flow: 90, clarity: 155, polar: true, light: 'dusk' })
  river(1, eye, wx)
  expect(river.waterControls.get().flow).toBe(90)
  river.waterControls.reset()
  river(2, eye, wx)
  river.season(seasonModifiers('spring-breakup'))
  river.waterControls.preset('drain')
  const { renderer, getComputeCount } = rendererStub()
  const camera = new T.PerspectiveCamera()
  camera.position.y = 1
  camera.updateMatrixWorld()
  const reflect = vi.fn()
  Object.assign(renderer, { render: reflect })
  river.prepare(renderer, scene, camera)
  expect(getComputeCount()).toBe(8)
  river(3, eye, wx)
  river.prepare(renderer, scene, camera)
  expect(getComputeCount()).toBe(16)
  mesh.material.dispose()
  field.dispose()
})
