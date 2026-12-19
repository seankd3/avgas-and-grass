import * as T from 'three'
import { expect, it, vi } from 'vitest'
import * as land from '../../land'
import { channelGeometry } from './channel'
import { patch as terrainPatch } from '../patch'
import { fragmentShader, vertexShader } from './shader'
import { glacialRiver } from '../river'

function patch(heights: number[], surface = (_x: number, _z: number) => -4) {
  const positions = Float32Array.from(
    heights.flatMap((y, i) => [land.river(0) + 7 * (i % 2), y, 7 * Math.floor(i / 2)]),
  )
  const tile = new T.BufferGeometry()
  tile.setAttribute('position', new T.BufferAttribute(positions, 3))
  tile.setIndex([0, 2, 3, 0, 3, 1])
  return channelGeometry(tile, surface)
}

it('keeps dry land clear and uses the terrain diagonal at the waterline', () => {
  expect(patch([2, 2, 2, 2])).toBeUndefined()
  const geometry = patch([1, 2, -3, 4])!
  const { position, flow } = geometry.attributes
  const water = Array.from(geometry.index!.array).filter((i) => flow.getW(i) >= 0)
  expect(water.map((i) => flow.getZ(i))).toEqual([-1, 3, -4])
  expect(water.map((i) => position.getY(i))).toEqual([0, 0, 0])
})

it('draws all submerged gravel before water even on neighbouring triangles', () => {
  const geometry = patch([1, -1, -2, 0.3])!
  const flow = geometry.getAttribute('flow')
  const beach = Array.from(geometry.index!.array, (i) => flow.getW(i) < 0)
  expect(beach).toEqual([...Array(6).fill(true), ...Array(6).fill(false)])
})

it('keeps partial MSAA coverage in the falls pool on the water pass where the current reaches zero', () => {
  const tile = terrainPatch(9152, -8704, 64)
  const water = channelGeometry(tile, land.altitude)!
  const { position, flow } = water.attributes
  const camera = new T.PerspectiveCamera(56, 1920 / 1080, .045, 30000)
  camera.position.set(9070, 95, -8510)
  camera.rotation.x = T.MathUtils.degToRad(-6.7)
  camera.updateMatrixWorld()
  const ray = new T.Raycaster(), pool = new T.Plane(new T.Vector3(0, 1, 0))
  function hit(x: number, y: number) {
    ray.setFromCamera(new T.Vector2(x / 960 - 1, 1 - y / 540), camera)
    return ray.ray.intersectPlane(pool, new T.Vector3())!
  }
  // Pixel (1545,929) from G-falls. The leftmost 4x sample is inside
  // a water triangle, but the pixel centre is slightly beyond its edge.
  const sample = hit(1545.125, 929.625), center = hit(1545.5, 929.5)
  const face = new T.Triangle(), weights = new T.Vector3()
  const index = water.index!.array
  let found = false
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2]
    face.a.fromBufferAttribute(position, a)
    face.b.fromBufferAttribute(position, b)
    face.c.fromBufferAttribute(position, c)
    if (!face.containsPoint(sample)) continue
    const strength = new T.Vector3(flow.getW(a), flow.getW(b), flow.getW(c))
    expect(Math.min(...strength.toArray())).toBe(0)
    face.getBarycoord(center, weights)
    expect(strength.dot(weights)).toBeLessThan(0)
    found = true
    break
  }
  expect(found).toBe(true)
  for (const shader of [vertexShader, fragmentShader]) expect(shader).toContain('flat varying float gravelPass;')
  expect(vertexShader).toContain('gravelPass = flow.w < 0. ? 1. : 0.;')
  expect(fragmentShader).toContain('if(gravelPass>.5)')
  water.dispose()
  tile.dispose()
})

it('follows the bend, slows in shallows and reverses in the lee of a bar', () => {
  const heights = [-4, -0.15, -4, -4]
  const flow = patch(heights)!.getAttribute('flow')
  expect(flow.getX(0) / flow.getY(0)).toBeCloseTo((land.river(10) - land.river(-10)) / 20)
  expect(flow.getY(0)).toBeGreaterThan(flow.getY(3))
  const lee = patch(heights, (_, z) => (z < -10 ? 0.7 : -4))!.getAttribute('flow')
  expect(lee.getY(0)).toBeLessThan(0)
})

