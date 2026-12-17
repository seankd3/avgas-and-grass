import { describe, expect, test } from 'vitest'
import * as E from './index'

// One sample of every catalogue part, by type.
const samples: Record<E.PartType, E.PartSpec> = {
  'hand-pump': E.handPump(),
  'hydraulic-slide': E.hydraulicSlide(),
  'round-tube': E.roundTube({ odMm: 25.4, wallMm: 0.89, lengthM: 1, material: 'steel-4130' }),
  'square-tube': E.squareTube({ sideMm: 25.4, wallMm: 1.65, lengthM: 1, material: 'al-6061-t6' }),
  'sheet-plate': E.sheetPlate({ widthM: 1, heightM: 0.5, thicknessMm: 1.6, material: 'al-2024-t3' }),
  lumber: E.lumber({ widthMm: 38, depthMm: 89, lengthM: 2.4 }),
  'corrugated-sheet': E.corrugatedSheet({ widthM: 0.8, lengthM: 2.4 }),
  'insulated-panel': E.insulatedPanel({ widthM: 1.2, heightM: 2.4 }),
  'hex-bolt': E.hexBolt({ diameterMm: 6.35, lengthMm: 25, torqueNm: 12, material: 'ti-6al-4v' }),
  'ball-bearing': E.ballBearing({ boreMm: 20, odMm: 47, widthMm: 14 }),
  bushing: E.bushing({ boreMm: 12, odMm: 16, lengthMm: 20 }),
  'pillow-block': E.pillowBlock({ boreMm: 25 }),
  shaft: E.shaft({ diameterMm: 25, lengthM: 0.5 }),
  'spur-gear': E.spurGear({ teeth: 30, moduleMm: 2, faceWidthMm: 20, boreMm: 20, material: 'al-7075-t6' }),
  pulley: E.pulley({ radiusM: 0.05, widthMm: 20, boreMm: 12.7 }),
  'coil-spring': E.coilSpring({ rateNPerM: 20000, freeLengthM: 0.2, wireDiameterMm: 6 }),
  'cable-drum': E.cableDrum({ radiusM: 0.05, widthMm: 100, boreMm: 25, cableDiameterMm: 8, cableLengthM: 25 }),
  'hinge-leaf': E.hingeLeaf({}),
  'linear-rail': E.linearRail({ lengthM: 1 }),
  'linear-carriage': E.linearCarriage({}),
  battery: E.battery({ chemistry: 'nicd', nominalV: 24, capacityAh: 22 }),
  'petrol-engine': E.petrolEngine(),
  'inverter-alternator': E.inverterAlternator(),
  'induction-motor': E.inductionMotor(),
  'tool-spindle': E.toolSpindle(),
  'shop-ram': E.shopRam(),
  'welding-dynamo': E.weldingDynamo(),
  'dc-motor': E.dcMotor({ kvRpmPerV: 100, armatureOhm: 0.2, maxCurrentA: 40 }),
  'dc-generator': E.dcGenerator({ kvRpmPerV: 20, armatureOhm: 0.3, maxCurrentA: 30 }),
  'wind-rotor': E.windRotor({ radiusM: 1.5 }),
  'solar-panel': E.solarPanel({ watts: 75 }),
  'copper-wire': E.copperWire({ awg: 12, lengthM: 5 }),
  'toggle-switch': E.toggleSwitch({}),
  relay: E.relay({}),
  fuse: E.fuse({ ratingA: 15 }),
  'shunt-regulator': E.shuntRegulator({}),
  'electric-heater': E.electricHeater({ ohms: 2 }),
  'halogen-lamp': E.halogenLamp({}),
  thermistor: E.thermistor({}),
  'pressure-sensor': E.pressureSensor({}),
  anemometer: E.anemometer({}),
  'voltage-sensor': E.voltageSensor({}),
  'rpm-sensor': E.rpmSensor({}),
  comparator: E.comparator({ threshold: 12 }),
  timer: E.timer({}),
  'pid-controller': E.pidController({ setpoint: 10, kp: 1 }),
  'vhf-beacon': E.vhfBeacon({}),
  'wood-stove': E.woodStove({}),
  'air-space': E.airSpace({ volumeM3: 20 }),
  'canvas-tent': E.canvasTent({}),
  windsock: E.windsock({}),
  'runway-cone': E.runwayCone({}),
  'fuel-drum': E.fuelDrum({ fuelL: 100 }),
  'cargo-sled': E.cargoSled({ massKg: 200 }),
  hardpoint: E.hardpoint({}),
  tire: E.tire({ outerDiameterM: 0.74, widthM: 0.25, rimDiameterM: 0.152 }),
  'rim-half': E.rimHalf({ diameterM: 0.152, widthM: 0.125 }),
  crankcase: E.crankcase({ cylinders: 2 }),
  crankshaft: E.crankshaft({ throws: 2, strokeMm: 50 }),
  'engine-flywheel': E.engineFlywheel({ massKg: 6 }),
  'connecting-rod': E.connectingRod({ lengthMm: 90 }),
  piston: E.piston({ diameterMm: 70 }),
  'cylinder-barrel': E.cylinderBarrel({ boreMm: 70 }),
  'cylinder-head': E.cylinderHead({ chamberCc: 20 }),
  'spark-plug': E.sparkPlug({ gapMm: 0.6 }),
  carburettor: E.carburettor({ venturiMm: 20 }),
  camshaft: E.camshaft({ liftMm: 7 }),
  magneto: E.magneto({ governorRpm: 3000 }),
}

