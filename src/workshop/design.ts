import { skidGenerator, beltMachine, benchEngine, hydraulicRig, kitGenerator, motorWelder } from './shopDrawings'
import * as E from '../engineering'

export const presets = {
  'Trail buggy': () => vehicle('runway'),
  'Lift truck': () => vehicle('runway', 'lift'),
  'Bush trailer': () => vehicle('runway', 'trailer'),
  'Lake skimmer': () => vehicle('water'),
  'Survey glider': () => vehicle('air'),
  Lifter: lifter,
  'Bolted plates': plates,
  'Skid generator': skidGenerator,
  'Single-cylinder engine': () => benchEngine(1),
  'Inline twin engine': () => benchEngine(2),
  'Kit-engine generator': kitGenerator,
  'Belt drill': () => beltMachine('drill'),
  'Bench turning lathe': () => beltMachine('lathe'),
  'Vertical mill': () => beltMachine('mill'),
  'Shop press': hydraulicRig,
  'Motor welder': motorWelder,
  'Cargo winch': () => E.cargoWinchBlueprint(),
  'Tundra wheel': E.wheelAssemblyBlueprint,
  'Cargo rack': E.cargoRackBlueprint,
  'Wind tower': E.windTowerBlueprint,
  'Cabin power': () => E.cabinPowerHeatingBlueprint(),
  'Heated shelter': () => E.woodStoveShelterBlueprint(),
  'Empty bench': () => E.emptyAssembly('New build'),
}

export type Course = 'bench' | 'runway' | 'water' | 'air'
const X: E.Vec3 = [1, 0, 0],
  Y: E.Vec3 = [0, 1, 0],
  Z: E.Vec3 = [0, 0, 1]
const turn = E.quatFromAxisAngle

function plates() {
  const plate = E.sheetPlate({
    widthM: 0.16,
    heightM: 0.06,
    thicknessMm: 4,
    material: 'al-6061-t6',
    holeMm: 8.5,
  })
  return E.blueprint('Lap joint')
    .part('plate-a', plate)
    .part('plate-b', plate, [0.11, 0.01, 0.02], turn(Y, 0.42))
    .snap('plate-b.hole-1', 'plate-a.hole-2', 'coaxial-bolts')
    .bolt('plate-b.hole-1', 'plate-a.hole-2', E.hexBolt({ diameterMm: 8, lengthMm: 25, torqueNm: 12 }))
    .assembly
}

