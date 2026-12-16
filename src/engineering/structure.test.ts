import { describe, expect, test } from 'vitest'
import {
  blueprint, cabinPowerHeatingBlueprint, cargoRackBlueprint, compileAssembly, evaluateLoads, hardpoint, hexBolt, hingeLeaf, lumber, material, type PartSpec, roundTube,
  quatFromAxisAngle, quatMul, sheetPlate, squareTube, windsockMastBlueprint, woodStoveShelterBlueprint,
} from './index'

/** A beam bolted at both ends to ground hardpoints, 1.9 m between bolts, loaded at mid-span. */
function beamOnHardpoints(beam: PartSpec) {
  const anchor = hardpoint({ widthMm: 80, thicknessMm: 10, holeMm: 9.525, material: 'steel-4130' })
  const bolt = hexBolt({ diameterMm: 9.525, lengthMm: 76, torqueNm: 40 })
  return blueprint('beam test')
    .part('beam', beam, [0, 0.5, 0])
    .part('left', anchor, [-1, 0.4, -0.1])
    .part('right', anchor, [1, 0.4, -0.1])
    .snap('left.hole', 'beam.hole-1', 'coaxial-bolts')
    .snap('right.hole', 'beam.hole-2', 'coaxial-bolts')
    .bolt('left.hole', 'beam.hole-1', bolt)
    .bolt('right.hole', 'beam.hole-2', bolt)
    .assembly
}

