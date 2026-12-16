import * as T from 'three'
import { expect, it } from 'vitest'
import { CockpitControls } from '../cockpit/interaction'
import type { Finishes } from '../cockpit/materials'
import { outfit } from '../cockpit/outfit'
import { jamb } from '../airframe/door'
import { Companion } from './behavior'
import { dogModel } from './model'

it('clears both seatbacks, belts, cushion and cabin through the seated animation', () => {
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
  const dog = dogModel(), brain = new Companion(), p = new T.Vector3(), local = new T.Vector3()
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
      if (p.y <= forward.top) ahead = Math.min(ahead, local.copy(p).applyMatrix4(forward.inverse).z - forward.edge)
      if (p.y <= aft.top) behind = Math.min(behind, -local.copy(p).applyMatrix4(aft.inverse).z - aft.edge)
    }
  }
  expect(bounds.min.y).toBeGreaterThanOrEqual(floor)
  expect(bounds.max.y).toBeLessThan(jamb.top - 0.04)
  expect(Math.max(-bounds.min.x, bounds.max.x)).toBeLessThan(jamb.x - 0.09)
  expect(ahead).toBeGreaterThan(0)
  expect(behind).toBeGreaterThan(0)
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
