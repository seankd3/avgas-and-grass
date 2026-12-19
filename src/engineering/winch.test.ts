import { describe, expect, test } from 'vitest'
import {
  add, type Assembly, battery, blueprint, cableDrum, cargoSled, cargoWinchBlueprint, compileAssembly, createMachineRuntime, dcMotor,
  deserializeAssembly, findNode, type Probe, pillowBlock, pulley, rotate, serializeAssembly, setPose, shaft, wireRunMassKg,
} from './index'

const run = (sledKg: number, seconds = 3, opts: Parameters<typeof cargoWinchBlueprint>[0] = {}) => {
  const rt = createMachineRuntime(cargoWinchBlueprint({ sledKg, ...opts }), { maxSubstepS: 0.002, env: { ambientTempC: 15 } })
  rt.setSwitch('switch', true)
  rt.step(seconds)
  const p = (path: string) => rt.probe(path) as Probe
  return { rt, motor: p('motor'), drum: p('drum'), gear2: p('gear-2'), battery: p('battery') }
}

describe('cargo winch drivetrain', () => {
  test('the winch compiles clean: every gear meshes, every shaft runs true', () => {
    expect(compileAssembly(cargoWinchBlueprint()).issues).toEqual([])
  })

  test('the 25:1 spur reduction trades speed for torque', () => {
    const { motor, drum, gear2 } = run(300)
    expect(motor.rpm! / drum.rpm!).toBeCloseTo(25, 9)
    // Drum torque is the motor's ×25, less only bearing and seal drag.
    expect(drum.torqueNm! / motor.torqueNm!).toBeGreaterThan(24.5)
    expect(drum.torqueNm! / motor.torqueNm!).toBeLessThanOrEqual(25)
    // The last mesh carries the drum's torque.
    expect(gear2.torqueNm!).toBeCloseTo(drum.torqueNm!, -1)
    // 300 kg up 15° at μ = 0.3: m·g·(sin 15° + 0.3 cos 15°) = 1.61 kN on the rope.
    expect(drum.cableTensionN!).toBeCloseTo(300 * 9.80665 * (Math.sin(Math.PI / 12) + 0.3 * Math.cos(Math.PI / 12)), -1)
  })

  test('draws a realistic current from the battery and slows under a heavier load', () => {
    const light = run(50), mid = run(300), heavy = run(600)
    // A 12 V winch motor pulling 1.6 kN through 25:1: a bit over 100 A, the battery sagging under it.
    expect(mid.motor.currentA!).toBeGreaterThan(90)
    expect(mid.motor.currentA!).toBeLessThan(160)
    expect(-mid.battery.currentA!).toBeCloseTo(mid.motor.currentA!, 6)
    expect(mid.battery.voltageV!).toBeLessThan(light.battery.voltageV!)
    expect(light.motor.currentA!).toBeLessThan(mid.motor.currentA!)
    expect(heavy.motor.currentA!).toBeGreaterThan(mid.motor.currentA!)
    expect(light.drum.payloadSpeedMs!).toBeGreaterThan(mid.drum.payloadSpeedMs!)
    expect(mid.drum.payloadSpeedMs!).toBeGreaterThan(heavy.drum.payloadSpeedMs!)
    expect(heavy.drum.payloadSpeedMs!).toBeGreaterThan(0)
    for (const r of [light, mid, heavy]) expect(r.rt.failures).toEqual([])
  })

  test('a stalled winch blows an undersized fuse, or cooks its own windings behind a big one', { timeout: 15_000 }, () => {
    // 1.5 t is past what the motor can pull: it stalls at about 300 A.
    const small = run(1500, 30, { fuseA: 150 })
    expect(small.drum.payloadSpeedMs!).toBeLessThanOrEqual(0.001)
    const f = small.rt.failures.find((x) => x.part === 'fuse')
    expect(f?.cause).toMatch(/^fuse blew: \d+\.\d A through a 150 A fuse/)
    expect(f!.t).toBeGreaterThan(0.1)
    expect(f!.t).toBeLessThan(5)

    // A 250 A fuse holds at 1.2× its rating, so the stalled armature heats at about 1 K/s until its
    // class F insulation (155 °C) gives out.
    const big = createMachineRuntime(cargoWinchBlueprint({ sledKg: 1500 }), { maxSubstepS: 0.01, env: { ambientTempC: 15 } })
    big.setSwitch('switch', true)
    big.step(240)
    expect(big.failures.some((x) => x.part === 'fuse')).toBe(false)
    const burned = big.failures.find((x) => x.part === 'motor')
    expect(burned?.cause).toMatch(/^winding insulation burned out at 15\d °C \(rated 155 °C\)/)
    expect(burned!.t).toBeGreaterThan(60)
    expect(Math.abs((big.probe('motor') as Probe).currentA!)).toBeLessThan(1e-3)
  })
})