it('ignores vertical skirts dropped below sea level on a dry terrain tile', () => {
  const tile = new T.BufferGeometry()
  tile.setAttribute(
    'position',
    new T.Float32BufferAttribute([0, 2, 0, 0, 3, 2, 0, -8, 2, 0, -8, 0], 3),
  )
  tile.setIndex([0, 1, 2, 0, 2, 3])
  expect(channelGeometry(tile, () => 2)).toBeUndefined()
})

it('shares a mirror across existing and streamed tiles and releases unloaded geometry', () => {
  const scene = new T.Scene()
  const sun = new T.DirectionalLight(0xffffff, 4)
  scene.add(sun)
  function addTile() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute(
      'position',
      new T.Float32BufferAttribute([0, -2, 0, 0, -2, 2, 2, -2, 2], 3),
    )
    geometry.setAttribute('biome', new T.Float32BufferAttribute(new Float32Array(9), 3))
    geometry.setIndex([0, 1, 2])
    const tile = new T.Mesh(geometry)
    scene.add(tile)
    return tile
  }
  const existing = addTile()
  const update = glacialRiver(scene, new T.Texture(), () => -2)
  const streamed = addTile()
  scene.remove(streamed)
  scene.add(streamed)
  expect(streamed.children).toHaveLength(1)
  const water = streamed.children[0] as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  expect(water.material).toBe((existing.children[0] as T.Mesh).material)
  sun.intensity = 1
  update(1.25)
  expect(water.material.uniforms.direct.value).toBe(0.25)
  expect(water.material.uniforms.time.value).toBe(1.25)
  let released = false
  water.geometry.addEventListener('dispose', () => {
    released = true
  })
  scene.remove(streamed)
  streamed.geometry.dispose()
  expect(released).toBe(true)
  water.material.dispose()
  expect(addTile().children).toHaveLength(0)
})

it('finds gravel between adjacent braids and leaves open lake water still', () => {
  const tile = new T.BufferGeometry()
  tile.setAttribute(
    'position',
    new T.Float32BufferAttribute([-9000, -3, 0, -9000, -3, 7, -8993, -3, 7], 3),
  )
  tile.setIndex([0, 1, 2])
  const bank = vi.spyOn(land, 'bank')
  try {
    bank.mockImplementation((x) => Math.min(Math.abs(x + 9000) - 55, Math.abs(x + 8800) - 62))
    const braid = channelGeometry(tile, () => -3)!
    expect(braid.getAttribute('flow').getY(0)).toBeGreaterThan(1)
    bank.mockImplementation((x) => Math.abs(x + 8150) - 870)
    const lake = channelGeometry(tile, () => -3)!
    expect(lake.getAttribute('flow').getY(0)).toBe(0)
  } finally {
    bank.mockRestore()
  }
})

it('covers the wet bank through low autumn water and spring flood without raising the surface', () => {
  for (const height of [-.42, -.23, 1.02, 1.59]) {
    const tile = patch(Array(4).fill(height))!
    const { position, flow } = tile.attributes
    const indices = Array.from(tile.index!.array)
    const shore = indices.filter(i => flow.getW(i) < 0)
    expect(shore).toHaveLength(6)
    for (const i of shore) {
      expect(position.getY(i)).toBeCloseTo(height)
      expect(flow.getZ(i)).toBeCloseTo(-height)
      expect(Number.isFinite(flow.getX(i) + flow.getY(i))).toBe(true)
    }
    expect(indices.length - shore.length).toBe(height > 0 ? 0 : 6)
    tile.dispose()
  }
  expect(patch(Array(4).fill(1.66))).toBeUndefined()
  const deep = patch(Array(4).fill(-.54))!
  expect(Array.from(deep.index!.array).every(i => deep.attributes.flow.getW(i) >= 0)).toBe(true)
  deep.dispose()
})

it('shares the swash velocity even when the first triangle only carries wet gravel', () => {
  const tile = patch([1.15, -2, 1, 1.2], (_x, z) => -4 - .12*z)!
  const { position, flow } = tile.attributes
  const indices = Array.from(tile.index!.array)
  expect(indices).toHaveLength(9)
  const bank = indices[0], water = indices[6]
  expect(flow.getW(bank)).toBe(-1)
  expect(flow.getW(water)).toBeGreaterThanOrEqual(0)
  expect(position.getX(bank)).toBe(position.getX(water))
  expect(position.getZ(bank)).toBe(position.getZ(water))
  expect(flow.getY(bank)).not.toBe(0)
  expect(flow.getY(bank)).toBe(flow.getY(water))
  expect(flow.getX(bank)).toBe(flow.getX(water))
  tile.dispose()
})
