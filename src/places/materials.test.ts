// @ts-ignore Node typings are omitted from the browser project.
import { execFileSync } from 'node:child_process'
import * as T from 'three'
import { afterEach, expect, it, vi } from 'vitest'
import { lighting } from './light'
import { finish as f, panelUV, siding } from './materials'

afterEach(() => {
  vi.unstubAllGlobals()
})

function textures(m: T.MeshStandardMaterial) {
  expect(m.roughnessMap).toBe(m.metalnessMap)
  return [m.map!, m.normalMap!, m.roughnessMap!]
}

it('constructs the complete material headlessly and releases the shared ORM only once', async () => {
  const m = siding()
  await m.userData.ready
  expect(m.vertexColors).toBe(true)
  expect([m.roughness, m.metalness, ...m.normalScale.toArray()]).toEqual([1, 1, 1, 1])
  const maps = textures(m)
  expect(maps.map((t) => [...(t as T.DataTexture).image.data!])).toEqual([
    [215, 215, 215, 255],
    [128, 128, 255, 255],
    [255, 201, 0, 255],
  ])
  expect(maps.map((t) => t.colorSpace)).toEqual([T.SRGBColorSpace, T.NoColorSpace, T.NoColorSpace])
  const released = maps.map((t) => vi.spyOn(t, 'dispose'))
  m.dispose()
  m.dispose()
  for (const dispose of released) expect(dispose).toHaveBeenCalledTimes(1)
})

function browser() {
  const fetch = vi.fn(async (url: string) => ({ ok: true, blob: async () => url }))
  const close = vi.fn()
  const decode = vi.fn(async (url: string) => ({ url, close }))
  vi.stubGlobal('document', {})
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('createImageBitmap', decode)
  return { close, decode }
}

it('replaces all three GPU resources without invalidating the shader', async () => {
  const { close, decode } = browser()
  const m = siding()
  const version = m.version
  const placeholders = textures(m).map((t) => vi.spyOn(t, 'dispose'))
  await m.userData.ready
  expect(m.version).toBe(version)
  for (const dispose of placeholders) expect(dispose).toHaveBeenCalledTimes(1)
  const maps = textures(m)
  expect(maps.map((t) => t.colorSpace)).toEqual([T.SRGBColorSpace, T.NoColorSpace, T.NoColorSpace])
  for (const [i, name] of ['albedo', 'normal', 'orm'].entries()) {
    const url = `/textures/places/${name}.webp`
    expect(decode).toHaveBeenCalledWith(url, { imageOrientation: 'flipY', colorSpaceConversion: 'none' })
    expect(maps[i].image).toMatchObject({ url })
    expect(maps[i].generateMipmaps).toBe(true)
    expect(maps[i].minFilter).toBe(T.LinearMipmapLinearFilter)
    expect(maps[i].magFilter).toBe(T.LinearFilter)
    expect(maps[i].anisotropy).toBe(4)
  }
  const released = maps.map((t) => vi.spyOn(t, 'dispose'))
  m.dispose()
  m.dispose()
  expect(close).toHaveBeenCalledTimes(3)
  for (const dispose of released) expect(dispose).toHaveBeenCalledTimes(1)
})

it('closes late bitmaps without touching a released material', async () => {
  const { close, decode } = browser()
  let finish!: () => void
  const pending = new Promise<void>((resolve) => { finish = resolve })
  decode.mockImplementation(async (url) => {
    await pending
    return { url, close }
  })
  const m = siding()
  const initial = textures(m)
  await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(3))
  m.dispose()
  finish()
  await m.userData.ready
  expect(close).toHaveBeenCalledTimes(3)
  textures(m).forEach((t, i) => expect(t).toBe(initial[i]))
})

it('retains neutral texels when offline', async () => {
  const { decode } = browser()
  vi.stubGlobal('fetch', async () => ({ ok: false }))
  const m = siding()
  const initial = textures(m)
  await m.userData.ready
  expect(decode).not.toHaveBeenCalled()
  textures(m).forEach((t, i) => expect(t).toBe(initial[i]))
  m.dispose()
})

it('applies drum wear after the baked roughness sample and keeps the metalness chunk', () => {
  const m = siding()
  const trim = new T.MeshStandardMaterial()
  lighting(new T.Scene(), m, trim, new T.Texture())
  const shader = { ...T.ShaderLib.standard, uniforms: {} } as T.WebGLProgramParametersWithUniforms
  m.onBeforeCompile(shader, {} as T.WebGLRenderer)
  expect(shader.fragmentShader).toMatch(
    /#include <roughnessmap_fragment>[^]*roughnessFactor=clamp\(roughnessFactor\*[^]*#include <metalnessmap_fragment>/,
  )
  m.dispose()
  trim.dispose()
})

