import * as T from 'three'
import { expect, it } from 'vitest'
import { CockpitControls } from '../cockpit/interaction'
import type { Finishes } from '../cockpit/materials'
import { outfit } from '../cockpit/outfit'
import { jamb } from '../airframe/door'
import { Companion } from './behavior'
import { dogModel } from './model'
import { strideLength } from './gait'

it('clears both seatbacks, belts, cushion, cabin and the hanging headset through the seated animation', () => {
  const fixed = new T.Group(), aircraft = new T.Group()
  aircraft.add(fixed)
  const finish = new T.MeshStandardMaterial()
  const finishes = new Proxy({} as Finishes, { get: () => finish })
  outfit(fixed, aircraft, finishes, () => new T.Mesh(), new CockpitControls())
  const [front, rear] = fixed.children
  aircraft.updateMatrixWorld(true)
  const back = (seat: T.Object3D) => seat.children.find(o => o.position.y > 0.2)!
  // Work in each reclined back's frame, enclosing even the harness hardware.
  function limit(seat: T.Object3D, sign: number) {
    const b = back(seat), inverse = b.matrixWorld.clone().invert()
    const p = new T.Vector3()
    let edge = -Infinity, top = -Infinity
    b.traverse(o => {
      if (!(o instanceof T.Mesh)) return
      const pos = o.geometry.attributes.position
      top = Math.max(top, new T.Box3().setFromObject(o).max.y)
      for (let i = 0; i < pos.count; i++)
        edge = Math.max(edge, sign * p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(inverse).z)
    })
    return { inverse, edge, top }
  }
  const forward = limit(front, 1), aft = limit(rear, -1)
  let floor = -Infinity
  for (const part of rear.children)
    if (part !== back(rear)) floor = Math.max(floor, new T.Box3().setFromObject(part).max.y)
  // The hanging headset, in cells of a centimetre that one point of the dog would fill.
  const cell = ({ x, y, z }: T.Vector3) => `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`
  const phones = new Set<string>(), hung = aircraft.children.find(o => o.name === 'headset')!
  const dog = dogModel(), brain = new Companion(), p = new T.Vector3(), local = new T.Vector3()
  hung.traverse(o => {
    if (!(o instanceof T.Mesh)) return
    const pos = o.geometry.attributes.position
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld)
      // Room to swing: three centimetres each way.
      for (let k = 0; k < 343; k++) phones.add(cell(local.set(p.x + (k % 7 - 3) / 100, p.y + (Math.floor(k / 7) % 7 - 3) / 100, p.z + (Math.floor(k / 49) - 3) / 100)))
    }
  })
  let touched = 0
  const { mesh } = dog
  aircraft.add(mesh)
  const bounds = new T.Box3()
  let ahead = Infinity, behind = Infinity
  for (let i = 0; i < 16; i++) {
    brain.time = i * 1.17
    dog.pose(brain, { door: i % 3 === 0, bank: i % 2 ? 1 : -1, load: i % 4 < 2 ? -1 : 1, perk: i % 2 }, 0, 0)
    mesh.updateMatrixWorld()
    for (let j = 0; j < mesh.geometry.attributes.position.count; j++) {
      mesh.getVertexPosition(j, p).applyMatrix4(mesh.matrixWorld)
      bounds.expandByPoint(p)
      if (phones.has(cell(p))) touched++
      if (p.y <= forward.top) ahead = Math.min(ahead, local.copy(p).applyMatrix4(forward.inverse).z - forward.edge)
      if (p.y <= aft.top) behind = Math.min(behind, -local.copy(p).applyMatrix4(aft.inverse).z - aft.edge)
    }
  }
  expect(bounds.min.y).toBeGreaterThanOrEqual(floor)
  expect(bounds.max.y).toBeLessThan(jamb.top - 0.04)
  expect(Math.max(-bounds.min.x, bounds.max.x)).toBeLessThan(jamb.x - 0.09)
  expect(ahead).toBeGreaterThan(0)
  expect(behind).toBeGreaterThan(0)
  expect(phones.size).toBeGreaterThan(1000)
  expect(touched).toBe(0)
  dog.dispose()
})

it('keeps the four soles grounded at rest and lifts diagonal pairs in a trot', () => {
  const model = dogModel(), b = new Companion()
  const ride = { door: false, bank: 0, load: 0, perk: 0 }
  b.mode = 'following'
  model.pose(b, ride, 0, 0)
  const p = new T.Vector3(), body = new T.Box3()
  const g = model.mesh.geometry
  let lowest = Infinity
  for (let i = 0; i < g.attributes.position.count; i++) {
    model.mesh.getVertexPosition(i, p)
    lowest = Math.min(lowest, p.y)
    if (g.attributes.skinIndex.getX(i) === 0) body.expandByPoint(p)
  }
  expect(lowest).toBeCloseTo(0, 4)
  expect(body.max.y).toBeGreaterThan(0.56)
  expect(body.max.y).toBeLessThan(0.65)
  expect(model.muzzle.z - body.min.z).toBeGreaterThan(0.85)
  b.speed = 3
  for (let i = 0; i < 2; i++) {
    b.stride = (i + 0.5) * Math.PI
    model.pose(b, ride, 0, 1 / 60)
    const feet = model.legs.map(leg => leg.paw.position.y)
    expect(feet[0]).toBeCloseTo(feet[3])
    expect(feet[1]).toBeCloseTo(feet[2])
    expect(feet[i]).toBeCloseTo(0.029)
    expect(feet[1 - i]).toBeGreaterThan(0.09)
  }
  model.dispose()
})

it('keeps planted paws on their spot from a walk to a lope, straight on and turning', () => {
  const model = dogModel()
  for (const speed of [0.8, 1.4, 2.5, 4.1, 6.6]) for (const turn of [0, 0.9]) {
    model.reset()
    const b = new Companion(), ride = { door: false, bank: 0, load: 0, perk: 0 }
    b.mode = 'following'
    b.speed = speed
    const dt = 1 / 60, at = new T.Vector3()
    const last = model.legs.map(() => new T.Vector3()), down = [false, false, false, false]
    let slid = 0, ground = 0, planted = 0, stretch = 0
    for (let i = 0; i < 240; i++) {
      b.yaw += turn * dt
      b.x += Math.sin(b.yaw) * speed * dt
      b.z += Math.cos(b.yaw) * speed * dt
      b.stride += Math.PI * 2 * speed * dt / strideLength(speed)
      model.mesh.position.set(b.x, 0, b.z)
      model.mesh.rotation.y = b.yaw
      model.pose(b, ride, 0, dt)
      model.mesh.updateWorldMatrix(true, false)
      model.legs.forEach((leg, k) => {
        at.copy(leg.paw.position).setY(0).applyMatrix4(model.mesh.matrixWorld)
        // The first stride has the whole dog leaving a standstill in one frame.
        if (i > 40) stretch = Math.max(stretch, leg.upper.scale.y, leg.lower.scale.y)
        if (leg.planted) planted++
        if (leg.planted && down[k]) {
          slid += at.distanceTo(last[k])
          ground += speed * dt
        }
        down[k] = leg.planted
        last[k].copy(at)
      })
    }
    expect(planted).toBeGreaterThan(200)
    expect(slid / ground).toBeLessThan(0.03)
    // The lope this replaced stretched a hind leg to 1.51 of its length.
    expect(stretch).toBeLessThan(1.52)
  }
  model.dispose()
}, 20000)