describe('belt drive', () => {
  // Motor → 60 mm pulley → belt → 180 mm pulley on the drum shaft (3:1), hauling a 60 kg sled.
  const beltWinch = (pretensionN: number) =>
    blueprint('belt winch')
      .part('battery', battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 70 }), [0, 0, -0.5])
      .part('motor', dcMotor({ kvRpmPerV: 420, armatureOhm: 0.03, maxCurrentA: 400, massKg: 6, shaftMm: 12.7 }))
      .part('small', pulley({ radiusM: 0.03, widthMm: 20, boreMm: 12.7 }))
      .snap('small.bore', 'motor.shaft', 'concentric', { axialOffsetM: 0 })
      .join('small.bore', 'motor.shaft', 'fixed')
      .part('shaft', shaft({ diameterMm: 19.05, lengthM: 0.3, material: 'steel-4130' }), [0.25, 0, 0.3])
      .part('large', pulley({ radiusM: 0.09, widthMm: 20, boreMm: 19.05 }))
      .snap('large.bore', 'shaft.end-b', 'concentric', { axialOffsetM: 0 })
      .join('large.bore', 'shaft.end-b', 'fixed')
      .part('block', pillowBlock({ boreMm: 19.05 }))
      .snap('block.bore', 'shaft.mid', 'concentric', { axialOffsetM: 0 })
      .join('block.bore', 'shaft.mid', 'hinge')
      .part('drum', cableDrum({ radiusM: 0.04, widthMm: 80, boreMm: 19.05, cableDiameterMm: 6.35, cableLengthM: 20, material: 'steel-4130' }))
      .snap('drum.bore', 'shaft.end-a', 'concentric', { axialOffsetM: 0 })
      .join('drum.bore', 'shaft.end-a', 'fixed')
      .join('small.groove', 'large.groove', 'belt', { belt: { pretensionN, frictionCoeff: 0.5, wrapRad: Math.PI } })
      .part('sled', cargoSled({ massKg: 60, slopeDeg: 10, frictionCoeff: 0.3 }), [0, 0, 6])
      .join('drum.cable', 'sled.tow-eye', 'cable')
      .wire('battery.pos', 'motor.pos', 2, 1)
      .wire('motor.neg', 'battery.neg', 2, 1).assembly

  test('a tight belt grips and hauls; a slack one slips at its capstan limit', () => {
    const tight = createMachineRuntime(beltWinch(1500), { maxSubstepS: 0.002 })
    tight.step(2)
    expect(tight.state.slipping[0]).toBe(0)
    const tm = tight.probe('motor') as Probe, tl = tight.probe('large') as Probe
    expect(tm.rpm! / tl.rpm!).toBeCloseTo(3, 6)
    expect((tight.probe('drum') as Probe).payloadSpeedMs!).toBeGreaterThan(0.3)

    // 60 kg up 10° needs about 12 N·m at the large pulley; 60 N of tension grips only
    // 2·T₀·(e^{μθ} − 1)/(e^{μθ} + 1)·r = 2·60·0.656·0.09 ≈ 7.1 N·m (Euler-Eytelwein).
    const slack = createMachineRuntime(beltWinch(60), { maxSubstepS: 0.002 })
    slack.step(2)
    expect(slack.state.slipping[0]).toBe(1)
    expect(Math.abs(slack.state.couplingTorque[0])).toBeCloseTo(2 * 60 * ((Math.exp(0.5 * Math.PI) - 1) / (Math.exp(0.5 * Math.PI) + 1)) * 0.09, 6)
    const sm = slack.probe('motor') as Probe, sl = slack.probe('large') as Probe
    expect(sm.rpm! / Math.max(Math.abs(sl.rpm!), 1e-9)).toBeGreaterThan(10)
    expect((slack.probe('drum') as Probe).payloadSpeedMs!).toBeLessThanOrEqual(0)
  })
})