function atlas(name: string, tile = 512) {
  const path = `public/textures/places/${name}.webp`
  const w = tile * 6, h = tile * 4
  expect(execFileSync('magick', ['identify', '-format', '%wx%h', path]).toString()).toBe(`${w}x${h}`)
  const rgb: Uint8Array = execFileSync('magick', [path, '-depth', '8', 'rgb:-'], { maxBuffer: 3 * w * h + 1024 })

  // Measure inside the actual sampling rectangles, including the narrow signs.
  function cell(id: number) {
    const uv = new T.Float32BufferAttribute([0, 1, 1, 0], 2)
    panelUV(id, uv)
    const x0 = Math.round(uv.getX(0) * w), x1 = Math.round(uv.getX(1) * w)
    const y0 = Math.round((1 - uv.getY(0)) * h), y1 = Math.round((1 - uv.getY(1)) * h)
    const n = (x1 - x0) * (y1 - y0)
    return [0, 1, 2].map((channel) => {
      let sum = 0, squares = 0, min = 255, max = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const v = rgb[(y * w + x) * 3 + channel]
          sum += v
          squares += v * v
          min = Math.min(min, v)
          max = Math.max(max, v)
        }
      }
      return { mean: sum / n, deviation: Math.sqrt(squares / n - (sum / n) ** 2), min, max }
    })
  }
  return { cell, rgb, w, h }
}

const tintable = [f.plain, f.ply, f.tin, f.roof, f.logs, f.boards, f.tarp, f.paint, f.gravel, f.cloth]

it('keeps tintable albedo bright and covers the edges of every atlas region', () => {
  const { cell, rgb, w, h } = atlas('albedo')
  for (const id of tintable) {
    const [r, g, b] = cell(id)
    const luminance = .2126 * r.mean + .7152 * g.mean + .0722 * b.mean
    expect(luminance, `finish ${id}`).toBeGreaterThanOrEqual(205)
    expect(luminance).toBeLessThanOrEqual(240)
  }
  // Scan both sides of each boundary, including the fractional-height sign rows.
  const lines = [0, 512, 1024, ...Array.from({ length: 6 }, (_, i) => 1536 + Math.round(i * 512 / 5))]
  let darkest = 765
  for (let y = 0; y < h; y++) {
    const edge = lines.includes(y) || lines.includes(y + 1)
    for (let x = 0; x < w; x++) {
      if (!edge && x % 512 !== 0 && x % 512 !== 511) continue
      const k = 3 * (y * w + x)
      darkest = Math.min(darkest, rgb[k] + rgb[k + 1] + rgb[k + 2])
    }
  }
  expect(darkest).toBeGreaterThan(30)
})

it('bakes outward normals with the right rib and board directions and flat glass', () => {
  const { cell, rgb, w } = atlas('normal')
  let minZ = 255
  for (let i = 2; i < rgb.length; i += 3) minZ = Math.min(minZ, rgb[i])
  expect(minZ).toBeGreaterThan(127)
  for (const id of [f.tin, f.roof, f.logs, f.boards, f.drum, f.hangar]) {
    const [x, y] = cell(id)
    expect(Math.max(x.deviation, y.deviation), `finish ${id}`).toBeGreaterThan(5)
    if (id === f.tin) expect(x.deviation).toBeGreaterThan(y.deviation)
    else expect(y.deviation).toBeGreaterThan(x.deviation)
  }
  // On the 109/320 hoop the upper slope faces +V. Painted stencils
  // must not reverse it, and bitmap decoding must not require a green flip.
  const green = (y: number) => rgb[3 * (w * y + 2304) + 1]
  const hoop = Math.round(512 * 109 / 320)
  expect(green(hoop - 6)).toBeGreaterThan(150)
  expect(green(hoop + 6)).toBeLessThan(105)
  expect(cell(f.glass)[2].mean).toBeGreaterThan(252)
})

it('packs cavity, roughness and capped metalness in separate channels', () => {
  const { cell, rgb, w } = atlas('orm', 256)
  let maxMetal = 0
  for (let i = 2; i < rgb.length; i += 3) maxMetal = Math.max(maxMetal, rgb[i])
  expect(maxMetal / 255).toBeLessThanOrEqual(0.4)
  for (const id of [f.plain, f.ply, f.logs, f.boards, f.tar, f.tarp, f.gravel, f.cloth, f.glass]) {
    expect(cell(id)[2].max, `finish ${id}`).toBe(0)
  }
  // The chinking between the first two logs should be occluded along
  // the whole joint, while the crown faces open sky.
  function logAO(y: number) {
    let sum = 0
    for (let x = 8; x < 248; x++) sum += rgb[3 * ((256 + y) * w + x)]
    return sum / 240
  }
  expect(logAO(12) - logAO(23)).toBeGreaterThan(90)
  const [, rough, metal] = cell(f.drum)
  expect(rough.max - rough.min).toBeGreaterThan(80)
  expect(metal.max - metal.min).toBeGreaterThan(45)
  expect(cell(f.glass)[1].mean).toBeLessThan(40)
  expect(cell(f.gravel)[1].mean).toBeGreaterThan(210)
})
