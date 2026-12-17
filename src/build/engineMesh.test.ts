import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { expect, it } from 'vitest'
import * as E from '../engineering'
import { casting, paints } from './driveMesh'

const parts = [
  E.crankcase({ cylinders: 2 }),
  E.crankshaft({ throws: 2 }),
  E.engineFlywheel({}),
  E.connectingRod({}),
  E.piston({}),
  E.cylinderBarrel({}),
  E.cylinderHead({}),
  E.sparkPlug({}),
  E.carburettor({}),
  E.camshaft({}),
  E.magneto({}),
]

it('gives every engine part a finished casting the field can bake into one mesh', () => {
  for (const p of parts) {
    const pieces = casting(p)!
    expect(pieces.length, p.type).toBeGreaterThan(3)
    for (const { shade } of pieces) expect(paints[shade], `${p.type} ${shade}`).toBeDefined()
    const flat = pieces.map(({ g }) => (g.index ? g.toNonIndexed() : g))
    const merged = mergeGeometries(flat)
    expect(merged, p.type).not.toBeNull()
    merged!.computeBoundingBox()
    const box = merged!.boundingBox!
    const size = box.getSize(new T.Vector3())
    // The detail stays near the part's own collision envelope.
    const shape = p.shape.kind === 'box' ? p.shape.size : [p.shape.length, 2 * p.shape.radius, 2 * p.shape.radius]
    for (let k = 0; k < 3; k++) expect(size.getComponent(k), `${p.type} axis ${k}`).toBeLessThan(shape[k] * 1.6 + 0.07)
    for (const v of [box.min, box.max]) expect(Number.isFinite(v.x + v.y + v.z), p.type).toBe(true)
  }
})
