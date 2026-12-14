import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { Behavior } from './behavior'
import { plumage } from './flight'
import { packCoat, unpackCoat } from './parts'
import { anatomy, buildParts } from './rig'
import { batch, previousPoses, silhouette } from './distance'

describe('worker wildlife meshes', () => {
  it('keeps skin ranges, tip weights and wet surfaces across worker transfer', () => {
    const parts = buildParts('bear').map((g) => {
      const transfer: Transferable[] = []
      const data = packCoat(g, transfer)
      const copy = unpackCoat(structuredClone(data, { transfer }))
      expect(copy.boundingSphere!.radius).toBeGreaterThan(0)
      expect(copy.getAttribute('surface').count).toBe(copy.getAttribute('position').count)
      expect(copy.userData.skin % 3).toBe(0)
      expect(copy.userData.skin).toBeLessThanOrEqual(copy.index!.count)
      return copy
    })
    expect(parts[0].userData.skin).toBeLessThan(parts[0].index!.count)
    const head = parts[1].getAttribute('surface')
    expect(head.array.some((v, i) => i % 2 === 0 && v === 255)).toBe(true)
    expect(head.array.some((v, i) => i % 2 === 1 && v > 0)).toBe(true)

    const model = anatomy('bear', parts)
    const rig = model.rig()
    const b = new Behavior('bear', 0.5)
    b.speed = 1.2
    b.action = 'walk'
    const feet: T.Mesh[] = []
    rig.root.traverse((o) => {
      if (o instanceof T.Mesh && (o.geometry === parts[4] || o.geometry === parts[7])) feet.push(o)
    })
    expect(feet).toHaveLength(4)
    const point = new T.Vector3()
    for (let i = 0; i < 32; i++) {
      b.stride = (i * Math.PI) / 16
      rig.pose(b, i / 30, 1, true)
      rig.root.updateMatrixWorld()
      const heights = feet.map((foot) => foot.getWorldPosition(point).y)
      expect(Math.min(...heights)).toBeCloseTo(0.088, 2)
      expect(Math.max(...heights)).toBeLessThan(0.25)
    }
    // A single shared trunk may be rendered near, in a shadow pass, then
    // on another animal at middle distance in the same frame.
    const other = model.rig()
    other.pose(b, 0, 1, false)
    const trunk = rig.root.getObjectByProperty('geometry', parts[0]) as T.Mesh
    const distant = other.root.getObjectByProperty('geometry', parts[0]) as T.Mesh
    // The renderer hooks only change the range. No GL context is needed here.
    const drawNear = trunk.onBeforeRender as () => void
    const drawFar = distant.onBeforeRender as () => void
    const drawShadow = trunk.onBeforeShadow as () => void
    drawNear()
    expect(parts[0].drawRange.count).toBe(Infinity)
    drawShadow()
    expect(parts[0].drawRange.count).toBe(parts[0].userData.skin)
    drawNear()
    drawFar()
    expect(parts[0].drawRange.count).toBe(parts[0].userData.skin)
    model.dispose()
  })
  it.each(['raven', 'eagle'] as const)(
    'keeps %s flight and wrist phases independent at both distances',
    (species) => {
      for (const { g, motion } of [plumage(species === 'eagle'), silhouette(species)]) {
        expect(motion.length).toBe(g.attributes.position.count)
        expect(motion.includes(1)).toBe(true)
        expect(motion.includes(0)).toBe(true)
        g.setAttribute('motion', new T.BufferAttribute(motion, 1))
        const group = batch(new T.Group(), species, 2, g)
        group.add(new T.Vector3(), 0, 1, 0.5, false, -0.2)
        group.add(new T.Vector3(0, 1, 0), 0, 1, -0.5, false, 0.2)
        group.finish()
        expect(g.attributes.phase.getX(0)).toBe(0.5)
        expect(g.attributes.phase.getY(1)).toBeCloseTo(0.2)
        group.dispose()
      }
    },
  )
})

it('tracks previous wing poses by animal across instance compaction, resetting after culling', () => {
  const geometry = new T.BufferGeometry()
  const history = previousPoses(geometry, 2)
  const a = {}, b = {}
  history.record(0, a, new T.Matrix4().makeTranslation(1,0,0), .3, .1)
  history.record(1, b, new T.Matrix4().makeTranslation(8,0,0), .8, -.1)
  history.finish(2)
  history.record(0, b, new T.Matrix4().makeTranslation(9,0,0), .9, .2)
  expect(geometry.attributes.priorPose.array[12]).toBe(8)
  expect(geometry.attributes.priorPhase.getX(0)).toBeCloseTo(.8)
  history.finish(1)
  history.record(0, a, new T.Matrix4().makeTranslation(2,0,0), .4, .2)
  expect(geometry.attributes.priorPose.array[12]).toBe(2)
  expect(geometry.attributes.priorPhase.getX(0)).toBeCloseTo(.4)
})