describe('catalogue', () => {
  test('every part type is covered and physically well formed', () => {
    expect(Object.keys(samples).sort()).toEqual(E.partTypes().sort())
    for (const [type, s] of Object.entries(samples)) {
      expect(s.type, type).toBe(type)
      expect(Number.isFinite(s.massKg) && s.massKg >= 0, type).toBe(true)
      const [a, , , , b, , , , c] = s.inertia
      expect(a >= 0 && b >= 0 && c >= 0, type).toBe(true)
      // Triangle inequality of principal moments for a real body.
      if (s.massKg > 0) expect(a + b >= c - 1e-12 && b + c >= a - 1e-12 && a + c >= b - 1e-12, type).toBe(true)
      for (const p of s.ports) {
        expect(E.length(p.normal), `${type}.${p.id}`).toBeCloseTo(1, 12)
        expect(Math.abs(E.dot(p.normal, p.tangent)), `${type}.${p.id}`).toBeLessThan(1e-12)
      }
      expect(new Set(s.ports.map((p) => p.id)).size, type).toBe(s.ports.length)
      // Rebuilding from the saved params gives the very same spec.
      expect(E.buildPart(s.type, s.params)).toBe(s)
    }
  })

  test('catalogue numbers come from the part, not from a table of bonuses', () => {
    // 1/4-20 UNC: 0.0318 in² tensile stress area. M8 × 1.25: 36.6 mm² (ISO 898-1).
    expect(E.hexBolt({ diameterMm: 6.35, lengthMm: 25, torqueNm: 10 }).fastener!.tensileStressAreaM2 * 1550.0031).toBeCloseTo(0.0318, 4)
    expect(E.hexBolt({ diameterMm: 8, lengthMm: 25, torqueNm: 10 }).fastener!.tensileStressAreaM2 * 1e6).toBeCloseTo(36.6, 1)
    // Over-torquing yields the bolt: compile reports it by cause.
    expect(E.hexBolt({ diameterMm: 6.35, lengthMm: 25, torqueNm: 40 }).fastener!.overTorqued).toBe(true)
    // A spur gear's pitch radius is m·z/2.
    expect(E.spurGear({ teeth: 60, moduleMm: 2.5, faceWidthMm: 20, boreMm: 20 }).ports[1].pitchRadiusM).toBeCloseTo(0.075, 12)
    // Copper wire resistance from its gauge: 12 AWG ≈ 5.21 mΩ/m.
    expect(E.copperOhms(12, 1)).toBeCloseTo(0.00521, 4)
    // Fuel sits low in a part-full drum, and weighs what avgas weighs.
    const empty = E.fuelDrum({}), part = E.fuelDrum({ fuelL: 50 })
    expect(part.massKg - empty.massKg).toBeCloseTo(50 * 0.72, 9)
    expect(part.com[1]).toBeLessThan(empty.com[1])
    // Insulated walls: 140 mm of mineral wool between 12 mm birch ply skins, U ≈ 0.27 W/m²K.
    expect(E.insulatedPanel({ widthM: 1, heightM: 1 }).envelope!.conductanceWPerM2K).toBeCloseTo(1 / (0.024 / 0.15 + 0.14 / 0.04), 9)
  })

  test('engine seats name the one part type they take, and every fitted part has a seat', () => {
    const seats = (spec: E.PartSpec) => Object.fromEntries(spec.ports.filter((p) => p.fits).map((p) => [p.id, p.fits]))
    expect(seats(E.crankcase({ cylinders: 2 }))).toEqual({
      main: 'crankshaft',
      'deck-1': 'cylinder-barrel',
      'deck-2': 'cylinder-barrel',
      cam: 'camshaft',
      ignition: 'magneto',
    })
    expect(seats(E.crankshaft({ throws: 2 }))).toEqual({
      rear: 'engine-flywheel',
      'pin-1': 'connecting-rod',
      'pin-2': 'connecting-rod',
    })
    expect(seats(E.connectingRod({}))).toEqual({ wrist: 'piston' })
    expect(seats(E.cylinderBarrel({}))).toEqual({ head: 'cylinder-head' })
    expect(seats(E.cylinderHead({}))).toEqual({ spark: 'spark-plug', intake: 'carburettor' })
    const fitted = new Set(Object.values(samples).flatMap((s) => s.ports.flatMap((p) => (p.fits ? [p.fits] : []))))
    for (const type of fitted) expect(E.portOf(samples[type], 'seat'), type).toBeDefined()
    // A twin's crank pins sit under its decks, one stroke radius off the axis.
    const crank = E.crankshaft({ throws: 2, strokeMm: 50, pitchMm: 110 })
    const pins = crank.ports.filter((p) => p.id.startsWith('pin-')).map((p) => p.position)
    expect(pins).toEqual([
      [-0.055, 0.025, 0],
      [0.055, 0.025, 0],
    ])
    expect(E.crankcase({ cylinders: 2, pitchMm: 110 }).ports.filter((p) => p.fits === 'cylinder-barrel').map((p) => p.position[0])).toEqual([-0.055, 0.055])
  })

  test('bad parameters are refused with a reason', () => {
    expect(() => E.roundTube({ odMm: 20, wallMm: 12, lengthM: 1, material: 'steel-4130' })).toThrow(/wall too thick/)
    expect(() => E.lumber({ widthMm: 38, depthMm: 89, lengthM: 2, material: 'steel-4130' })).toThrow(/is not wood/)
    expect(() => E.shaft({ diameterMm: 25, lengthM: 0.5, colour: 'red' } as never)).toThrow(/unknown param "colour"/)
    expect(() => E.fuse({})).toThrow(/missing param "ratingA"/)
    expect(() => E.spurGear({ teeth: 10, moduleMm: 1, faceWidthMm: 5, boreMm: 12 })).toThrow(/bore larger than the root circle/)
    expect(() => E.buildPart('warp-core', {})).toThrow(/unknown part type/)
  })

  test('only real materials and declared params get in: prototype keys are not names', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(E.isMaterialId(name), name).toBe(false)
      expect(() => E.material(name as E.MaterialId), name).toThrow(/unknown material/)
      expect(() => E.insulatedPanel({ widthM: 1, heightM: 1, core: name as E.MaterialId }), name).toThrow(/unknown material/)
      expect(() => E.buildPart('shaft', { diameterMm: 25, lengthM: 0.5, [name]: 1 }), name).toThrow(new RegExp(`unknown param "${name}"`))
    }
    // JSON makes "__proto__" an own key; it is refused like any other stray key.
    expect(() => E.buildPart('shaft', JSON.parse('{"diameterMm": 25, "lengthM": 0.5, "__proto__": {"material": "copper"}}'))).toThrow(/unknown param "__proto__"/)
  })

  test('a shared part spec cannot be changed by anyone holding it', () => {
    const spec = E.spurGear({ teeth: 30, moduleMm: 2, faceWidthMm: 20, boreMm: 20 })
    const before = JSON.stringify(spec)
    expect(() => (spec.ports as E.Port[]).push(spec.ports[0])).toThrow(TypeError)
    expect(() => ((spec.ports[0].position as number[])[0] = 5)).toThrow(TypeError)
    expect(() => ((spec.ports[1] as { pitchRadiusM: number }).pitchRadiusM = 1)).toThrow(TypeError)
    expect(() => ((spec.inertia as number[])[0] = 1)).toThrow(TypeError)
    expect(() => ((spec.com as number[])[1] = 1)).toThrow(TypeError)
    expect(() => (spec.mechanical as unknown as { rotorPorts: string[] }).rotorPorts.push('x')).toThrow(TypeError)
    expect(() => ((spec.params as Record<string, unknown>).teeth = 31)).toThrow(TypeError)
    const again = E.spurGear({ teeth: 30, moduleMm: 2, faceWidthMm: 20, boreMm: 20 })
    expect(again).toBe(spec)
    expect(JSON.stringify(again)).toBe(before)
  })
})
