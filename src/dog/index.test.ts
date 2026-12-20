import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { Plane } from '../flight'
import { aboard, changed } from '../career/aboard'
import { loadSheet, stock } from '../career/loadsheet'
import { loadRows } from '../career/paper'
import { createWildlife } from '../wildlife'
import { clearings, populate } from '../wildlife/habitat'
import { altitude, strips } from '../land'
import { collisions } from '../collision'
import { camp, markers } from '../places/destinations'
import { Yard } from '../places/yard'
import type { Obstacles } from '../world'
import { createDog, terrain } from './index'
import { tracks } from './effects'

const weather = { temp: -5, rain: 0, snow: 0.8 }
const env = { blocked: () => false, danger: () => undefined }

function setup() {
  const scene = new T.Scene(), aircraft = new T.Group(), plane = new Plane()
  aircraft.position.copy(plane)
  aircraft.rotation.x = plane.pitch
  scene.add(aircraft)
  const camera = new T.PerspectiveCamera()
  camera.position.set(plane.x + 6, plane.y + 0.45, plane.z + 3)
  const dog = createDog(scene, aircraft, env)
  const update = (walk: boolean, locked = false) => dog.update(1 / 30, camera, plane, walk, false, weather, 0.6, locked)
  return { scene, aircraft, plane, dog, camera, update }
}

it('adds 28 kg at +37 in only while riding, retaining the actual stowed gear', () => {
  const { dog, plane, update, aircraft } = setup()
  const load = () => aboard({ stowed: [] }, [60, 60], [{ name: 'tools', kg: 8 }], dog.payload)
  update(true)
  const light = load()
  plane.setLoad(light)
  const mass = plane.mass, balance = plane.balance
  update(false)
  expect(dog.mesh.parent).toBe(aircraft)
  expect(changed(light, load())).toBe(true)
  plane.setLoad(load())
  expect(plane.mass - mass).toBeCloseTo(28, 6)
  expect(Math.round(plane.balance.weight - balance.weight)).toBe(62)
  expect(plane.balance.arm).toBeCloseTo((balance.arm * mass + 37 * 28) / (mass + 28), 6)
  expect(plane.balance.arm).toBeGreaterThan(balance.arm)
  expect(plane.load.cargo).toEqual(light.cargo)
  const rows = loadRows(loadSheet([], 120, stock), 120, {
    ...plane.balance, grossKg: plane.mass, companionKg: plane.load.passenger, baggageKg: 8,
  })
  expect(rows[2]).toEqual(['Rear 28   Bags 8   Pod 0 kg', false])
  update(true)
  plane.setLoad(load())
  expect(plane.mass).toBeCloseTo(mass, 6)
  dog.dispose()
})

it('constructs headlessly, stays deterministic while locked, and releases every draw once', () => {
  const { dog, scene, camera, update } = setup()
  const { mesh } = dog
  const disposed = vi.fn()
  mesh.geometry.addEventListener('dispose', disposed)
  expect(mesh.castShadow && mesh.receiveShadow).toBe(true)
  expect(mesh.geometry.groups).toHaveLength(0)
  expect(mesh.material.map && mesh.material.normalMap && mesh.material.roughnessMap).toBeTruthy()
  update(true)
  dog.whistle(camera)
  for (let i = 0; i < 20; i++) update(true)
  const prints = scene.getObjectByName('Paw prints') as T.InstancedMesh
  expect(prints.count).toBeGreaterThan(0)
  expect(dog.brain.y).toBeCloseTo(altitude(dog.brain.x, dog.brain.z))
  expect(mesh.parent).toBe(scene)
  update(true, true)
  const snapshot = dog.snapshot()
  const matrices = () => mesh.skeleton.bones.map(b => b.matrixWorld.toArray())
  const pose = matrices()
  camera.position.x += 9
  for (let i = 0; i < 10; i++) update(true, true)
  expect(matrices()).toEqual(pose)
  expect(dog.snapshot()).toEqual(snapshot)
  update(false)
  dog.restore(JSON.parse(JSON.stringify(snapshot)))
  expect(dog.snapshot()).toEqual(snapshot)
  dog.dispose()
  dog.dispose()
  expect(disposed).toHaveBeenCalledTimes(1)
  expect(scene.children).toHaveLength(1)
  expect(mesh.parent).toBeNull()
})