// +X is forward, +Y up. Every example is an ordinary editable assembly.
function vehicle(site: Course, equipment?: 'lift' | 'trailer') {
  const road = site === 'runway',
    air = site === 'air'
  const b = E.blueprint(
    equipment === 'trailer'
      ? 'Bush trailer'
      : equipment === 'lift'
        ? 'Lift truck'
        : road
          ? 'Trail buggy'
          : air
            ? 'Survey glider'
            : 'Lake skimmer',
  )
  const wood = (lengthM: number, widthMm: number, depthMm: number) => E.lumber({ lengthM, widthMm, depthMm })
  const plate = (widthM: number, heightM: number, thicknessMm: number) =>
    E.sheetPlate({ widthM, heightM, thicknessMm, material: 'birch-ply' })
  const tube = (lengthM: number) => E.roundTube({ lengthM, odMm: 35, wallMm: 2, material: 'al-6061-t6' })
  b.part('pack', E.battery({ nominalV: 48, capacityAh: air ? 5 : 14, internalOhm: 0.035 }), [0, 0.14, 0])
    .part('breaker', E.toggleSwitch({ ratingA: 500 }), [0.24, 0.09, 0])
    .wire('pack.pos', 'breaker.in', 4, 0.5)
  function drive(id: string, at: E.Vec3, q: E.Quat, wheel: boolean, reverse = false) {
    const motor = E.dcMotor({
      kvRpmPerV: wheel ? 8 : 65,
      armatureOhm: wheel ? 0.8 : 0.15,
      maxCurrentA: 350,
      massKg: wheel ? 6 : 4,
    })
    b.part(id, motor, at, q)
      .wire('breaker.out', `${id}.${reverse ? 'neg' : 'pos'}`, 4, 1.4)
      .wire(`${id}.${reverse ? 'pos' : 'neg'}`, 'pack.neg', 4, 1.4)
  }
  if (road) {
    b.part('bed', plate(2, 1, 22))
      .snap('pack.base', 'bed.top', 'flush')
      .join('pack.base', 'bed.top', 'fixed')
      .snap('breaker.mount', 'bed.top', 'flush')
      .join('breaker.mount', 'bed.top', 'fixed')
    if (equipment === 'trailer') {
      const drawbar = (widthM: number, at: number) =>
        E.sheetPlate({
          widthM,
          heightM: 0.11,
          thicknessMm: 12,
          material: 'al-6061-t6',
          bores: JSON.stringify([[at, 0, 16]]),
        })
      b.part('hitch', drawbar(0.32, -100), [-1.16, 0, 0])
        .part('tongue', drawbar(0.8, 340), [-1.6, 0.012, 0])
        .part('trailer', plate(1.48, 1, 24), [-2.55, 0.03, 0])
        .part(
          'crossbeam',
          E.squareTube({ sideMm: 158, wallMm: 2, lengthM: 1.26, material: 'al-6061-t6' }),
          [-2.68, -0.061, 0],
          turn(Y, Math.PI / 2),
        )
        .join('hitch.edge-b', 'bed.edge-a', 'fixed')
        .join('tongue.drill-1', 'hitch.drill-1', 'hinge')
        .join('tongue.top', 'trailer.bottom', 'fixed')
        .join('crossbeam.top', 'trailer.bottom', 'fixed')
      for (const side of [-1, 1]) {
        const id = 'trailer-wheel' + side
        b.part(
          id,
          E.tire({ outerDiameterM: 0.818, widthM: 0.2, rimDiameterM: 0.32 }),
          [-2.68, -0.061, side * 0.63],
          turn(Y, Math.PI / 2),
        ).join(`${id}.hub`, side > 0 ? 'crossbeam.end-a' : 'crossbeam.end-b', 'fixed')
      }
    }
    if (equipment === 'lift') {
      const upright = turn(Z, Math.PI / 2)
      b.part('pump', E.handPump(), [-0.68, 0.061, 0.22], turn(Y, Math.PI))
        .join('pump.base', 'bed.top', 'fixed')
        .part(
          'mast-foot',
          E.squareTube({ lengthM: 0.05, sideMm: 50, wallMm: 3, material: 'al-6061-t6' }),
          [-1.025, 0.011, 0],
        )
        .join('mast-foot.end-b', 'bed.edge-a', 'fixed')
        .part('mast', E.hydraulicSlide(), [-1.066, 0.461, 0], upright)
        .join('mast-foot.end-a', 'mast.base', 'fixed')
        .part('carrier', E.linearCarriage({ lengthMm: 100 }), [-1.088, 0.1, 0], upright)
        .part('platform', plate(0.56, 0.86, 24), [-1.374, 0.1, 0])
        .join('carrier.track', 'mast.track', 'slider')
        .join('platform.edge-b', 'carrier.top', 'fixed')
        .join('pump.out', 'mast.in', 'hose')
    }
    for (const s of [-1, 1]) {
      b.part('rail' + s, wood(2.1, 65, 112), [0, -0.067, 0.4 * s])
        .join(`rail${s}.top`, 'bed.bottom', 'fixed')
        .part('sill' + s, tube(1.6), [0, 0.2185, 0.46 * s])
    }
    for (const x of [-0.68, 0.68]) {
      const axle = x < 0 ? 'rear-axle' : 'front-axle'
      b.part(axle, tube(1.3), [x, -0.1405, 0], turn(Y, Math.PI / 2))
        .join(`${axle}.top`, 'rail-1.bottom', 'fixed')
        .join(`${axle}.top`, 'rail1.bottom', 'fixed')
    }
    for (const s of [-1, 1]) {
      for (const x of [-0.68, 0.68]) {
        const id = (x > 0 ? 'front' : 'rear') + (s > 0 ? '-right' : '-left')
        const axle = x < 0 ? 'rear-axle' : 'front-axle'
        b.part(
          id,
          E.tire({ outerDiameterM: 0.66, widthM: 0.22, rimDiameterM: 0.28 }),
          [x, -0.1405, 0.65 * s],
          turn(Y, Math.PI / 2),
        )
          .join(`${id}.hub`, `${axle}.${s > 0 ? 'end-a' : 'end-b'}`, 'fixed')
          .part('post-' + id, tube(0.19), [x, 0.106, 0.46 * s], turn(Z, Math.PI / 2))
          .join(`post-${id}.end-a`, 'bed.top', 'fixed')
          .join(`post-${id}.end-b`, `sill${s}.bottom`, 'fixed')
        if (x < 0) {
          drive('drive' + s, [x, -0.1405, 0.46 * s], turn(Y, (-s * Math.PI) / 2), true, s > 0)
          b.snap(`drive${s}.shaft`, `${id}.hub`, 'concentric', { axialOffsetM: 0 })
          b.join(`drive${s}.shaft`, `${id}.hub`, 'fixed')
        }
      }
    }
    b.part('bulkhead', plate(0.36, 0.92, 18), [-0.35, 0.191, 0], turn(Z, Math.PI / 2))
      .join('bulkhead.edge-a', 'bed.top', 'fixed')
      .part('bumper', tube(1.15), [1.0175, 0, 0], E.quatMul(turn(Z, -Math.PI / 2), turn(Y, Math.PI / 2)))
      .join('bumper.bottom', 'bed.edge-b', 'fixed')
  } else {
    if (air) {
      b.part('spar', wood(2.74, 52, 70), [-0.41, 0, 0])
        .part('wing', plate(0.82, 5, 3), [0.06, 0.0365, 0])
        .join('wing.bottom', 'spar.top', 'fixed')
        .snap('pack.base', 'wing.top', 'flush')
        .join('pack.base', 'wing.top', 'fixed')
        .snap('breaker.mount', 'wing.top', 'flush')
        .join('breaker.mount', 'wing.top', 'fixed')
        .part('stabilizer', plate(0.42, 1.9, 3), [-1.6, 0.0365, 0])
        .join('stabilizer.bottom', 'spar.top', 'fixed')
        .part('fin', plate(0.68, 0.52, 3), [-1.53, 0.378, 0], E.quatMul(turn(X, Math.PI / 2), turn(Y, Math.PI / 2)))
        .join('fin.edge-a', 'stabilizer.top', 'fixed')
    } else {
      b.part('deck', plate(2.6, 1.6, 12))
        .snap('pack.base', 'deck.top', 'flush')
        .join('pack.base', 'deck.top', 'fixed')
        .snap('breaker.mount', 'deck.top', 'flush')
        .join('breaker.mount', 'deck.top', 'fixed')
      for (const s of [-1, 1])
        b.part('float' + s, wood(3, 320, 270), [0, -0.141, s * 0.64])
          .join(`float${s}.top`, 'deck.bottom', 'fixed')
          .part('strut' + s, tube(0.63), [-0.98, 0.321, 0.18 * s], turn(Z, Math.PI / 2))
          .join(`strut${s}.end-a`, 'deck.top', 'fixed')
    }
    const mount: E.Vec3 = air ? [0.88, 0.08, 0] : [-0.98, 0.68, 0]
    drive('drive', mount, E.IDENTITY_QUAT, false)
    if (air) {
      b.snap('drive.mount', 'spar.top', 'flush').join('drive.mount', 'spar.top', 'fixed')
    } else {
      b.snap('drive.mount', 'strut1.end-b', 'flush')
        .join('drive.mount', 'strut1.end-b', 'fixed')
        .join('drive.mount', 'strut-1.end-b', 'fixed')
    }
    b.part('propeller', E.windRotor({ radiusM: 0.59, blades: 3, boreMm: 12.7 }), E.add(mount, [0.15, 0, 0]))
      .snap('propeller.hub', 'drive.shaft', 'concentric', { axialOffsetM: 0 })
      .join('propeller.hub', 'drive.shaft', 'fixed')
  }
  return b.assembly
}

