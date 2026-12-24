import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { compile, hasCompiler, programOf } from '../render/shaderTest'
import { shaped, WorkshopMaterials } from './materials'

it('keeps the bench maps registered at the centre across drawing sizes and reuses them between edits', () => {
  const cache = new WorkshopMaterials()
  const small = cache.workbench(0.08)
  const maps = [small.map!, small.normalMap!, small.roughnessMap!]
  const release = maps.map((t) => vi.spyOn(t, 'dispose'))
  const repeat = small.map!.repeat.x
  expect(small.metalnessMap).toBe(small.roughnessMap)
  expect(small.depthWrite).toBe(false)
  expect(small.side).toBe(T.FrontSide)
  small.dispose()
  const large = cache.workbench(3)
  expect(large.map).toBe(maps[0])
  expect(large.map!.repeat.x).toBeLessThan(repeat)
  for (const map of maps) {
    expect(map.repeat).toEqual(large.map!.repeat)
    expect(map.wrapS).toBe(T.RepeatWrapping)
    expect(map.wrapT).toBe(T.RepeatWrapping)
    map.updateMatrix()
    const uv = new T.Vector2(0.5, 0.5)
    expect(map.transformUv(uv)).toEqual(new T.Vector2(0.5, 0.5))
  }
  large.dispose()
  for (const spy of release) expect(spy).not.toHaveBeenCalled()
  cache.dispose()
  for (const spy of release) expect(spy).toHaveBeenCalledOnce()
})

it('breaks through the dark paint in sparse polished scores with matching colour and roughness', () => {
  const cache = new WorkshopMaterials()
  const bench = cache.workbench(1)
  const packed = (bench.roughnessMap as T.DataTexture).image.data as Uint8Array
  const colour = (bench.map as T.DataTexture).image.data as Uint8Array
  let cuts = 0,
    paint = 0
  for (let i = 0; i < packed.length; i += 4) {
    if (packed[i + 2] > 120 && packed[i + 1] < 200 && colour[i] > 180) cuts++
    if (packed[i + 2] < 40 && packed[i + 1] > 200 && colour[i] < 180) paint++
  }
  const pixels = packed.length / 4
  expect(paint / pixels).toBeGreaterThan(0.6)
  expect(cuts / pixels).toBeGreaterThan(0.001)
  expect(cuts / pixels).toBeLessThan(0.05)
  bench.dispose()
  cache.dispose()
})

it('varies the polish more across the brushed metal grain than along it', () => {
  const cache = new WorkshopMaterials()
  const alloy = cache.palette()('al-6061-t6')
  const { data, width, height } = (alloy.roughnessMap as T.DataTexture).image
  const bytes = data as Uint8Array
  let across = 0,
    along = 0
  for (let y = 1; y < height; y++)
    for (let x = 1; x < width; x++) {
      const green = 4 * (y * width + x) + 1
      across += Math.abs(bytes[green] - bytes[green - 4 * width])
      along += Math.abs(bytes[green] - bytes[green - 4])
    }
  expect(across).toBeGreaterThan(along * 1.5)
  alloy.dispose()
  cache.dispose()
})

it('takes scores and rust out of the tile and lets the part’s shape place them', () => {
  const cache = new WorkshopMaterials(), finish = cache.palette()
  for (const name of ['al-6061-t6', 'steel-4130'] as const) {
    const m = finish(name), { data } = (m.roughnessMap as T.DataTexture).image, mask = (data as Uint8Array).filter((_, i) => i % 4 === 0)
    // Mostly clean, with marks to bring out.
    expect(mask.filter((x) => x < 20).length / mask.length).toBeGreaterThan(0.5)
    expect(Math.max(...mask)).toBeGreaterThan(200)
    const { fragmentShader, vertexShader } = programOf(m)
    expect(fragmentShader).toContain('curveAt(')
    if (!hasCompiler) continue
    const defines = '#define STANDARD\n#define USE_ROUGHNESSMAP\n#define USE_METALNESSMAP\n#define ROUGHNESSMAP_UV uv\n#define METALNESSMAP_UV uv'
    expect(compile(vertexShader, 'vert', defines)).toBe('')
    expect(compile(fragmentShader, 'frag', defines)).toBe('')
  }
  // Wood has no such marks, and keeps three.js's own program.
  expect(finish('birch-ply').userData.marked).toBeUndefined()
  const bar = new T.Group(), plank = new T.Group()
  bar.add(new T.Mesh(new T.CylinderGeometry(0.01, 0.01, 1), finish('steel-4130')))
  plank.add(new T.Mesh(new T.BoxGeometry(), finish('birch-ply')))
  expect((shaped(bar).children[0] as T.Mesh).geometry.getAttribute('wearShape')).toBeDefined()
  expect((shaped(plank).children[0] as T.Mesh).geometry.getAttribute('wearShape')).toBeUndefined()
  cache.dispose()
})
