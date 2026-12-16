import { describe, expect, test } from 'vitest'
import {
  addNode, battery, batteryCapacityFactor, compileAssembly, connect, copperOhms, createMachineRuntime, electricHeater,
  emptyAssembly, hexBolt, MATERIALS, materialAtTemp, partNode, pose, quatFromAxisAngle, roundTube, sheetPlate,
} from './index'

describe('real alloys and materials', () => {
  test('handbook densities and strengths', () => {
    expect(MATERIALS['al-6061-t6']).toMatchObject({ density: 2700, yieldMPa: 276, ultimateMPa: 310 })
    expect(MATERIALS['al-7075-t6'].yieldMPa).toBe(503)
    expect(MATERIALS['steel-4130'].density).toBe(7850)
    expect(MATERIALS['ti-6al-4v'].density).toBe(4430)
    expect(MATERIALS.copper.resistivity).toBeCloseTo(1.7241e-8, 12)
    expect(MATERIALS['sitka-spruce'].grainFactor).toBeLessThan(0.1)
  })

  test('a 6061-T6 tube weighs what the hand calculation says', () => {
    // 2.000" OD × 0.065" wall (50.8 × 1.65 mm), 2 m: A = π/4 (0.0508² − 0.0475²) = 2.5478e-4 m².
    const tube = roundTube({ odMm: 50.8, wallMm: 1.65, lengthM: 2, material: 'al-6061-t6' })
    const ro = 0.0254, ri = 0.0254 - 0.00165
    const mass = 2700 * Math.PI * (ro * ro - ri * ri) * 2
    expect(mass).toBeCloseTo(1.3758, 3)
    expect(tube.massKg).toBeCloseTo(mass, 10)
    // Thick-walled cylinder: I_axial = m/2 (ro² + ri²), I_transverse = m/12 (3(ro² + ri²) + L²).
    expect(tube.inertia[0]).toBeCloseTo((mass / 2) * (ro * ro + ri * ri), 12)
    expect(tube.inertia[4]).toBeCloseTo((mass / 12) * (3 * (ro * ro + ri * ri) + 4), 12)
    expect(tube.section?.iyM4).toBeCloseTo((Math.PI / 4) * (ro ** 4 - ri ** 4), 15)
  })

  test('assembly mass, centre of gravity and inertia by the parallel-axis theorem', () => {
    const plate = sheetPlate({ widthM: 0.5, heightM: 0.5, thicknessMm: 10, material: 'steel-4130' })
    const tube = roundTube({ odMm: 50.8, wallMm: 1.65, lengthM: 2, material: 'al-6061-t6' })
    let asm = emptyAssembly('plate and mast')
    asm = addNode(asm, partNode('plate', plate))
    // The tube stands up: rotated 90° about Z, its axis (local X) along world Y, centred 1 m up.
    asm = addNode(asm, partNode('mast', tube, pose([0, 1, 0], quatFromAxisAngle([0, 0, 1], Math.PI / 2))))
    const c = compileAssembly(asm)

    const mp = 7850 * 0.5 * 0.5 * 0.01
    const mt = tube.massKg
    const ro = 0.0254, ri = 0.0254 - 0.00165, L = 2
    expect(mp).toBeCloseTo(19.625, 9)
    expect(c.massKg).toBeCloseTo(mp + mt, 10)
    const cgY = (mt * 1) / (mp + mt)
    expect(c.cg[0]).toBeCloseTo(0, 12)
    expect(c.cg[1]).toBeCloseTo(cgY, 12)
    // About the CG, world axes. Plate: box 0.5 × 0.01 × 0.5. Tube: axis along Y now.
    const plateXX = (mp / 12) * (0.01 ** 2 + 0.5 ** 2)
    const plateYY = (mp / 12) * (0.5 ** 2 + 0.5 ** 2)
    const tubeAxial = (mt / 2) * (ro * ro + ri * ri)
    const tubeTrans = (mt / 12) * (3 * (ro * ro + ri * ri) + L * L)
    const Ixx = plateXX + mp * cgY ** 2 + tubeTrans + mt * (1 - cgY) ** 2
    const Iyy = plateYY + tubeAxial
    expect(c.inertia[0]).toBeCloseTo(Ixx, 9)
    expect(c.inertia[4]).toBeCloseTo(Iyy, 9)
    expect(c.inertia[8]).toBeCloseTo(Ixx, 9) // the square plate is symmetric in X and Z
    expect(Math.abs(c.inertia[1])).toBeLessThan(1e-9)
  })

  test('joint hardware is weighed: bolts, nuts and washers add their mass at the joint', () => {
    const plate = sheetPlate({ widthM: 0.2, heightM: 0.2, thicknessMm: 6, material: 'al-6061-t6', holeMm: 9.525 })
    let asm = emptyAssembly('two plates')
    asm = addNode(asm, partNode('a', plate))
    asm = addNode(asm, partNode('b', plate, pose([0, 0.006, 0])))
    const bare = compileAssembly(asm).massKg
    const bolt = hexBolt({ diameterMm: 9.525, lengthMm: 38, torqueNm: 40 })
    asm = connect(asm, { a: { node: 'a', port: 'top' }, b: { node: 'b', port: 'bottom' }, behavior: 'fastened', fastener: { bolt, count: 4 } })
    expect(compileAssembly(asm).massKg).toBeCloseTo(bare + 4 * bolt.massKg, 12)
    // A 3/8-16 Grade 5 bolt: A_t = 0.0775 in² (ASME B1.1), preload T/(0.2·d).
    expect(bolt.fastener!.tensileStressAreaM2 * 1550.0031).toBeCloseTo(0.0775, 3)
    expect(bolt.fastener!.preloadN).toBeCloseTo(40 / (0.2 * 0.009525), 6)
  })
})