// Shop stock sizes. The catalogue supplies all limits, optional fields and defaults.
const sizes: Record<string, E.PartParams> = {
  'round-tube': { odMm: 25, wallMm: 2, lengthM: 1 },
  'square-tube': { sideMm: 25, wallMm: 2, lengthM: 1 },
  'sheet-plate': { widthM: 0.5, heightM: 0.25, thicknessMm: 4 },
  lumber: { widthMm: 90, depthMm: 40, lengthM: 1 },
  'corrugated-sheet': { widthM: 1, lengthM: 2 },
  'insulated-panel': { widthM: 1, heightM: 2 },
  'hex-bolt': { diameterMm: 6.35, lengthMm: 38, torqueNm: 10 },
  'ball-bearing': { boreMm: 20, odMm: 47, widthMm: 14 },
  bushing: { boreMm: 20, odMm: 25, lengthMm: 30 },
  'pillow-block': { boreMm: 20 },
  shaft: { diameterMm: 20, lengthM: 0.35 },
  'spur-gear': { teeth: 32, moduleMm: 2, faceWidthMm: 12, boreMm: 20 },
  pulley: { radiusM: 0.06, widthMm: 16, boreMm: 20 },
  'cargo-sled': { massKg: 75, slopeDeg: 10, frictionCoeff: 0.15 },
  'coil-spring': { rateNPerM: 5000, freeLengthM: 0.2, wireDiameterMm: 4 },
  'cable-drum': { radiusM: 0.1, widthMm: 180, boreMm: 20, cableDiameterMm: 4, cableLengthM: 30 },
  'linear-rail': { lengthM: 1 },
  battery: { nominalV: 12, capacityAh: 40 },
  'wind-rotor': { radiusM: 0.6 },
  'solar-panel': { watts: 90 },
  'copper-wire': { awg: 12, lengthM: 1 },
  fuse: { ratingA: 20 },
  'electric-heater': { ohms: 4 },
  comparator: { threshold: 20 },
  'pid-controller': { setpoint: 18, kp: 0.4 },
  'air-space': { volumeM3: 40 },
  tire: { outerDiameterM: 0.66, widthM: 0.22, rimDiameterM: 0.28 },
  'rim-half': { diameterM: 0.28, widthM: 0.11 },
}
export function stock(type: E.PartType) {
  const motor = type === 'dc-motor' || type === 'dc-generator'
  const defaults = motor ? { kvRpmPerV: 100, armatureOhm: 0.15, maxCurrentA: 60 } : sizes[type]
  return E.buildPart(type, {
    ...defaults,
    ...(E.partSchema(type).material?.default === undefined && E.partSchema(type).material
      ? { material: 'al-6061-t6' }
      : {}),
  })
}
export function unique(a: E.Assembly, base: string) {
  let n = 1
  while (a.nodes.some((p) => p.id === base + '-' + n)) n++
  return base + '-' + n
}
export function resize(a: E.Assembly, id: string, changes: E.PartParams) {
  const part = a.nodes.find((n) => n.id === id)
  // Asking for a new hole count drills the piece afresh, so where a saw left the old holes no longer holds.
  if (part?.kind === 'part' && part.part.params.cuts && 'holes' in changes && !('cuts' in changes))
    changes = { ...changes, cuts: E.writeCuts({ ...E.readCuts(part.part.params.cuts), holes: undefined }) ?? '' }
  const nodes = a.nodes.map((n) =>
    n.id !== id || n.kind !== 'part'
      ? n
      : { ...n, part: E.buildPart(n.part.type, { ...n.part.params, ...changes }) },
  )
  // Whatever is seated on the part goes with its seats: a longer rod lifts its piston.
  const next = E.reseat({ ...a, nodes }, id)
  if (a.ports.some((p) => !E.resolvePort(next, p))) throw Error('Disconnect the exposed port first')
  E.compileAssembly(next)
  return next
}

