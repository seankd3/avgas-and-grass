import * as T from 'three'
import { expect, it } from 'vitest'
import { contacts, expectContact } from './contact-test'
import { durations, newGun, update } from './guns'
import { lookForward, shotDirection } from './look'
import { catalog } from './catalog'
import { snowshoes, type Materials } from './models'
import { viewModel, type ViewInput, type Kind } from './viewmodel'

function fixture(kind: Kind | null) {
  const material = new T.MeshStandardMaterial()
  const scene = new T.Scene()
  const vm = viewModel(scene, new Proxy({} as Materials, { get: () => material }))
  const input: ViewInput = {
    camera: new T.PerspectiveCamera(), kind,
    gun: kind === 'shotgun' || kind === 'revolver' ? newGun(kind) : null,
    aim: 0, sprint: 0, speed: 0, strafe: 0, grounded: true, vy: 0, turn: [0, 0],
    wall: 9, reach: 0, pour: 0, hidden: false, fuel: 0,
  }
  const step = (dt = 1 / 60) => vm.update(dt, input)
  step()
  step(0.25)
  const left = vm.rig.getObjectByName('Left glove')!, right = vm.rig.getObjectByName('Right glove')!
  return { vm, input, step, left, right, scene }
}

it('tracks the moving pump at hip, in recoil, at the eye and while sprinting', () => {
  const { vm, input, left, right, step } = fixture('shotgun')
  vm.fire('shotgun')
  for (const t of [0.42, 0.31, 0.22, 0.12, 0]) {
    Object.assign(input.gun!, { phase: 'pump', t })
    input.aim = t > 0.25 ? 1 : 0
    input.sprint = t < 0.15 ? 1 : 0
    step()
    expectContact(contacts(left, vm.shotgun.support, p => Math.hypot(p.x, p.y) - 0.022))
    expectContact([contacts(right, vm.shotgun.trigger,
      p => Math.max(Math.abs(p.x) - 0.0025, Math.abs(p.y) - 0.011, Math.abs(p.z) - 0.003))[0]])
  }
})

it('holds the rounds through the reach and keeps the right hand in place', () => {
  for (const kind of ['shotgun', 'revolver'] as const) {
    const { vm, input, step, left, right } = fixture(kind)
    const big = kind === 'shotgun'
    const prop = vm.rig.getObjectByName(big ? 'Loose shell' : 'Loader')!
    for (const fraction of [0.28, 0.5, 0.62]) {
      Object.assign(input.gun!, { phase: big ? 'insert' : 'load', t: (1 - fraction) * (big ? 0.46 : 0.72), live: 2 })
      input.aim = fraction
      step()
      expect(prop.visible).toBe(true)
      const [index, , , , thumb] = contacts(left, prop, p => big
        ? Math.max(Math.hypot(p.x, p.z) - 0.0105, Math.abs(p.y) - 0.032)
        : Math.max(Math.hypot(p.x, p.y) - 0.01, Math.abs(p.z - 0.016) - 0.01))
      expectContact([index, thumb])
      expectContact([contacts(right, vm[kind].trigger,
        p => Math.max(Math.abs(p.x) - 0.003, Math.abs(p.y) - 0.011, Math.abs(p.z) - 0.003))[0]])
    }
  }
})

it('returns from an interrupted reload without teleporting the supporting hand', () => {
  for (const phase of ['reloadIn', 'insert']) {
    const { input, step, left } = fixture('shotgun')
    Object.assign(input.gun!, { phase, t: 0.16 })
    step()
    const at = left.getWorldPosition(new T.Vector3())
    input.gun = update(input.gun!, { fire: true, reload: false }, 0.001).gun
    step(0)
    expect(at.distanceTo(left.getWorldPosition(new T.Vector3()))).toBeLessThan(0.0001)
  }
})

it('grips both crate handles, releases the dropped item once and excludes the rig from picking', () => {
  const { vm, scene, input, step, right, left } = fixture('crate')
  for (const hand of [left, right]) {
    expect(hand.visible).toBe(true)
    const handle = vm.rig.getObjectByName(hand === left ? 'Left rope' : 'Right rope')!
    expectContact(contacts(hand, handle, p => Math.hypot(p.x, p.y) - 0.011))
  }
  const picker = new T.Raycaster(new T.Vector3(), right.getWorldPosition(new T.Vector3()).normalize())
  scene.updateMatrixWorld()
  expect(picker.intersectObject(right).length).toBeGreaterThan(0)
  expect(picker.intersectObject(scene)).toHaveLength(0)
  vm.drop()
  input.kind = null
  step()
  expect(vm.ready).toBe(false)
  expect(left.visible && right.visible).toBe(true)
  step(0.2)
  expect(vm.rig.visible).toBe(false)
  let meshes = 0, disposed = 0, instances = 0
  const instMats = new Set<T.Material>()
  const plainMats = new Set<T.Material>()
  vm.rig.traverse(o => {
    if (o instanceof T.InstancedMesh) {
      o.addEventListener('dispose', () => instances++)
      instMats.add(o.material as T.Material)
    } else if (o instanceof T.Mesh) {
      for (const mat of [o.material].flat()) plainMats.add(mat)
    }
    if (!(o instanceof T.Mesh)) return
    meshes++
    o.geometry.addEventListener('dispose', () => disposed++)
  })
  // InstancedMesh materials must not be shared with plain Meshes (avoids per-frame program variant thrash).
  for (const mat of instMats) expect(plainMats.has(mat)).toBe(false)
  vm.dispose()
  expect(scene.children).toHaveLength(0)
  expect(disposed).toBe(meshes)
  expect(instances).toBe(1)
})

