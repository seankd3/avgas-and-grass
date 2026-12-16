import { describe, expect, test } from 'vitest'
import {
  addNode, angleBetween, angleSnap, ballBearing, compileAssembly, connect, distance, dot, emptyAssembly, length,
  partNode, pose, quatFromAxisAngle, type Quat, reject, rotate, setPose, shaft, sheetPlate, snapNode, spurGear, sub,
  transformPoint, twistAngle,
} from './index'

const tilted: Quat = quatFromAxisAngle([0.3, 1, -0.4], 0.6)
const DEG = Math.PI / 180

describe('free 3D snapping', () => {
  test('concentric: a shaft drops into a bearing bore, keeping its roll and slide', () => {
    let asm = emptyAssembly('shaft in bearing')
    asm = addNode(asm, partNode('bearing', ballBearing({ boreMm: 20, odMm: 47, widthMm: 14 }), pose([0.2, 0.5, -0.1], quatFromAxisAngle([0, 0, 1], 0.4))))
    asm = addNode(asm, partNode('shaft', shaft({ diameterMm: 20, lengthM: 0.3, material: 'steel-4130' }), pose([0.3, 0.7, 0.05], tilted)))
    const r = snapNode(asm, { node: 'shaft', port: 'mid' }, { node: 'bearing', port: 'bore' }, 'concentric')
    expect(r.ok).toBe(true)
    asm = setPose(asm, 'shaft', r.pose)
    const bearingAxis = rotate(quatFromAxisAngle([0, 0, 1], 0.4), [1, 0, 0])
    const shaftAxis = rotate(r.pose.quaternion, [1, 0, 0])
    expect(Math.abs(dot(bearingAxis, shaftAxis))).toBeCloseTo(1, 12)
    const shaftMid = transformPoint(r.pose, [0, 0, 0])
    expect(length(reject(sub(shaftMid, [0.2, 0.5, -0.1]), bearingAxis))).toBeLessThan(1e-12)
    asm = connect(asm, { a: { node: 'shaft', port: 'mid' }, b: { node: 'bearing', port: 'bore' }, behavior: 'hinge' })
    expect(compileAssembly(asm).issues).toEqual([])
  })

  test('concentric rejects a shaft larger than the bore and flags a loose one', () => {
    let asm = emptyAssembly('mismatch')
    asm = addNode(asm, partNode('bearing', ballBearing({ boreMm: 20, odMm: 47, widthMm: 14 })))
    asm = addNode(asm, partNode('fat', shaft({ diameterMm: 25.4, lengthM: 0.3, material: 'steel-4130' }), pose([0, 0.1, 0])))
    asm = addNode(asm, partNode('thin', shaft({ diameterMm: 15, lengthM: 0.3, material: 'steel-4130' }), pose([0, 0.2, 0])))
    const fat = snapNode(asm, { node: 'fat', port: 'mid' }, { node: 'bearing', port: 'bore' }, 'concentric')
    expect(fat.ok).toBe(false)
    expect(fat.issues[0].message).toMatch(/interference: a 25.4 mm shaft will not enter a 20 mm bore/)
    const thin = snapNode(asm, { node: 'thin', port: 'mid' }, { node: 'bearing', port: 'bore' }, 'concentric')
    expect(thin.ok).toBe(true)
    expect(thin.issues[0].message).toMatch(/loose fit/)
  })

  test('flush: a plate lands face to face and keeps its slide and spin on the face', () => {
    const plate = sheetPlate({ widthM: 0.4, heightM: 0.3, thicknessMm: 6, material: 'al-6061-t6' })
    let asm = emptyAssembly('plates')
    const baseQ = quatFromAxisAngle([1, 0, 0], 0.2)
    asm = addNode(asm, partNode('base', plate, pose([0, 0, 0], baseQ)))
    const spin = quatFromAxisAngle(rotate(baseQ, [0, 1, 0]), 0.5)
    const startQ: Quat = [spin[0], spin[1], spin[2], spin[3]]
    asm = addNode(asm, partNode('top', plate, pose([0.07, 0.2, 0.03], startQ)))
    const r = snapNode(asm, { node: 'top', port: 'bottom' }, { node: 'base', port: 'top' }, 'flush')
    expect(r.ok).toBe(true)
    const nBase = rotate(baseQ, [0, 1, 0])
    const nTop = rotate(r.pose.quaternion, [0, -1, 0])
    expect(dot(nBase, nTop)).toBeCloseTo(-1, 12)
    // The two faces are coplanar: the top plate's bottom face sits on the base's top face.
    const baseFace = transformPoint(pose([0, 0, 0], baseQ), [0, 0.003, 0])
    const topFace = transformPoint(r.pose, [0, -0.003, 0])
    expect(dot(sub(topFace, baseFace), nBase)).toBeCloseTo(0, 12)
    // Its in-plane position and its spin about the face normal are kept.
    const before = transformPoint(pose([0.07, 0.2, 0.03], startQ), [0, -0.003, 0])
    expect(length(reject(sub(topFace, before), nBase))).toBeLessThan(1e-12)
    expect(twistAngle(r.pose.quaternion, nBase)).toBeCloseTo(twistAngle(startQ, nBase), 12)
  })

  test('gear mesh: centres exactly r₁ + r₂ apart with parallel axes; mismatched modules refused', () => {
    let asm = emptyAssembly('gears')
    asm = addNode(asm, partNode('pinion', spurGear({ teeth: 12, moduleMm: 2, faceWidthMm: 20, boreMm: 12.7, material: 'steel-4130' })))
    asm = addNode(asm, partNode('gear', spurGear({ teeth: 60, moduleMm: 2, faceWidthMm: 18, boreMm: 15.875, material: 'steel-4130' }), pose([0.02, 0.05, 0.08], quatFromAxisAngle([0, 1, 0], 0.1))))
    const r = snapNode(asm, { node: 'gear', port: 'teeth' }, { node: 'pinion', port: 'teeth' }, 'gear-mesh')
    expect(r.ok).toBe(true)
    asm = setPose(asm, 'gear', r.pose)
    const centre = transformPoint(r.pose, [0, 0, 0])
    expect(length(centre)).toBeCloseTo(0.012 + 0.06, 12)
    expect(centre[0]).toBeCloseTo(0, 12) // in the pinion's plane
    expect(angleBetween(rotate(r.pose.quaternion, [1, 0, 0]), [1, 0, 0])).toBeLessThan(1e-9)
    asm = connect(asm, { a: { node: 'pinion', port: 'teeth' }, b: { node: 'gear', port: 'teeth' }, behavior: 'gear' })
    expect(compileAssembly(asm).issues).toEqual([])

    asm = addNode(asm, partNode('odd', spurGear({ teeth: 40, moduleMm: 1.5, faceWidthMm: 10, boreMm: 10, material: 'steel-4130' }), pose([0, 0, -0.1])))
    const bad = snapNode(asm, { node: 'odd', port: 'teeth' }, { node: 'pinion', port: 'teeth' }, 'gear-mesh')
    expect(bad.ok).toBe(false)
    expect(bad.issues[0].message).toMatch(/module 1.5 against 2/)
  })

  test('coaxial bolt holes: holes on one axis, faces flush', () => {
    const plate = sheetPlate({ widthM: 0.2, heightM: 0.2, thicknessMm: 8, material: 'al-6061-t6', holeMm: 9.525 })
    let asm = emptyAssembly('lap joint')
    asm = addNode(asm, partNode('lower', plate))
    asm = addNode(asm, partNode('upper', plate, pose([0.11, 0.05, 0.02], quatFromAxisAngle([0, 1, 0], 0.3))))
    const r = snapNode(asm, { node: 'upper', port: 'hole-1' }, { node: 'lower', port: 'hole-3' }, 'coaxial-bolts')
    expect(r.ok).toBe(true)
    const hole3 = transformPoint(pose(), [0.2 / 2 - 0.0238125, 0, 0.2 / 2 - 0.0238125])
    const upperHole = transformPoint(r.pose, [-(0.2 / 2 - 0.0238125), 0, -(0.2 / 2 - 0.0238125)])
    expect(distance(upperHole, [hole3[0], 0.008, hole3[2]])).toBeLessThan(1e-12)
  })

  test('angle snap rounds a rotation to the nearest increment', () => {
    const p = angleSnap(pose([1, 0, 0], quatFromAxisAngle([0, 1, 0], 37 * DEG)), [0, 1, 0], 15 * DEG, [0, 0, 0])
    expect(twistAngle(p.quaternion, [0, 1, 0]) / DEG).toBeCloseTo(30, 9)
    expect(p.position[0]).toBeCloseTo(Math.cos(-7 * DEG), 9)
  })

  test('a shaft two degrees out of line binds, and compile says where', () => {
    let asm = emptyAssembly('bent')
    asm = addNode(asm, partNode('bearing', ballBearing({ boreMm: 20, odMm: 47, widthMm: 14 })))
    const tilt = quatFromAxisAngle([0, 0, 1], 2 * DEG)
    asm = addNode(asm, partNode('shaft', shaft({ diameterMm: 20, lengthM: 0.3, material: 'steel-4130' }), pose([0, 0, 0], tilt)))
    asm = connect(asm, { a: { node: 'shaft', port: 'mid' }, b: { node: 'bearing', port: 'bore' }, behavior: 'hinge' })
    const issues = compileAssembly(asm).issues
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ severity: 'error', connection: expect.stringContaining('shaft.mid') })
    expect(issues[0].message).toMatch(/binding: shaft 2° out of line/)
  })
})