it('makes staged locks independent of prior strip, stay state, mid-sit pose, or moving wildlife', () => {
  const threat = new T.Vector3(120, 4, -2300)
  const freshScene = new T.Scene(), freshAircraft = new T.Group(), freshPlane = new Plane()
  freshAircraft.position.set(110, 3.8, -2311)
  freshAircraft.rotation.x = freshPlane.pitch
  freshAircraft.updateMatrixWorld(true)
  freshScene.add(freshAircraft)
  const freshCam = new T.PerspectiveCamera()
  freshCam.position.set(114, 5.2, -2307)
  const freshDog = createDog(freshScene, freshAircraft, { blocked: () => false, danger: () => threat })
  freshDog.update(1 / 30, freshCam, freshPlane, true, false, weather, 0.2, true)
  const expectedPose = freshDog.mesh.skeleton.bones.map(b => b.matrixWorld.toArray())
  const expectedSnap = freshDog.snapshot()
  expect(expectedSnap.mode).toBe('following')

  // Moving nearby danger must not perturb a staged walk.
  threat.set(98, 4, -2325)
  freshDog.update(1 / 30, freshCam, freshPlane, true, false, weather, 0.2, true)
  expect(freshDog.snapshot()).toEqual(expectedSnap)
  expect(freshDog.mesh.skeleton.bones.map(b => b.matrixWorld.toArray())).toEqual(expectedPose)

  const carried = setup()
  // Walk at Spruce Creek, command stay so the dog sits, then jump to a staged Otter Bar walk.
  carried.dog.update(1 / 30, carried.camera, carried.plane, true, false, weather, 0.2, false)
  carried.camera.position.set(carried.dog.brain.x + 0.5, carried.dog.brain.y + 1.5, carried.dog.brain.z)
  carried.dog.whistle(carried.camera)
  carried.dog.update(0.05, carried.camera, carried.plane, true, false, weather, 0.2, false)
  carried.aircraft.position.set(110, 3.8, -2311)
  carried.aircraft.updateMatrixWorld(true)
  carried.camera.position.set(114, 5.2, -2307)
  carried.dog.update(1 / 30, carried.camera, carried.plane, true, false, weather, 0.2, true)

  expect(carried.dog.snapshot()).toEqual(expectedSnap)
  expect(carried.dog.mesh.skeleton.bones.map(b => b.matrixWorld.toArray())).toEqual(expectedPose)
  freshDog.dispose()
  carried.dog.dispose()
})

it('resets location, stay command and payload cleanly when restarting a walk', () => {
  const { dog, plane, camera, aircraft } = setup()
  dog.update(1 / 30, camera, plane, true, false, weather, 0, false)
  camera.position.set(dog.brain.x + 0.4, dog.brain.y + 1.5, dog.brain.z)
  dog.whistle(camera)
  expect(dog.brain.stay).toBe(true)
  expect(dog.payload).toBe(0)
  dog.reset()
  expect(dog.brain.mode).toBe('aboard')
  expect(dog.brain.stay).toBe(false)
  expect(dog.payload).toBe(28)
  expect(dog.mesh.parent).toBe(aircraft)
  dog.dispose()
})

it('keeps the entire skinned dog mesh out of solid Spruce Creek hangar walls while exploring', async () => {
  const obstacles: Obstacles = []
  const shell = new Yard(strips[0], obstacles), near = new Yard(strips[0], obstacles)
  markers(shell)
  camp(shell, near, [])
  const world = await collisions(obstacles)
  try {
    const scene = new T.Scene(), aircraft = new T.Group(), plane = new Plane()
    aircraft.position.set(0, strips[0].y, 0)
    aircraft.updateMatrixWorld(true)
    scene.add(aircraft)
    const camera = new T.PerspectiveCamera()
    camera.position.set(-36, strips[0].y + 1.7, 4.5)
    const dog = createDog(scene, aircraft, { blocked: world.blocked, danger: () => undefined })
    const mild = { temp: 12, rain: 0, snow: 0 }
    // Start inside the hangar near the pilot and explore for 18 s at 60 Hz across
    // both the outer walls and the shop machines lining the bay.
    dog.brain.mode = 'following'
    dog.brain.x = -36
    dog.brain.z = 3
    dog.brain.y = strips[0].y + 0.085
    const pos = dog.mesh.geometry.attributes.position
    const solids = obstacles.filter(
      o => o.h > 0.3 && o.y < strips[0].y + 2 && Math.abs(o.x + 36) < 12 && Math.abs(o.z + 4) < 14,
    )
    expect(solids.length).toBeGreaterThan(0)
    const skinIndex = dog.mesh.geometry.attributes.skinIndex
    const skinWeight = dog.mesh.geometry.attributes.skinWeight
    const worldBones = dog.mesh.skeleton.bones.map(() => new T.Matrix4())
    const vx = new T.Vector3()
    let checkedFrames = 0
    for (let step = 0; step < 1080; step++) {
      dog.update(1 / 60, camera, plane, true, false, mild, 0, false)
      const nearSolids = solids.filter(o =>
        Math.abs(dog.brain.x - o.x) < o.w / 2 + 1.2 && Math.abs(dog.brain.z - o.z) < o.d / 2 + 1.2,
      )
      if (!nearSolids.length) continue
      checkedFrames++
      dog.mesh.skeleton.update()
      for (let b = 0; b < worldBones.length; b++) {
        worldBones[b].multiplyMatrices(dog.mesh.matrixWorld, dog.mesh.skeleton.bones[b].matrixWorld)
          .multiply(dog.mesh.skeleton.boneInverses[b])
      }
      let hits = 0
      for (let i = 0; i < pos.count; i++) {
        vx.fromBufferAttribute(pos, i)
        const b0 = skinIndex.getX(i), w0 = skinWeight.getX(i)
        const b1 = skinIndex.getY(i), w1 = skinWeight.getY(i)
        const m0 = worldBones[b0].elements
        let x = (m0[0] * vx.x + m0[4] * vx.y + m0[8] * vx.z + m0[12]) * w0
        let y = (m0[1] * vx.x + m0[5] * vx.y + m0[9] * vx.z + m0[13]) * w0
        let z = (m0[2] * vx.x + m0[6] * vx.y + m0[10] * vx.z + m0[14]) * w0
        if (w1 > 0) {
          const m1 = worldBones[b1].elements
          x += (m1[0] * vx.x + m1[4] * vx.y + m1[8] * vx.z + m1[12]) * w1
          y += (m1[1] * vx.x + m1[5] * vx.y + m1[9] * vx.z + m1[13]) * w1
          z += (m1[2] * vx.x + m1[6] * vx.y + m1[10] * vx.z + m1[14]) * w1
        }
        for (const o of nearSolids) {
          if (
            Math.abs(x - o.x) < o.w / 2 - 0.01 &&
            Math.abs(z - o.z) < o.d / 2 - 0.01 &&
            y > o.y + 0.02 && y < o.y + o.h - 0.02
          ) hits++
        }
      }
      expect(hits, `step ${step} dog at (${dog.brain.x.toFixed(2)}, ${dog.brain.z.toFixed(2)})`).toBe(0)
    }
    expect(checkedFrames).toBeGreaterThan(0)
    dog.dispose()
  } finally {
    world.dispose()
  }
})