it('closes both hands round the two frames of the snowshoes', () => {
  const { vm, input, step, left, right } = fixture(null), material = new T.MeshStandardMaterial()
  const pair = snowshoes(new Proxy({} as Materials, { get: () => material }))
  vm.carry(pair, catalog.snowshoes.half)
  input.kind = 'freight'
  step(0.3)
  step(0.3)
  for (const hand of [left, right]) {
    const hold = vm.rig.getObjectByName(hand === left ? 'Left hold' : 'Right hold')!
    // Two rims of 19 mm, one on the other: every finger comes round them.
    const gaps = contacts(hand, hold, (p) => Math.min(Math.hypot(p.x - 0.0095, p.z), Math.hypot(p.x + 0.0095, p.z)) - 0.0095)
    for (const gap of gaps.slice(0, 4)) expect(gap).toBeLessThan(0.008)
    expect(Math.min(...gaps)).toBeGreaterThan(-0.004)
  }
})

it('keeps swaps, binoculars and the pickup continuous, including a half-open hand', () => {
  const { vm, input, step, right } = fixture(null)
  input.reach = 0.6
  step(0.1)
  const before = right.getWorldPosition(new T.Vector3())
  input.kind = 'shotgun'
  input.gun = newGun(input.kind)
  step(0)
  expect(right.getWorldPosition(new T.Vector3()).distanceTo(before)).toBeLessThan(0.001)
  step(0.25)
  input.kind = 'revolver'
  input.gun = newGun(input.kind)
  step(0.08)
  expect(vm.shotgun.root.visible).toBe(true)
  expect(vm.revolver.root.visible).toBe(false)
  step(0.09)
  expect(vm.shotgun.root.visible).toBe(false)
  expect(vm.revolver.root.visible).toBe(true)
  step(0.25)
  input.hidden = true
  step(0.2)
  expect(vm.rig.visible).toBe(false)
})

it('keeps the eye clear at full aim, with a close wall, and through the lowering arc', () => {
  const p = new T.Vector3()
  for (const kind of ['shotgun', 'revolver', 'jerrycan', 'crate', 'toolbox', 'shovel'] as const) {
    const { vm, input, step } = fixture(kind)
    let clearance = Infinity
    for (let frame = 0; frame < 45; frame++) {
      input.aim = input.gun ? Math.min(frame / 10, 1) : 0
      if (frame === 15 && input.gun) vm.fire(input.gun.kind)
      if (frame === 20) input.wall = 0.08
      if (kind === 'shovel') input.stroke = frame < 34 ? frame / 34 : 0
      if (frame === 35) input.hidden = true
      step()
      vm.rig.updateMatrixWorld()
      vm.rig.traverseVisible(o => {
        if (!(o instanceof T.Mesh)) return
        const pos = o.geometry.attributes.position
        for (let i = 0; i < pos.count; i++) {
          p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
          // The elbows and butt can be behind the eye, outside the frustum.
          if (Math.abs(p.x) < 0.025 && Math.abs(p.y) < 0.016) clearance = Math.min(clearance, -p.z)
        }
      })
    }
    expect(clearance, kind).toBeGreaterThan(0.012)
  }
})

it('keeps the support hand in place across consecutive reload phases', () => {
  for (const kind of ['shotgun', 'revolver'] as const) {
    const { input, left, step } = fixture(kind)
    const phases = kind === 'shotgun' ? ['reloadIn', 'insert', 'reloadOut'] : ['open', 'eject', 'load', 'close']
    for (const phase of phases) {
      Object.assign(input.gun!, { phase, t: 0, tube: 4, live: 2 })
      step()
      const at = left.getWorldPosition(new T.Vector3())
      const orientation = left.getWorldQuaternion(new T.Quaternion())
      input.gun = update(input.gun!, { fire: false, reload: false }, 0).gun
      step(0)
      expect(left.getWorldPosition(new T.Vector3()).distanceTo(at), phase).toBeLessThan(0.0001)
      expect(left.getWorldQuaternion(new T.Quaternion()).angleTo(orientation), phase).toBeLessThan(0.0001)
    }
  }
})

