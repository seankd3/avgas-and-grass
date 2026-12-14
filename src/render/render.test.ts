import { presentationScale } from './pacing'
import * as T from 'three'
import { expect, it } from 'vitest'
import { createPipeline, defaultQuality } from './index'
import { depthRow } from './reflection'
import { configureShadow, snapSun } from './shadows'
import { plotCache, treeIndex } from './plots'
import { packPart, unpackPart } from './geometry'

it('stabilizes the world grid and keeps the wing tips inside the airframe map', () => {
  const sun = new T.DirectionalLight()
  const direction = new T.Vector3(-1, 0.39, -0.58).normalize()
  const step = configureShadow(sun, defaultQuality.world, false)
  const axis = new T.Vector3().crossVectors(sun.shadow.camera.up, direction).normalize()
  for (const n of [-143100.4, -143100, -143099.6]) {
    sun.target.position.copy(axis).multiplyScalar(n * step)
    snapSun(sun, direction, step)
    expect(sun.target.position.dot(axis) / step).toBeCloseTo(-143100, 7)
    expect(sun.position.clone().sub(sun.target.position).normalize().distanceTo(direction)).toBeLessThan(1e-10)
  }
  expect(configureShadow(sun, defaultQuality.cockpit, true)).toBeLessThan(0.009)
  expect(sun.shadow.camera.right).toBeGreaterThan(Math.hypot(5.45, 1.3, 1))
})

it('retains overlapping ground plots, even around negative coordinates and teleports', () => {
  let built = 0
  const cache = plotCache(5, (x, z) => { built++; return [x, z] })
  for (const [x, total] of [[-1, 121], [0, 132], [0, 132], [900, 253]]) {
    const seen = new Set<string>()
    cache(x, 0, ([u, v]) => seen.add(u + '/' + v))
    expect(seen.size).toBe(121)
    expect(seen.has(x - 5 + '/-5')).toBe(true)
    expect(built).toBe(total)
  }
  const trees = [{ x: -32.1, z: 0 }, { x: 31.9, z: 0 }, { x: 960, z: 0 }]
  const found: typeof trees = []
  treeIndex([{ trees }])(0, 0, 48, (tree) => found.push(tree))
  expect(found).toEqual(trees.slice(0, 2))
})

it('transfers indexed coat geometry and bounds without reconstructing model vertices', () => {
  const source = new T.BoxGeometry()
  source.setAttribute('color', source.getAttribute('normal').clone())
  const transfer: Transferable[] = []
  const data = packPart(source, transfer)
  const copy = unpackPart(structuredClone(data, { transfer }))
  expect(source.index!.array.byteLength).toBe(0)
  expect(copy.index!.count).toBe(36)
  expect(copy.boundingSphere!.radius).toBeCloseTo(Math.sqrt(3) / 2)
})

it('isolates both passes, restores picking after a failed draw and releases the extra light', () => {
  const scene = new T.Scene(), root = new T.Group(), sun = new T.DirectionalLight()
  const ambient = new T.HemisphereLight(), camera = new T.PerspectiveCamera(84, 1.6, 0.045, 17000)
  const sky = new T.Color(0x445566)
  scene.background = sky
  scene.add(root, sun, sun.target, ambient)
  const frames: unknown[] = []
  const renderer = {
    autoClearColor: true,
    render() {
      frames.push([camera.near, camera.far, root.layers.test(camera.layers), this.autoClearColor])
      if (camera.near === 0.012) throw new Error('interrupted')
    },
  }
  const pipeline = createPipeline(renderer as unknown as T.WebGLRenderer, scene, root, sun)
  const glass = new T.Mesh()
  root.add(glass)
  expect(() => pipeline.render(camera, true)).toThrow('interrupted')
  expect(scene.background).toBe(sky)
  expect(scene.matrixWorldAutoUpdate).toBe(true)
  expect(glass.layers.mask).toBe(1)
  pipeline.render(camera, false)
  expect(frames).toEqual([
    [0.45, 17000, false, true], [0.012, 8, true, false], [0.045, 17000, true, true],
  ])
  pipeline.dispose()
  expect(scene.children).toHaveLength(4)
  expect(ambient.layers.mask).toBe(1)
})

it('recovers perspective depth after the river clips the reflected camera obliquely', () => {
  const p = new T.PerspectiveCamera(84, 1.6, 0.45, 17000).projectionMatrix
  p.elements[2] = 0.2
  p.elements[6] = 0.7
  p.elements[10] = 0.35
  const row = depthRow(p, new T.Vector4())
  for (const distance of [1, 25, 5700]) {
    const clip = new T.Vector4(0.25, 0.3, -distance, 1).applyMatrix4(p)
    const ndc = clip.clone().divideScalar(clip.w)
    expect(row.dot(ndc) * clip.w).toBeCloseTo(1, 8)
  }
})

it('ignores isolated hitches, limits sustained display cost and recovers slowly', () => {
  const tick = presentationScale()
  const pixels = 3456 * 2160
  const run = (frames: number, hz: number, area = pixels) => {
    let value = 0
    for (let i = 0; i < frames; i++) value = tick(1 / hz, area)
    return value
  }
  tick(0.096, pixels)
  expect(run(90, 60)).toBe(1)
  tick(0, pixels)
  expect(run(38, 30)).toBe(0.75)
  expect(run(170, 30)).toBeCloseTo(Math.sqrt(1920 * 1080 / pixels))
  tick(0, pixels)
  expect(run(720, 60)).toBeLessThan(0.6)
  expect(run(360, 60)).toBeGreaterThan(0.6)
  expect(run(120, 30, 1920 * 1080)).toBe(1)
})