describe('cold weather', () => {
  test('natural rubber stiffens hard at −35 °C and turns brittle near its brittle point', () => {
    const warm = materialAtTemp('natural-rubber', 20)
    const cold = materialAtTemp('natural-rubber', -35)
    expect(cold.youngsGPa / warm.youngsGPa).toBeGreaterThanOrEqual(4)
    expect(cold.frictionCoeff).toBeLessThan(warm.frictionCoeff)
    expect(cold.brittle).toBe(false)
    expect(materialAtTemp('natural-rubber', -60).brittle).toBe(true)
  })

  test('metals contract, conduct better and ferritic steel crosses its transition', () => {
    const al = materialAtTemp('al-6061-t6', -35)
    expect(al.thermalStrain).toBeCloseTo(23.6e-6 * -55, 12) // a 2 m tube is 2.6 mm shorter
    expect(al.yieldMPa).toBeGreaterThan(276)
    expect(materialAtTemp('copper', -35).resistivity).toBeCloseTo(1.7241e-8 * (1 - 0.00393 * 55), 14)
    expect(copperOhms(10, 10)).toBeCloseTo(0.0328, 3) // 10 AWG: 3.28 mΩ/m
    expect(copperOhms(10, 10, -35)).toBeLessThan(copperOhms(10, 10))
    expect(materialAtTemp('steel-4130', -30).brittle).toBe(false)
    expect(materialAtTemp('steel-4130', -50).brittle).toBe(true)
    expect(materialAtTemp('steel-304', -60).brittle).toBe(false)
  })

  test('a lead-acid battery gives far less at −35 °C, and a discharged one freezes', () => {
    expect(batteryCapacityFactor('lead-acid', 25)).toBe(1)
    expect(batteryCapacityFactor('lead-acid', -35)).toBeCloseTo(0.4, 6)
    expect(batteryCapacityFactor('nicd', -35)).toBeGreaterThan(batteryCapacityFactor('lead-acid', -35))

    // 12 V 60 Ah battery into a 2.4 Ω heater (about C/12) until the terminals fall to 10.5 V.
    const drain = (tempC: number) => {
      let asm = emptyAssembly('discharge rig')
      asm = addNode(asm, partNode('battery', battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 60 })))
      asm = addNode(asm, partNode('load', electricHeater({ ohms: 2.4, nominalV: 12 }), pose([1, 0, 0])))
      asm = connect(asm, { a: { node: 'battery', port: 'pos' }, b: { node: 'load', port: 'in' }, behavior: 'wire' })
      asm = connect(asm, { a: { node: 'load', port: 'out' }, b: { node: 'battery', port: 'neg' }, behavior: 'wire' })
      const rt = createMachineRuntime(asm, { maxSubstepS: 10, env: { ambientTempC: tempC } })
      let ah = 0
      for (let t = 0; t < 30 * 3600; t += 60) {
        rt.step(60)
        const b = rt.probe('battery') as { voltageV: number; currentA: number }
        if (b.voltageV < 10.5) break
        ah += (-b.currentA * 60) / 3600
      }
      return { ah, failures: rt.failures }
    }
    const warm = drain(25)
    const cold = drain(-35)
    expect(warm.ah).toBeGreaterThan(48)
    expect(warm.ah).toBeLessThanOrEqual(60)
    expect(cold.ah / warm.ah).toBeLessThan(0.45)
    expect(warm.failures).toEqual([])
    // Run flat at −35 °C, the dilute electrolyte freezes and cracks the case.
    expect(cold.failures.some((f) => f.part === 'battery' && f.cause.startsWith('electrolyte froze'))).toBe(true)
  })
})