it('centres the first aimed trace through both sights even when turning and walking', () => {
  for (const kind of ['shotgun', 'revolver'] as const) {
    const { vm, input, step } = fixture(kind)
    const camera = new T.PerspectiveCamera(62, 16 / 9)
    camera.position.set(2412, 17, -183)
    input.camera = camera
    input.speed = 2.3
    input.strafe = 1
    input.turn = [2, -1]
    step(0.12)
    input.aim = 1
    for (const [pitch, yaw, fov] of [[0.4, -1.3, 46], [-0.63, 1.8, 50], [1, 0.4, 8]]) {
      camera.fov = fov
      camera.rotation.set(pitch, -yaw, 0.006, 'YXZ')
      camera.updateMatrixWorld()
      step()
      expect(vm.rig.viewFov).toBe(52)
      const forward = lookForward(new T.Vector3(), yaw, pitch)
      const right = forward.clone().cross(camera.up).normalize()
      const trace = shotDirection(forward, right, right.clone().cross(forward), 0.032, 1, 0)
      const ray = new T.Ray(camera.position, trace)
      const { ring, bead } = vm[kind]
      for (const sight of [ring, bead]) {
        const point = sight.getWorldPosition(new T.Vector3())
        expect(ray.distanceToPoint(point)).toBeLessThan(1e-8)
        expect(Math.hypot(...point.project(camera).toArray().slice(0, 2))).toBeLessThan(1e-8)
      }
      const picker = new T.Raycaster(camera.position, trace)
      expect(picker.intersectObject(vm.rig)).toHaveLength(0)
      // Check the actual surface as well as the reference points. An
      // opaque sight base or receiver across the aperture would hit first.
      vm.rig.updateMatrixWorld()
      const first = picker.intersectObject(vm[kind].root)[0]
      expect(first.point.distanceTo(bead.getWorldPosition(new T.Vector3()))).toBeLessThan(0.008)
    }
    vm.dispose()
  }
})

it('animates the hammer, cylinder and pump inset and keeps the lens with the outgoing item', () => {
  const { vm, input, step } = fixture('revolver')
  vm.fire('revolver')
  Object.assign(input.gun!, { phase: 'recoil', t: durations.revolver.recoil * 0.74 })
  step()
  expect(vm.revolver.hammer.rotation.x).toBeGreaterThan(0.5)
  expect(vm.revolver.cylinder.rotation.z).toBeGreaterThan(0)
  Object.assign(input.gun!, { phase: 'ready', t: 0 })
  step(0.2)
  expect(vm.revolver.hammer.rotation.x).toBe(0)
  expect(vm.revolver.cylinder.rotation.z).toBeCloseTo(Math.PI / 3)
  input.kind = 'shotgun'
  input.gun = newGun('shotgun')
  step(0.2)
  step(0.25)
  const start = vm.shotgun.slide.position.z
  Object.assign(input.gun, { phase: 'pump', t: durations.shotgun.pump * 0.52 })
  step()
  expect(vm.shotgun.slide.position.z).toBeGreaterThan(start + 0.05)
  input.kind = 'toolbox'
  input.gun = null
  step(0.08)
  expect(vm.rig.viewFov).toBe(52)
  step(0.09)
  expect(vm.rig.viewFov).toBeUndefined()
  vm.dispose()
})

it('hands smoke and ejected cases to the world camera at the same screen point', () => {
  const { vm, input, step } = fixture('shotgun')
  const world = new T.PerspectiveCamera(62, 16 / 9)
  world.position.set(8, 2, -3)
  world.rotation.set(-0.3, 0.9, 0.01)
  world.updateMatrixWorld()
  input.camera = world
  step()
  const lens = world.clone()
  lens.fov = vm.rig.viewFov!
  lens.updateProjectionMatrix()
  for (const attachment of [vm.shotgun.muzzle, vm.shotgun.port]) {
    const point = attachment.getWorldPosition(new T.Vector3()).project(lens)
    const effect = vm.effectPoint(attachment, world).project(world)
    expect(effect.x).toBeCloseTo(point.x, 8)
    expect(effect.y).toBeCloseTo(point.y, 8)
  }
  vm.dispose()
})

it('keeps both hands on the shovel through a stroke', () => {
  const { vm, input, step, left, right } = fixture('shovel')
  const at = (o: T.Object3D) => o.getWorldPosition(new T.Vector3())
  const apart = () => at(left).distanceTo(at(right))
  const held = apart(), low = [] as number[]
  for (const t of [0.1, 0.3, 0.42, 0.6, 0.8, 0.95, 0]) {
    input.stroke = t
    step(1e-4)
    expect(left.visible && right.visible).toBe(true)
    expect(apart()).toBeCloseTo(held, 5)
    low.push(at(left).y)
  }
  expect(Math.max(...low) - Math.min(...low)).toBeGreaterThan(0.1)
  vm.dispose()
})