describe('gears transmit only when their teeth engage', () => {
  const drive = (asm: Assembly) => {
    const rt = createMachineRuntime(asm, { maxSubstepS: 0.002, env: { ambientTempC: 15 } })
    rt.setSwitch('switch', true)
    rt.step(2)
    return rt
  }

  test('a gear slid a metre along its axis meshes with nothing and drives nothing', () => {
    const winch = cargoWinchBlueprint()
    const gear = findNode(winch, 'gear-1')!
    const axis = rotate(gear.pose.quaternion, [1, 0, 0])
    const slid = setPose(winch, 'gear-1', { position: add(gear.pose.position, axis), quaternion: gear.pose.quaternion })
    const issues = compileAssembly(slid).issues
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ severity: 'error', connection: expect.stringContaining('gear-1.teeth') })
    expect(issues[0].message).toMatch(/^gears will not mesh: faces 98[01](\.\d+)? mm apart along the axis/)
    const rt = drive(slid)
    expect(rt.model.couplings.map((c) => c.partB)).not.toContain('gear-1')
    expect(rt.model.issues.some((i) => /pinion-1\.teeth.*no mesh, no drive/.test(i))).toBe(true)
    expect(Math.abs((rt.probe('drum') as Probe).rpm!)).toBe(0)
    expect(Math.abs((rt.probe('gear-1') as Probe).rpm!)).toBe(0)
    expect(Math.abs((rt.probe('drum') as Probe).payloadSpeedMs!)).toBe(0)
    expect(Math.abs((rt.probe('motor') as Probe).rpm!)).toBeGreaterThan(1000) // spinning free
  })

  test('a gear of the wrong module logs its mesh error and drives nothing', () => {
    const doc = JSON.parse(serializeAssembly(cargoWinchBlueprint()))
    doc.assembly.nodes.find((n: { id: string }) => n.id === 'gear-1').part.params.moduleMm = 2.1
    const odd = deserializeAssembly(JSON.stringify(doc))
    expect(compileAssembly(odd).issues.map((i) => i.message)).toContain('gears will not mesh: module 2 against 2.1')
    const rt = drive(odd)
    expect(rt.model.issues.some((i) => /no mesh, no drive: gears will not mesh: module 2 against 2.1/.test(i))).toBe(true)
    expect(Math.abs((rt.probe('drum') as Probe).rpm!)).toBe(0)
    expect(Math.abs((rt.probe('drum') as Probe).payloadSpeedMs!)).toBe(0)
  })
})

describe('belt grip', () => {
  // A motor and a driven idler, each with a 100 mm (r = 50 mm) pulley, joined by a belt.
  const beltPair = (pretensionN: number, opts?: { reverse?: boolean; wrapRad?: number; frictionCoeff?: number }) => {
    const b = blueprint('belt pair')
      .part('battery', battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 70 }), [0, 0, -0.5])
      .part('motor', dcMotor({ kvRpmPerV: 420, armatureOhm: 0.03, maxCurrentA: 400, massKg: 6, shaftMm: 12.7 }))
      .part('drive', pulley({ radiusM: 0.05, widthMm: 20, boreMm: 12.7 }))
      .snap('drive.bore', 'motor.shaft', 'concentric', { axialOffsetM: 0 })
      .join('drive.bore', 'motor.shaft', 'fixed')
      .part('shaft', shaft({ diameterMm: 19.05, lengthM: 0.3, material: 'steel-4130' }), [0.25, 0, 0.3])
      .part('driven', pulley({ radiusM: 0.05, widthMm: 20, boreMm: 19.05 }))
      .snap('driven.bore', 'shaft.end-b', 'concentric', { axialOffsetM: 0 })
      .join('driven.bore', 'shaft.end-b', 'fixed')
      .part('block', pillowBlock({ boreMm: 19.05 }))
      .snap('block.bore', 'shaft.mid', 'concentric', { axialOffsetM: 0 })
      .join('block.bore', 'shaft.mid', 'hinge')
    const belt = { pretensionN, frictionCoeff: opts?.frictionCoeff ?? 0.5, wrapRad: opts?.wrapRad ?? Math.PI }
    if (opts?.reverse) b.join('driven.groove', 'drive.groove', 'belt', { belt })
    else b.join('drive.groove', 'driven.groove', 'belt', { belt })
    return b
      .wire('battery.pos', 'motor.pos', 2, 1)
      .wire('motor.neg', 'battery.neg', 2, 1).assembly
  }
  const capstan = (t: number) => 2 * t * ((Math.exp(0.5 * Math.PI) - 1) / (Math.exp(0.5 * Math.PI) + 1)) * 0.05

  test('a belt asked for more than its grip slips on the very first step, never overshooting', () => {
    const limit = capstan(1)
    expect(limit).toBeCloseTo(0.06558, 5)
    const rt = createMachineRuntime(beltPair(1), { maxSubstepS: 0.01 })
    const driven = rt.model.groupOf.get('driven')!
    rt.step(0.01)
    expect(rt.state.slipping[0]).toBe(1)
    expect(Math.abs(rt.state.couplingTorque[0])).toBeLessThanOrEqual(limit * (1 + 1e-12))
    expect(Math.abs(rt.state.couplingTorque[0])).toBeCloseTo(limit, 12)
    // The idler gains no more speed than the belt's limit torque can give it in one step.
    expect(Math.abs(rt.state.omega[driven])).toBeLessThanOrEqual((limit * 0.01) / rt.model.groups[driven].inertia)
    for (let k = 0; k < 100; k++) {
      rt.step(0.01)
      expect(Math.abs(rt.state.couplingTorque[0])).toBeLessThanOrEqual(limit * (1 + 1e-12))
    }
  })

  test('a belt with no tension transmits nothing at all', () => {
    const rt = createMachineRuntime(beltPair(0), { maxSubstepS: 0.01 })
    rt.step(0.01)
    expect(Math.abs(rt.state.couplingTorque[0])).toBe(0)
    rt.step(1)
    expect(Math.abs(rt.state.couplingTorque[0])).toBe(0)
    expect(Math.abs((rt.probe('driven') as Probe).rpm!)).toBe(0)
    expect(Math.abs((rt.probe('motor') as Probe).rpm!)).toBeGreaterThan(1000)
  })

  test('reversing belt endpoints produces identical grip/slip and shaft RPMs', () => {
    const fwd = createMachineRuntime(beltPair(25), { maxSubstepS: 0.01 })
    const rev = createMachineRuntime(beltPair(25, { reverse: true }), { maxSubstepS: 0.01 })
    for (let k = 0; k < 5; k++) {
      fwd.step(0.01)
      rev.step(0.01)
      expect(rev.state.slipping[0]).toBe(fwd.state.slipping[0])
      expect((rev.probe('motor') as Probe).rpm!).toBeCloseTo((fwd.probe('motor') as Probe).rpm!, 9)
      expect((rev.probe('driven') as Probe).rpm!).toBeCloseTo((fwd.probe('driven') as Probe).rpm!, 9)
    }
  })

  test('large finite belt wrap angle never overflows exp() to NaN', () => {
    const rt = createMachineRuntime(beltPair(25, { wrapRad: 1500, frictionCoeff: 0.5 }), { maxSubstepS: 0.01 })
    rt.step(0.01)
    expect(Number.isFinite((rt.probe('motor') as Probe).rpm!)).toBe(true)
    expect(Number.isFinite((rt.probe('driven') as Probe).rpm!)).toBe(true)
    expect((rt.probe('driven') as Probe).rpm!).toBeGreaterThan(100)
  })
})

