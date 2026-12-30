import * as T from 'three'
import { describe, expect, it } from 'vitest'
import { casting } from '../build/driveMesh'
import { partGeometry } from '../build/partMesh'
import * as E from '../engineering'
import { auditMesh } from './meshAudit'

const closed = { open: 0, flipped: 0, duplicate: 0 }

describe('the audit finds', () => {
  const box = () => new T.BoxGeometry(1, 2, 3).toNonIndexed()
  it('nothing wrong with a box, and its volume', () => {
    const a = auditMesh(box())
    expect(a).toMatchObject({ triangles: 12, ...closed })
    expect(a.volume).toBeCloseTo(6, 6)
  })
  it('a hole, a face turned over, a face laid twice and a mesh inside out', () => {
    const at = (g: T.BufferGeometry) => g.getAttribute('position').array as Float32Array
    const g = box()
    const holed = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(at(g).slice(9), 3))
    expect(auditMesh(holed).open).toBe(3)
    const turned = box(), p = at(turned)
    ;[p[3], p[4], p[5], p[6], p[7], p[8]] = [p[6], p[7], p[8], p[3], p[4], p[5]]
    expect(auditMesh(turned)).toMatchObject({ open: 0, flipped: 3 })
    const twice = new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(Float32Array.from([...at(g), ...at(g).slice(0, 9)]), 3))
    expect(auditMesh(twice).duplicate).toBe(1)
    expect(auditMesh(box().scale(-1, 1, 1)).volume).toBeLessThan(0)
  })
})

it('every machine casting is a closed shell facing out', () => {
  const parts = [
    E.crankcase({ cylinders: 2 }), E.crankshaft({ throws: 2 }), E.engineFlywheel({}), E.connectingRod({}), E.piston({}), E.cylinderBarrel({}),
    E.cylinderHead({}), E.sparkPlug({}), E.carburettor({}), E.camshaft({}), E.magneto({}),
    E.shopRam({}), E.petrolEngine({}), E.inverterAlternator({}), E.inductionMotor({}), E.weldingDynamo({}), E.toolSpindle({}),
  ]
  const faults: string[] = []
  for (const p of parts)
    casting(p)!.forEach(({ g, shade }, i) => {
      const { open, flipped, duplicate, volume } = auditMesh(g)
      if (open || flipped || duplicate || !(volume > 0)) faults.push(`${p.type} ${i} ${shade}: ${JSON.stringify({ open, flipped, duplicate, volume })}`)
    })
  expect(faults).toEqual([])
})

it('a member stays a closed shell bent, broken and braced', () => {
  const c = E.compileAssembly(E.woodStoveShelterBlueprint())
  for (const path of ['beam-south', 'post-sw', 'wall-north', 'roof'])
    for (const status of ['yielded', 'failed', 'braced'] as const) {
      const g = partGeometry(c.byPath.get(path)!, undefined, { structural: new Map([[path, status]]), scorched: new Set(), fired: new Set() })
      const { open, flipped, volume } = auditMesh(g)
      expect({ path, status, open, flipped }).toEqual({ path, status, open: 0, flipped: 0 })
      expect(volume).toBeGreaterThan(0)
    }
})
