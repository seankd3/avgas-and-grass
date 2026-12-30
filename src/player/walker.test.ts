import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, runway, strips } from '../land'
import { casterLayer } from '../render/shadows'
import { anchors } from './anchors'
import type { Materials } from './models'
import { grips, handholds } from './push'
import { slide } from './slide'
import { stepLength, walker, type Gait } from './walker'

function fixture() {
  const scene = new T.Scene(), material = new T.MeshStandardMaterial()
  const figure = walker(scene, new Proxy({} as Materials, { get: () => material }))
  const home = strips[0]
  expect(runway(home.x, home.z)).toBeTruthy()
  const g: Gait = {
    eye: new T.Vector3(home.x, altitude(home.x, home.z) + 1.66, home.z), yaw: 0, pitch: 0, ground: altitude(home.x, home.z), depth: 0,
    grounded: true, vx: 0, vz: 0, phase: 0, step: 0.7, shod: false, busy: [undefined, undefined], braced: 0,
  }
  const run = (seconds: number, speed: number, turn = 0, each = () => {}) => {
    const dt = 1 / 60
    for (let t = 0; t < seconds; t += dt) {
      g.yaw += turn * dt
      g.vx = speed * Math.sin(g.yaw)
      g.vz = -speed * Math.cos(g.yaw)
      g.step = stepLength(speed, false, false)
      g.eye.x += g.vx * dt
      g.eye.z += g.vz * dt
      g.ground = altitude(g.eye.x, g.eye.z)
      g.eye.y = g.ground + 1.66
      g.phase += (dt * speed * Math.PI) / g.step
      figure.pose(g, dt)
      each()
    }
  }
  return { scene, figure, g, run }
}

it('plants each boot where it lands until its next step, walking, running and turning', () => {
  for (const [speed, turn] of [[1.3, 0], [4.1, 0], [4.1, 0.8], [6.6, 0]]) {
    const { figure, run } = fixture()
    run(1, speed, turn)
    let was = figure.feet(), steps = 0, planted = 0
    run(3, speed, turn, () => {
      const now = figure.feet()
      now.forEach((f, k) => {
        if (f.down && was[k].down) {
          expect(Math.hypot(f.x - was[k].x, f.z - was[k].z)).toBeLessThan(1e-9)
          planted++
        } else if (f.down) steps++
      })
      was = now
    })
    expect(planted).toBeGreaterThan(60)
    expect(Math.abs(steps - (3 * speed) / stepLength(speed, false, false))).toBeLessThan(2.5)
  }
})

it('stands with both boots on the ground, and shuffles round after the eyes', () => {
  const { figure, g, run } = fixture()
  run(1, 0)
  for (const f of figure.feet()) expect(Math.abs(f.y - altitude(f.x, f.z))).toBeLessThan(0.03)
  const before = figure.feet()
  g.yaw = 1.6
  run(1.5, 0)
  figure.feet().forEach((f, k) => {
    expect(f.down).toBe(true)
    expect(Math.hypot(f.x - before[k].x, f.z - before[k].z)).toBeGreaterThan(0.1)
    expect(Math.hypot(f.x - g.eye.x, f.z - g.eye.z)).toBeLessThan(0.45)
  })
})

it('leaves only the shadow of a hand the first-person view draws, and of the head', () => {
  const { figure, g, run } = fixture()
  run(0.1, 0)
  const seen = () => {
    const names = new Set<string>()
    figure.root.traverse((o) => { if (o instanceof T.Mesh && o.visible && o.layers.isEnabled(0)) for (let p: T.Object3D | null = o; p; p = p.parent) names.add(p.name) })
    return names
  }
  expect(seen()).toContain('Left hand')
  expect(seen()).toContain('Right hand')
  g.busy = [undefined, { pos: g.eye.clone().add(new T.Vector3(0.2, -0.2, -0.5)), quat: new T.Quaternion(), grasp: 'stick' }]
  run(0.1, 0)
  expect(seen()).toContain('Left hand')
  expect(seen()).not.toContain('Right hand')
  figure.root.traverse((o) => {
    if (o instanceof T.Mesh) expect(o.castShadow && (o.layers.isEnabled(0) || o.layers.isEnabled(casterLayer))).toBe(true)
  })
})

it('lays the hands on the airplane where the pilot stands, a shoulder apart and in reach', () => {
  const strut = grips.find((g) => g.what === 'strut' && g.at[0] > 0)!, wheel = grips.find((g) => g.what === 'wheel' && g.at[0] > 0)!
  const eyes = [[grips[0], [0.6, 0.7, 5.3]], [grips[0], [0.8, 0.7, 2.7]], [grips[0], [-2.2, 0.7, 4]], [strut, [strut.at[0], 0.2, strut.at[2] + 0.8]],
    [wheel, [wheel.at[0], 0.2, wheel.at[2] + 1]]] as const
  for (const [grip, at] of eyes) {
    const eye = new T.Vector3(...at), [left, right] = handholds(grip, eye)
    const way = right.pos.clone().add(left.pos).multiplyScalar(0.5).sub(eye)
    expect(Math.hypot(way.x, way.z), grip.what).toBeLessThan(1.3)
    expect(left.pos.distanceTo(right.pos)).toBeGreaterThan(0.15)
    expect(left.pos.distanceTo(right.pos)).toBeLessThan(0.65)
    // The fingers reach away from the pilot, never back.
    for (const h of [left, right]) expect(new T.Vector3(0, 0, -1).applyQuaternion(h.quat).setY(0).dot(way.clone().setY(0))).toBeGreaterThan(0)
    // The right hand is on the right.
    if (grip.what !== 'strut') expect(right.pos.clone().sub(left.pos).dot(way.clone().setY(0).cross(new T.Vector3(0, 1, 0)))).toBeGreaterThan(0)
  }
  expect(anchors.tire).toBeGreaterThan(0.3)
})

it('slides a step along whatever is in its way', () => {
  // A wall along x at z = -1, met at a slant.
  const step = slide(0.05, -0.02, (_, z) => z >= -1e-9)!
  expect(step[0]).toBeGreaterThan(0.03)
  expect(slide(0, -1, () => false)).toBeUndefined()
})