function lifter() {
  const b = E.blueprint('Lifter')
  const tube = E.squareTube({ sideMm: 32, wallMm: 1.4, lengthM: 1.76, material: 'al-6061-t6' })
  b.part('cross', tube, [0, 0, 0], turn(Y, Math.PI / 2))
    .part('pack', E.battery({ nominalV: 48, capacityAh: 5, internalOhm: 0.009 }), [0, 0.08, 0])
    .snap('pack.base', 'cross.top', 'flush')
    .join('pack.base', 'cross.top', 'fixed')
  for (const x of [-1, 1]) {
    b.part('skid' + x, tube, [0, -0.032, x * 0.8]).join('cross.bottom', `skid${x}.top`, 'fixed')
  }
  for (const x of [-1, 1]) {
    b.part('boom' + x, tube, [x * 0.8, 0, 0], turn(Y, Math.PI / 2))
      .join(`boom${x}.bottom`, 'skid-1.top', 'fixed')
      .join(`boom${x}.bottom`, 'skid1.top', 'fixed')
    for (const z of [-1, 1]) {
      const i = x + 1 + (z + 1) / 2
      const motorQ = x < 0 ? turn(Z, Math.PI / 2) : E.quatMul(turn(Y, Math.PI), turn(Z, Math.PI / 2))
      const skidEnd = x < 0 ? 'end-a' : 'end-b'
      b.part('switch' + i, E.toggleSwitch({ ratingA: 500 }), [0, 0.031, x * 0.22 + z * 0.06])
        .snap(`switch${i}.mount`, 'cross.top', 'flush')
        .join(`switch${i}.mount`, 'cross.top', 'fixed')
        .part(
          'motor' + i,
          E.dcMotor({ kvRpmPerV: 65, armatureOhm: 0.15, maxCurrentA: 350, massKg: 4 }),
          [x * 0.925, 0.04, z * 0.8],
          motorQ,
        )
        .snap(`motor${i}.mount`, `skid${z}.${skidEnd}`, 'flush')
        .join(`motor${i}.mount`, `skid${z}.${skidEnd}`, 'fixed')
        .part(
          'fan' + i,
          E.windRotor({ radiusM: 0.59, boreMm: 12.7 }),
          [x * 0.925, 0.16, z * 0.8],
          motorQ,
        )
        .snap(`fan${i}.hub`, `motor${i}.shaft`, 'concentric', { axialOffsetM: 0 })
        .join(`fan${i}.hub`, `motor${i}.shaft`, 'fixed')
        .wire('pack.pos', `switch${i}.in`, 4, 0.38)
        .wire(`switch${i}.out`, `motor${i}.pos`, 4, 1.1)
        .wire(`motor${i}.neg`, 'pack.neg', 4, 1.3)
    }
  }
  return b.assembly
}