it('uses the raised bay floor, streamed trunks, static obstacles and the aircraft hull', () => {
  const aircraft = new T.Group()
  aircraft.position.set(0, 9.4, 0)
  const ground = terrain(aircraft, {
    ...env, blocked: p => p.x < -45,
    nearby: (_, test) => test({ x: 3, y: 8, z: 4, w: 0.2, d: 0.2, h: 4 }),
  })
  expect(ground.height(-36, -4)).toBeCloseTo(8.085)
  expect(ground.shelter({ x: -33, z: -4 })).toEqual({ x: -43.4, z: -4 })
  expect(ground.clear(-46, -4, 8)).toBe(false)
  expect(ground.clear(3, 4, 8)).toBe(false)
  expect(ground.clear(0, 0, 8)).toBe(false)
  expect(ground.clear(5, 4, 8)).toBe(true)
})

it('overwrites the oldest footprint in the same instance buffer', () => {
  const pool = tracks(new T.Scene()), dog = new T.Group()
  const m = pool.mesh.instanceMatrix, p = new T.Vector3(), height = () => 3
  expect(pool.mesh.visible).toBe(false)
  expect(m.usage).not.toBe(T.DynamicDrawUsage)
  const version = m.version
  for (let i = 0; i <= m.count; i++) pool.mark(dog, p.set(i, 0, 0), height)
  expect(pool.mesh.visible).toBe(true)
  expect(m.version).toBeGreaterThan(version)
  expect(pool.mesh.count).toBe(m.count)
  expect(pool.mesh.instanceMatrix).toBe(m)
  expect(m.array[12]).toBe(m.count)
  pool.clear()
  expect(pool.mesh.visible).toBe(false)
  pool.mark(dog, p.set(4, 0, 2), height)
  expect(pool.mesh.visible).toBe(true)
  expect(pool.mesh.count).toBe(1)
  expect(m.array[12]).toBe(4)
  pool.dispose()
})

it.each(['bear', 'moose'])('picks up a real %s behind the camera before it enters the view', species => {
  const land = { altitude: (x: number) => 100 + Math.sin(x / 10) * 7, surface: () => 100 }
  const clear = clearings()
  const animal = Array.from({ length: 100 }, (_, i) => populate(i + 5, 0, 18, land, clear))
    .find(plot => plot[0]?.brain.species === species)![0]
  const scene = new T.Scene(), camera = new T.PerspectiveCamera()
  camera.position.copy(animal.p)
  camera.position.z -= 15
  const wildlife = createWildlife(scene, land)
  wildlife.update(0, camera, { x: 0, y: 0, z: 0, throttle: 0 }, true, 18)
  expect(wildlife.nearestDanger(camera.position, 14)).toBeUndefined()
  expect(wildlife.nearestDanger(camera.position, 55)).toEqual(animal.p)
  wildlife.dispose()
})

it('can disembark directly into a staged walk without stepping time or producing NaN bones', () => {
  const { dog, camera, update } = setup()
  camera.position.set(12, 9, 22)
  update(true, true)
  expect(dog.brain.mode).toBe('following')
  expect(dog.brain.time).toBe(0)
  expect(dog.brain.speed).toBe(0)
  for (const bone of dog.mesh.skeleton.bones) expect(bone.matrixWorld.elements.every(Number.isFinite)).toBe(true)
  dog.dispose()
})