describe('winch rope length', () => {
  test('reeled fully in, the drum stops at the end of its 30 m of rope and the motor stalls into it', () => {
    const rt = createMachineRuntime(cargoWinchBlueprint({ sledKg: 300 }), { maxSubstepS: 0.002, env: { ambientTempC: 15 } })
    rt.state.payloadM[0] = 29.9
    rt.setSwitch('switch', true)
    for (let k = 0; k < 30; k++) {
      rt.step(0.1)
      expect(rt.state.payloadM[0]).toBeLessThanOrEqual(30)
    }
    expect(rt.state.payloadM[0]).toBe(30)
    const drum = rt.probe('drum') as Probe
    expect(Math.abs(drum.rpm!)).toBe(0)
    expect(Math.abs(drum.payloadSpeedMs!)).toBe(0)
    // Pulling against the stop, the rope carries more than the sled's weight down the slope.
    expect(drum.cableTensionN!).toBeGreaterThan(300 * 9.80665 * Math.sin(Math.PI / 12))
    expect(Math.abs((rt.probe('motor') as Probe).currentA!)).toBeGreaterThan(200) // stalled
  })

  test('paid fully out, the drum unwinds no further', () => {
    // 60° and switched off: the sled drags the drum backwards until the rope runs out.
    const rt = createMachineRuntime(cargoWinchBlueprint({ sledKg: 300, slopeDeg: 60 }), { maxSubstepS: 0.002, env: { ambientTempC: 15 } })
    rt.state.payloadM[0] = 0.05
    for (let k = 0; k < 20; k++) {
      rt.step(0.1)
      expect(rt.state.payloadM[0]).toBeGreaterThanOrEqual(0)
    }
    expect(rt.state.payloadM[0]).toBe(0)
    expect(Math.abs((rt.probe('drum') as Probe).rpm!)).toBe(0)
    expect(rt.state.snapped[0]).toBe(0)
  })
})

describe('mass of the wiring', () => {
  test('the winch counts the copper in its 3.8 m of 2 AWG cable', () => {
    const c = compileAssembly(cargoWinchBlueprint())
    const runs = c.connections.filter((x) => x.source.wire)
    expect(runs).toHaveLength(3)
    const expected = wireRunMassKg(2, 1) + wireRunMassKg(2, 1) + wireRunMassKg(2, 1.8)
    expect(expected).toBeCloseTo(1.24, 2)
    const wires = c.hardware.filter((h) => runs.some((r) => r.id === h.connection))
    expect(wires.reduce((s, h) => s + h.massKg, 0)).toBeCloseTo(expected, 12)
    const parts = c.parts.reduce((s, p) => s + p.massKg, 0)
    const bolts = c.hardware.filter((h) => !wires.includes(h)).reduce((s, h) => s + h.massKg, 0)
    expect(c.massKg - parts - bolts).toBeCloseTo(1.24, 2)
  })
})
