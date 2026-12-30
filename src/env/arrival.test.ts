import * as T from 'three'
import { expect, it } from 'vitest'
import { arrivals, secondsToSight } from './arrival'

function flight() {
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(), course = { vx: 0, vz: -60 }
  const log: string[] = []
  let now = 0, cost = 1
  const renderer = {
    initTexture: (t: T.Texture) => { log.push(t.name); now += cost },
    compile: (o: T.Object3D) => { log.push(o.name); now += cost },
  } as unknown as T.WebGLRenderer
  arrivals(scene, camera, course, () => now)
  function place(name: string, x: number, z: number, count = 1) {
    const root = new T.Group()
    root.position.set(x, 0, z)
    const maps = Array.from({ length: count }, (_, k) => {
      const map = new T.Texture()
      map.name = `${name} map ${k}`
      map.needsUpdate = true
      const mesh = new T.Mesh(new T.BoxGeometry(), new T.MeshBasicMaterial({ map }))
      mesh.name = `${name} mesh ${k}`
      root.add(mesh)
      return map
    })
    scene.add(root)
    return maps
  }
  return {
    scene, camera, course, log, place,
    set cost(ms: number) { cost = ms },
    frame(view: T.Camera = camera) {
      view.updateMatrixWorld()
      const before = now
      scene.onBeforeRender(renderer, scene, view, null as never, null as never, null as never)
      const spent = now - before
      now += 16
      return spent
    },
  }
}

it('estimates arrival from the closing speed', () => {
  const eye = new T.Vector3(), course = { vx: 0, vz: -60 }
  expect(secondsToSight(new T.Vector3(0, 0, -2600 - 600), eye, course)).toBeCloseTo(10)
  expect(secondsToSight(new T.Vector3(0, 0, 9000), eye, course)).toBe(Infinity)
  expect(secondsToSight(new T.Vector3(9000, 0, 0), eye, course)).toBe(Infinity)
  expect(secondsToSight(new T.Vector3(0, 900, 2000), eye, course)).toBe(0)
})

it('prepares the soonest place first, once, and leaves the ones behind alone', () => {
  const f = flight()
  f.place('later', 0, -4600)
  f.place('sooner', 0, -3600)
  f.place('behind', 0, 5000)
  f.place('distant', 0, -20000)
  for (let k = 0; k < 200; k++) f.frame()
  expect(f.log.map(s => s.split(' ')[0])).toEqual(['sooner', 'sooner', 'later', 'later'])
  // Course changes bring the others in, and nothing twice.
  f.course.vz = 60
  for (let k = 0; k < 200; k++) f.frame()
  expect(f.log.slice(4).every(s => s.startsWith('behind'))).toBe(true)
  expect(new Set(f.log).size).toBe(f.log.length)
})

it('stays inside the frame budget, spends more when close, and finishes before arrival', () => {
  const f = flight()
  f.place('camp', 0, -2600 - 60 * 20, 70)
  f.cost = 0.5
  let calm = 0, hurried = 0, frames = 0
  while (f.log.length < 140) {
    const seconds = secondsToSight(f.scene.children[0].position, f.camera.position, f.course)
    expect(seconds).toBeGreaterThan(0)
    const spent = f.frame()
    if (seconds > 6) calm = Math.max(calm, spent)
    else hurried = Math.max(hurried, spent)
    // Twenty times the real speed, to reach the last seconds.
    f.camera.position.z -= 60 * 0.016 * 32
    frames++
  }
  expect(calm).toBe(2)
  expect(hurried).toBe(6)
  expect(frames).toBeLessThan(40)
})

it('ignores the mirror and cabin passes, and returns for a texture still downloading', () => {
  const f = flight()
  const [map] = f.place('camp', 0, -3000)
  f.place('next', 0, -4000)
  map.version = 0
  f.frame(new T.PerspectiveCamera())
  f.camera.layers.set(4)
  f.frame()
  expect(f.log).toEqual([])
  f.camera.layers.set(0)
  for (let k = 0; k < 100; k++) f.frame()
  // The wait does not hold up the place after it.
  expect(f.log).toEqual(['camp mesh 0', 'next mesh 0', 'next map 0'])
  map.needsUpdate = true
  for (let k = 0; k < 200; k++) f.frame()
  expect(f.log.slice(3)).toEqual(['camp map 0'])
})

it('builds the shadow shader of a thing that has its own', () => {
  const f = flight()
  f.place('camp', 0, -3000)
  const mesh = f.scene.children[0].children[0] as T.Mesh, shadow = new T.MeshDepthMaterial(), compiled: unknown[] = []
  mesh.castShadow = true
  mesh.customDepthMaterial = shadow
  const renderer = { initTexture() {}, compile: (o: T.Mesh) => compiled.push(o.material) } as unknown as T.WebGLRenderer
  for (let k = 0; k < 50; k++) f.scene.onBeforeRender(renderer, f.scene, f.camera, null as never, null as never, null as never)
  expect(compiled).toEqual([mesh.material, shadow])
  // The same faces the shadow map itself will draw.
  expect(shadow.side).toBe(T.BackSide)
})

it('leaves out what is only there to cast a shadow', () => {
  const f = flight()
  f.place('camp', 0, -3000)
  f.scene.children[0].children[0].layers.set(2)
  for (let k = 0; k < 50; k++) f.frame()
  expect(f.log).toEqual([])
})
