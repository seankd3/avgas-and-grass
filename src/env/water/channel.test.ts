import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude } from '../../land'
import { inland, runoff } from '../../worldsim'
import { stream } from '../../../tests/spots'
import { channelGeometry, surfaceCurrent } from './channel'
import { fragmentShader, vertexShader } from './shader'
import { glacialRiver, waterExtent, waterLevel } from '../river'

function patch(heights: number[], surface = (_x: number, _z: number) => -4) {
  const positions = Float32Array.from(
    heights.flatMap((y, i) => [7 * (i % 2), y, 7 * Math.floor(i / 2)]),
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

it('decides the gravel pass per triangle, so a partly covered pixel stays water', () => {
  for (const shader of [vertexShader, fragmentShader]) expect(shader).toContain('flat varying float gravelPass;')
  expect(vertexShader).toContain('gravelPass = flow.w < 0. ? 1. : 0.;')
  expect(fragmentShader).toContain('if(gravelPass>.5)')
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


it('leaves the sea still and runs every stream down its own valley', () => {
  const still = patch([-4, -4, -4, -4])!.getAttribute('flow')
  for (let i = 0; i < still.count; i++) expect(Math.hypot(still.getX(i), still.getY(i))).toBe(0)
  const { x, z } = stream()
  const [vx, vz] = surfaceCurrent(x, z, inland(x, z), altitude)
  expect(Math.hypot(vx, vz)).toBeGreaterThan(0.2)
  // A hundred metres on, the water stands no higher.
  const level = (u: number, v: number) => altitude(u, v) + inland(u, v)
  let u = x, v = z
  for (let k = 0; k < 40; k++) {
    const way = runoff(u, v, true)!
    u += 5 * Math.cos(way.angle)
    v += 5 * Math.sin(way.angle)
  }
  expect(level(u, v)).toBeLessThan(level(x, z) + 1.5)
})

it('measures how near water is to the water itself, not to the land its patch also holds', () => {
  // A wide patch with land on the left, a gravel bank, and sea only on the far right.
  const patch = {
    position: new Float32Array([0, 9, 0, 1000, 0.1, 0, 1800, 0, -50, 2000, 0, 50]),
    flow: new Float32Array([0, 0, 0, 0, 0, 0, 1, -1, 0, 0, 2, 0, 0, 0, 5, 0]),
  }
  const level = waterLevel(patch), extent = waterExtent(patch, level)
  expect(level).toBe(0)
  expect(extent.min.x).toBe(1800)
  expect(extent.distanceToPoint(new T.Vector3(0, 0, 0))).toBeCloseTo(1800)
})
