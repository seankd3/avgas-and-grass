import * as T from 'three'
import { expect, it } from 'vitest'
import { tires } from '../flight'
import { altitude } from '../land'
import { anchors } from './anchors'
import { body, physics } from './body'

it.each([
  ['on its wheels', 0, 0.2, body.standing, [anchors.outside, ...anchors.wayOut]],
  ['with its legs folded', -0.68, 0.053, body.crouching, [anchors.outside]],
] as const)('can always walk away from an airplane %s', async (_, lift, pitch, tall, spots) => {
  const plane = new T.Group()
  plane.position.set(0, altitude(0, 14) + tires.Tundra.clearance + lift, 14)
  plane.rotation.x = pitch
  plane.updateMatrixWorld(true)
  const phys = await physics([], plane)
  const walk = (heading: number, seconds: number) => {
    const from = phys.feet.clone(), a = (heading * Math.PI) / 180
    for (let i = 0; i < seconds * 60; i++) {
      phys.move(new T.Vector3((Math.sin(a) * 4.1) / 60, -0.3 / 60, (-Math.cos(a) * 4.1) / 60))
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
      // There is a way on from here in at least one direction, and a good one.
      let best = 0
      for (let on = 0; on < 360; on += 45) {
        phys.place(at.clone())
        phys.step(1 / 60)
        best = Math.max(best, walk(on, 0.5))
      }
      if (best < 1) stuck.push(`${outside} heading ${into}: ${at.toArray().map((v) => v.toFixed(2))} moved ${best.toFixed(2)}, in ${phys.touching()}`)
    }
    expect(stuck).toEqual([])
  } finally {
    phys.dispose()
  }
})
