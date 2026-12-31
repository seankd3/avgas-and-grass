import * as T from 'three'
import { expect, it } from 'vitest'
import { tires } from '../flight'
import { altitude } from '../land'
import { anchors } from './anchors'
import { body, physics } from './body'

it('lets the pilot out of an airplane that has moved onto him', async () => {
  const plane = new T.Group()
  plane.position.set(0, altitude(0, 14) + tires.Tundra.clearance, 14)
  plane.updateMatrixWorld(true)
  const phys = await physics([], plane)
  try {
    const from = plane.localToWorld(new T.Vector3(0.8, 0, 1.4)).setY(0)
    for (const heading of [0, 90, 180, 270]) {
      plane.position.x = 0
      phys.syncPlane(true)
      phys.step(1 / 60)
      phys.place(from.clone())
      plane.position.x = 0.35
      phys.syncPlane(true)
      phys.step(1 / 60)
      expect(phys.touching()).toContain('plane')
      const a = (heading * Math.PI) / 180, at = phys.feet.clone()
      for (let i = 0; i < 60; i++) {
        phys.move(new T.Vector3(Math.sin(a) * 0.01, -0.005, -Math.cos(a) * 0.01))
        phys.step(1 / 60)
      }
      expect(phys.feet.distanceTo(at), `heading ${heading}`).toBeGreaterThan(0.15)
    }
  } finally {
    phys.dispose()
  }
})

it.each([
  ['on its wheels', 0, 0.2, body.standing, [anchors.outside, ...anchors.wayOut]],
  ['with its legs folded', -0.68, 0.053, body.crouching, [anchors.outside]],
] as const)('can always walk away from an airplane %s', async (_, lift, pitch, tall, spots) => {
  const plane = new T.Group()
  plane.position.set(0, altitude(0, 14) + tires.Tundra.clearance + lift, 14)
  plane.rotation.x = pitch
  plane.updateMatrixWorld(true)
  const phys = await physics([], plane)
  // As the walk drives it (onfoot.ts): speed builds up, and is lost against whatever is in the way.
  const vel = new T.Vector3(), wish = new T.Vector3()
  const walk = (heading: number, seconds: number) => {
    const from = phys.feet.clone(), a = (heading * Math.PI) / 180
    wish.set(Math.sin(a), 0, -Math.cos(a)).multiplyScalar(4.1)
    for (let i = 0; i < seconds * 60; i++) {
      const more = wish.clone().sub(vel)
      vel.add(more.clampLength(0, 34 / 60))
      const { moved } = phys.move(new T.Vector3(vel.x / 60, -0.3 / 60, vel.z / 60))
      if (Math.hypot(moved.x, moved.z) * 60 < vel.length() * 0.9) vel.set(moved.x * 60, 0, moved.z * 60)
      phys.step(1 / 60)
    }
    return phys.feet.distanceTo(from)
  }
  try {
    const stuck: string[] = []
    phys.resize(tall)
    for (const outside of spots) for (let into = 0; into < 360; into += 15) {
      phys.place(plane.localToWorld(new T.Vector3(...outside)).setY(0))
      phys.step(1 / 60)
      walk(into, 1.5)
      const at = phys.feet.clone()
      // There is a way on from here in at least one direction.
      let best = 0
      for (let on = 0; on < 360 && best < 0.5; on += 45) {
        best = Math.max(best, walk(on, 0.5))
      }
      if (best < 0.5) stuck.push(`${outside} heading ${into}: ${at.toArray().map((v) => v.toFixed(2))} moved ${best.toFixed(2)}, in ${phys.touching()}`)
    }
    expect(stuck).toEqual([])
  } finally {
    phys.dispose()
  }
})