describe('static load cases, failure by cause', () => {
  test('a thin spruce beam snaps in bending; a 4130 chromoly tube of the same span holds', () => {
    const load = { pointLoads: [{ part: 'beam', forceN: [0, -2000, 0] as [number, number, number] }] }
    const spruce = compileAssembly(beamOnHardpoints(lumber({ widthMm: 19, depthMm: 38, lengthM: 2, material: 'sitka-spruce', holeMm: 9.525 })))
    expect(spruce.issues).toEqual([])
    const weak = evaluateLoads(spruce, load)
    expect(weak.ok).toBe(false)
    const member = weak.members.find((m) => m.part === 'beam')!
    // Mid-span moment PL/4 = 2000 × 1.9 / 4 = 950 N·m on S = b·d²/6 = 4.573e-6 m³ → 208 MPa.
    expect(member.maxStressMPa).toBeGreaterThan(200)
    expect(member.maxStressMPa).toBeLessThan(215)
    expect(Math.abs(member.atM)).toBeLessThan(0.05)
    expect(member.status).toBe('failed')
    expect(member.cause).toMatch(/Sitka spruce snapped in bending: .* against its .* modulus of rupture/)
    expect(weak.failures.map((f) => f.where)).toContain('beam')
    // The bolts were never the problem.
    expect(weak.joints.every((j) => j.status === 'ok')).toBe(true)

    // 2" × 0.065" 4130: S = π(D⁴ − d⁴)/(32 D) = 3.03e-6 m³ → 313 MPa against a 435 MPa yield.
    const tube = compileAssembly(beamOnHardpoints(roundTube({ odMm: 50.8, wallMm: 1.65, lengthM: 2, material: 'steel-4130', holeMm: 9.525 })))
    expect(tube.issues).toEqual([])
    const strong = evaluateLoads(tube, load)
    expect(strong.ok).toBe(true)
    expect(strong.failures).toEqual([])
    const t = strong.members.find((m) => m.part === 'beam')!
    expect(t.status).toBe('ok')
    expect(t.safetyFactor).toBeGreaterThan(1.2)
  })

  test('an undersized bolt shears in a lap joint; a larger, properly torqued bolt holds', () => {
    const lap = (bolt: PartSpec, holeMm: number) => {
      const asm = blueprint('lap joint')
        .part('anchor', hardpoint({ widthMm: 100, thicknessMm: 10, holeMm, material: 'steel-4130' }))
        .part('bracket', sheetPlate({ widthM: 0.2, heightM: 0.1, thicknessMm: 10, material: 'al-6061-t6', holeMm }), [0.1, 0.05, 0.05])
        .snap('bracket.hole-1', 'anchor.hole', 'coaxial-bolts')
        .bolt('bracket.hole-1', 'anchor.hole', bolt)
        .assembly
      const c = compileAssembly(asm)
      expect(c.issues).toEqual([])
      // 10 kN pulling the bracket sideways, applied right at the bolt (pure shear).
      const at = c.byPath.get('bracket')!.spec.ports.find((p) => p.id === 'hole-1')!.position
      return evaluateLoads(c, { gravity: 0, pointLoads: [{ part: 'bracket', forceN: [10000, 0, 0], at }] })
    }
    const small = lap(hexBolt({ diameterMm: 5, lengthMm: 30, torqueNm: 2 }), 5)
    expect(small.ok).toBe(false)
    const joint = small.joints[0]
    expect(joint.status).toBe('failed')
    // Friction from a 2 kN preload can't carry it; the shank then sees 10 kN on 19.6 mm².
    expect(joint.bolt!.slipCapacityN).toBeLessThan(1000)
    expect(joint.cause).toMatch(/^bolt sheared: 10.00 kN per bolt against 9.74 kN/)

    const big = lap(hexBolt({ diameterMm: 12, lengthMm: 40, torqueNm: 85 }), 12)
    expect(big.ok).toBe(true)
    expect(big.joints[0].status).toBe('ok') // 35 kN preload: friction alone carries it
    expect(big.joints[0].safetyFactor).toBeGreaterThan(1)
  })

  test('the cargo rack carries a 100 kg load, and spreads it over all four mounts', () => {
    const rack = compileAssembly(cargoRackBlueprint())
    const r = evaluateLoads(rack, { pointLoads: [{ part: 'bar-front', forceN: [0, -500, 0] }, { part: 'bar-rear', forceN: [0, -500, 0] }] })
    expect(r.ok).toBe(true)
    const mounts = r.joints.filter((j) => j.connection.startsWith('mount-'))
    expect(mounts).toHaveLength(4)
    const total = mounts.reduce((s, j) => s + j.forceN[1], 0)
    // The mounts push up with the cargo plus the rack's own weight (equilibrium).
    expect(total).toBeCloseTo(1000 + rack.parts.filter((p) => !p.spec.anchor).reduce((s, p) => s + p.massKg, 0) * 9.80665, 0)
    for (const j of mounts) expect(Math.abs(j.forceN[1])).toBeGreaterThan(100)
  })

  test('snow on the shelter roof and a gale on the windsock load the structure, by cause', () => {
    const shelter = compileAssembly(woodStoveShelterBlueprint())
    const calm = evaluateLoads(shelter)
    const snowed = evaluateLoads(shelter, { snowLoadPa: 2000 })
    expect(calm.ok).toBe(true)
    expect(snowed.minSafetyFactor).toBeLessThan(calm.minSafetyFactor)

    const mast = compileAssembly(windsockMastBlueprint())
    const gale = evaluateLoads(mast, { windSpeedMs: 30 })
    const base = gale.joints.find((j) => j.connection.startsWith('mast.end-a'))!
    // Sock drag ½ρv²·CdA on a 6.2 m lever bends the base.
    expect(Math.hypot(...base.momentNm)).toBeGreaterThan(1000)
    expect(gale.ok).toBe(true)
  })

  test('the starter roofs carry an ordinary wet snowfall and give way under an alpine snowpack', () => {
    const roofs = [[woodStoveShelterBlueprint(), 'roof-sw'], [cabinPowerHeatingBlueprint(), 'cabin/roof']] as const
    for (const [asm, roof] of roofs) {
      const c = compileAssembly(asm)
      const at = (pa: number) => evaluateLoads(c, { snowLoadPa: pa, tempC: -0.5 })
      const sf = (pa: number) => at(pa).members.find((m) => m.part === roof)!.safetyFactor
      // 1.7 kPa of wet lowland snow stands with margin; the roof sheet is still the weakest part.
      const wet = at(1700)
      expect(wet.ok).toBe(true)
      expect(wet.minSafetyFactor).toBeGreaterThan(1.3)
      expect(sf(1700)).toBeCloseTo(wet.minSafetyFactor, 6)
      // Its sheet yields somewhere between 2.2 and 2.7 kPa and breaks at 4.7 kPa.
      expect(sf(2200)).toBeGreaterThan(1)
      expect(sf(2700)).toBeLessThan(1)
      expect(at(4700).failures).toContainEqual(expect.objectContaining({ where: roof, status: 'failed' }))
    }
  })

  test('a joint fails the same whichever part the connection names first', () => {
    // 20 kN pulling a plate straight up off a hardpoint through one 5 mm bolt.
    const bolt = hexBolt({ diameterMm: 5, lengthMm: 30, torqueNm: 2 })
    const pullOff = (plateFirst: boolean) => {
      const b = blueprint('pull-off')
        .part('anchor', hardpoint({ widthMm: 100, thicknessMm: 10, holeMm: 5, material: 'steel-4130' }))
        .part('plate', sheetPlate({ widthM: 0.2, heightM: 0.1, thicknessMm: 10, material: 'al-6061-t6', holeMm: 5 }), [0.1, 0.05, 0.05])
        .snap('plate.hole-1', 'anchor.hole', 'coaxial-bolts')
      if (plateFirst) b.bolt('plate.hole-1', 'anchor.hole', bolt)
      else b.bolt('anchor.hole', 'plate.hole-1', bolt)
      const c = compileAssembly(b.assembly)
      expect(c.issues).toEqual([])
      const at = c.byPath.get('plate')!.spec.ports.find((p) => p.id === 'hole-1')!.position
      return evaluateLoads(c, { gravity: 0, pointLoads: [{ part: 'plate', forceN: [0, 20000, 0], at }] })
    }
    const anchorFirst = pullOff(false), plateFirst = pullOff(true)
    const [x, y] = [anchorFirst.joints[0], plateFirst.joints[0]]
    expect(x.tensionN).toBeCloseTo(20000, 0)
    expect(y.tensionN).toBeCloseTo(x.tensionN, 6)
    expect(y.shearN).toBeCloseTo(x.shearN, 6)
    expect(y.safetyFactor).toBeCloseTo(x.safetyFactor, 9)
    expect(y.bolt!.tensionN).toBeCloseTo(x.bolt!.tensionN, 6)
    expect([x.status, y.status]).toEqual(['failed', 'failed'])
    expect(anchorFirst.ok).toBe(false)
    expect(plateFirst.ok).toBe(false)
    // The message gives the bolt's real strength: S_ut × A_t, in kN (11.7 kN for M5 Grade 5).
    const strengthKN = (material('steel-grade5').ultimateMPa * 1e6 * bolt.fastener!.tensileStressAreaM2) / 1000
    expect(strengthKN).toBeGreaterThan(10)
    expect(strengthKN).toBeLessThan(13)
    expect(x.cause).toBe(`bolt snapped in tension: ${(x.bolt!.tensionN / 1000).toFixed(2)} kN against ${strengthKN.toFixed(2)} kN`)
    expect(y.cause).toBe(x.cause)
  })

  test('a through-bolt must span the whole tube, not just its walls', () => {
    const tube = squareTube({ sideMm: 25.4, wallMm: 1.65, lengthM: 0.5, material: 'al-6061-t6', holeMm: 6.35 })
    const crossed = (lengthMm: number) =>
      compileAssembly(
        blueprint('crossed tubes')
          .part('lower', tube)
          .part('upper', tube, [0, 0.05, 0], quatFromAxisAngle([0, 1, 0], Math.PI / 2))
          .snap('upper.hole-1', 'lower.hole-1', 'coaxial-bolts')
          .bolt('upper.hole-1', 'lower.hole-1', hexBolt({ diameterMm: 6.35, lengthMm, torqueNm: 12 })).assembly,
      ).issues
    // Two 1" tubes are 50.8 mm of grip; with washers and nut a 1/4" bolt needs 58.5 mm.
    const short = crossed(38)
    expect(short).toHaveLength(1)
    expect(short[0].message).toMatch(/^bolt too short: 38 mm for a 50.8 mm grip plus nut and washers \(58.48 mm\)/)
    expect(crossed(70)).toEqual([])
    expect(compileAssembly(cargoRackBlueprint()).issues).toEqual([])
  })

  test('opposing hinge leaves bolted through concentric knuckles fail identically in either connection order', () => {
    const leaf = hingeLeaf({ pinDiameterMm: 5, leafLengthMm: 20, leafWidthMm: 40, thicknessMm: 3, material: 'steel-4130' })
    const pin = hexBolt({ diameterMm: 5, lengthMm: 60, torqueNm: 5 })
    const anchor = hardpoint({ widthMm: 60, thicknessMm: 8, holeMm: 5, material: 'steel-4130' })
    const build = (reverse: boolean) => {
      const b = blueprint('knuckle bolt')
        .part('wall', anchor)
        .part('a', leaf, [0, 0.2, 0])
        .part('b', leaf, [0, 0.2, 0.2], quatFromAxisAngle([1, 0, 0], Math.PI))
        .snap('a.leaf', 'wall.face', 'flush')
        .join('a.leaf', 'wall.face', 'fixed')
        .snap('b.knuckle', 'a.knuckle', 'coaxial-bolts')
      if (reverse) b.bolt('b.knuckle', 'a.knuckle', pin)
      else b.bolt('a.knuckle', 'b.knuckle', pin)
      return b.assembly
    }
    const c1 = compileAssembly(build(false))
    const c2 = compileAssembly(build(true))
    expect(c1.issues).toEqual([])
    expect(c2.issues).toEqual([])
    const load = { pointLoads: [{ part: 'b', forceN: [20000, 0, 0] as [number, number, number] }] }
    const r1 = evaluateLoads(c1, load)
    const r2 = evaluateLoads(c2, load)
    expect(r1.ok).toBe(false)
    expect(r2.ok).toBe(false)
    const j1 = r1.joints.find((j) => j.behavior === 'fastened')!
    const j2 = r2.joints.find((j) => j.behavior === 'fastened')!
    expect(j1.status).toBe('failed')
    expect(j2.status).toBe('failed')
    expect(j1.tensionN).toBeCloseTo(j2.tensionN, 3)

    // Slightly tilted opposing hinge leaf (only one bore perpendicular to COM separation):
    // averaging the two bore axes before orienting keeps the load axis aligned in both orders.
    const tiltedQ = quatMul(quatFromAxisAngle([1, 0, 0], (120 * Math.PI) / 180), quatFromAxisAngle([0, 0, 1], (0.1 * Math.PI) / 180))
    const buildTilted = (reverse: boolean) => {
      const b = blueprint('tilted knuckle bolt')
        .part('wall', anchor)
        .part('a', leaf, [0, 0.2, 0])
        .snap('a.leaf', 'wall.face', 'flush')
        .join('a.leaf', 'wall.face', 'fixed')
      const aPose = b.assembly.nodes.find((n) => n.id === 'a')!.pose
      b.part('b', leaf, aPose.position, quatMul(aPose.quaternion, tiltedQ))
      if (reverse) b.bolt('b.knuckle', 'a.knuckle', pin)
      else b.bolt('a.knuckle', 'b.knuckle', pin)
      return b.assembly
    }
    const tc1 = compileAssembly(buildTilted(false))
    const tc2 = compileAssembly(buildTilted(true))
    expect(tc1.issues).toEqual([])
    expect(tc2.issues).toEqual([])
    const tLoad = { gravity: 0, pointLoads: [{ part: 'b', forceN: [20000, 0, 0] as [number, number, number] }] }
    const tr1 = evaluateLoads(tc1, tLoad)
    const tr2 = evaluateLoads(tc2, tLoad)
    const tj1 = tr1.joints.find((j) => j.behavior === 'fastened')!
    const tj2 = tr2.joints.find((j) => j.behavior === 'fastened')!
    expect(tj1.shearN).toBeCloseTo(tj2.shearN, 3)
    expect(tj1.shearN).toBeLessThan(100)
    expect(tj1.tensionN).toBeCloseTo(tj2.tensionN, 3)
    expect(tj1.status).toBe(tj2.status)
  })
})
