// Starter blueprints, built only from catalogue parts and sub-assemblies, placed with the snap
// solver so every bolt lines up and every shaft runs true. They are ordinary documents: take them
// apart, swap a part, or mount one inside another.

import {
  airSpace, ballBearing, battery, cableDrum, cargoSled, corrugatedSheet, dcGenerator, dcMotor,
  electricHeater, fuse, halogenLamp, hardpoint, hexBolt, insulatedPanel, lumber, pidController, pillowBlock, relay, rimHalf,
  roundTube, shaft, sheetPlate, shuntRegulator, spurGear, squareTube, thermistor, tire, toggleSwitch, windRotor, windsock, woodStove,
  type PartSpec,
} from './catalog'
import {
  addNode, type Assembly, type Behavior, connect, type Connection, emptyAssembly, exposePort, partNode, portFrame, resolvePort,
  setPose, subAssemblyNode,
} from './graph'
import { pose, type Quat, quatFromAxisAngle, quatMul, type Vec3 } from './math'
import { snapNode, type SnapKind, type SnapOptions } from './snap'

const X: Vec3 = [1, 0, 0]
const Y: Vec3 = [0, 1, 0]
const Z: Vec3 = [0, 0, 1]
const deg = (d: number) => (d * Math.PI) / 180
const rot = (axis: Vec3, d: number): Quat => quatFromAxisAngle(axis, deg(d))

type Ref = `${string}.${string}`
const ref = (r: Ref) => {
  const i = r.indexOf('.')
  return { node: r.slice(0, i), port: r.slice(i + 1) }
}

/** A small mutable helper over the pure edit functions, for writing blueprints. */
export function blueprint(name: string) {
  let asm = emptyAssembly(name)
  const b = {
    get assembly() {
      return asm
    },
    part(id: string, spec: PartSpec, at: Vec3 = [0, 0, 0], q: Quat = [0, 0, 0, 1]) {
      asm = addNode(asm, partNode(id, spec, pose(at, q)))
      return b
    },
    sub(id: string, inner: Assembly, at: Vec3 = [0, 0, 0], q: Quat = [0, 0, 0, 1]) {
      asm = addNode(asm, subAssemblyNode(id, inner, pose(at, q)))
      return b
    },
    /** Move `moving`'s node so its port meets `target`; throws if the parts do not fit. */
    snap(moving: Ref, target: Ref, kind: SnapKind, opts?: SnapOptions) {
      const m = ref(moving)
      const r = snapNode(asm, m, ref(target), kind, opts)
      if (!r.ok) throw new Error(`${name}: ${moving} → ${target}: ${r.issues.map((i) => i.message).join('; ')}`)
      asm = setPose(asm, m.node, r.pose)
      return b
    },
    join(a: Ref, c: Ref, behavior: Behavior, extra: Partial<Pick<Connection, 'fastener' | 'wire' | 'belt'>> = {}) {
      asm = connect(asm, { a: ref(a), b: ref(c), behavior, ...extra })
      return b
    },
    bolt(a: Ref, c: Ref, bolt: PartSpec, count = 1, spacingM?: number) {
      return b.join(a, c, 'fastened', { fastener: { bolt, count, spacingM } })
    },
    wire(a: Ref, c: Ref, awg?: number, lengthM?: number) {
      return b.join(a, c, 'wire', awg === undefined ? {} : { wire: { awg, lengthM: lengthM ?? 1 } })
    },
    expose(id: string, r: Ref) {
      const { node, port } = ref(r)
      asm = exposePort(asm, id, node, port)
      return b
    },
    /** Where a port is now, in the assembly frame. */
    where(r: Ref) {
      const rp = resolvePort(asm, ref(r))
      if (!rp) throw new Error(`${name}: no port ${r}`)
      return portFrame(rp.partPose, rp.port)
    },
  }
  return b
}

// Hardware.
const bolt14 = (lengthMm = 38) => hexBolt({ diameterMm: 6.35, lengthMm, torqueNm: 12 }) // 1/4-20 Grade 5
const bolt38 = (lengthMm = 64) => hexBolt({ diameterMm: 9.525, lengthMm, torqueNm: 40 }) // 3/8-16 Grade 5
const boltM8 = (lengthMm = 30) => hexBolt({ diameterMm: 8, lengthMm, torqueNm: 25 })

// ───────────────────────────── cargo rack ─────────────────────────────

/** Bolted 6061-T6 square-tube rack on four hardpoints: two rails, two cross bars. */
export function cargoRackBlueprint(): Assembly {
  const rail = squareTube({ sideMm: 25.4, wallMm: 1.65, lengthM: 1.2, material: 'al-6061-t6', holeMm: 6.35, holes: 4 })
  const bar = squareTube({ sideMm: 25.4, wallMm: 1.65, lengthM: 0.64, material: 'al-6061-t6', holeMm: 6.35, holes: 2 })
  const across = rot(Y, -90) // the bar's length runs along +Z
  const b = blueprint('cargo rack')
    .part('rail-left', rail, [0, 0, -0.3])
    .part('rail-right', rail, [0, 0, 0.3])
    .part('bar-front', bar, [0.58, 0.03, 0], across)
    .part('bar-rear', bar, [-0.58, 0.03, 0], across)
    .snap('bar-front.hole-1', 'rail-left.hole-4', 'coaxial-bolts')
    .snap('bar-rear.hole-1', 'rail-left.hole-1', 'coaxial-bolts')
  // A through-bolt spans both 1" tubes (50.8 mm) plus washers and nut: 2¾" (70 mm) bolts. The hardpoint
  // mounts span one tube and a 6 mm plate: 1¾" (45 mm).
  const through = bolt14(70)
  b.bolt('bar-front.hole-1', 'rail-left.hole-4', through)
    .bolt('bar-front.hole-2', 'rail-right.hole-4', through)
    .bolt('bar-rear.hole-1', 'rail-left.hole-1', through)
    .bolt('bar-rear.hole-2', 'rail-right.hole-1', through)
  for (const side of ['left', 'right'] as const)
    for (const h of [2, 3]) {
      const id = `mount-${side}-${h}`
      b.part(id, hardpoint({ widthMm: 50, thicknessMm: 6, holeMm: 6.35, material: 'steel-4130' }), [0, -0.05, side === 'left' ? -0.3 : 0.3])
        .snap(`${id}.hole`, `rail-${side}.hole-${h}`, 'coaxial-bolts')
        .bolt(`${id}.hole`, `rail-${side}.hole-${h}`, bolt14(45))
    }
  return b.assembly
}

// ───────────────────────────── wheel ─────────────────────────────

/**
 * A split-rim tundra wheel: 8.50-6 style tyre on two 6061 rim halves bolted through six 1/4" bolts,
 * with a 6204 ball bearing pressed into each half. Spin axis local X. Exposes both bearing bores and
 * the tread, so it mounts on an axle exactly like a single part would.
 */
export function wheelAssemblyBlueprint(): Assembly {
  const half = rimHalf({ diameterM: 0.152, widthM: 0.125, thicknessMm: 4, bearingOdMm: 47, bolts: 6, boltCircleM: 0.11, holeMm: 6.35, material: 'al-6061-t6' })
  const bearing = ballBearing({ boreMm: 20, odMm: 47, widthMm: 14 })
  const b = blueprint('tundra wheel')
    .part('rim-outer', half)
    .part('rim-inner', half, [0, 0, 0], rot(Y, 180))
    .part('tire', tire({ outerDiameterM: 0.74, widthM: 0.25, rimDiameterM: 0.152 }))
    .part('bearing-outer', bearing, [0.06, 0, 0])
    .part('bearing-inner', bearing, [-0.06, 0, 0])
    .snap('bearing-outer.outer', 'rim-outer.bearing-seat', 'concentric', { axialOffsetM: 0 })
    .snap('bearing-inner.outer', 'rim-inner.bearing-seat', 'concentric', { axialOffsetM: 0 })
    .join('rim-outer.mating-face', 'rim-inner.mating-face', 'fixed')
    .join('bearing-outer.outer', 'rim-outer.bearing-seat', 'fixed')
    .join('bearing-inner.outer', 'rim-inner.bearing-seat', 'fixed')
    .join('tire.bead-b', 'rim-outer.bead', 'fixed')
    .join('tire.bead-a', 'rim-inner.bead', 'fixed')
  for (let k = 1; k <= 6; k++) b.bolt(`rim-outer.bolt-${k}`, `rim-inner.bolt-${((7 - k) % 6) + 1}`, bolt14(25))
  return b.expose('bore-outer', 'bearing-outer.bore').expose('bore-inner', 'bearing-inner.bore').expose('tread', 'tire.tread').assembly
}

// ───────────────────────────── windsock mast ─────────────────────────────

/** A 6 m 4130 mast on a ground plate with four bolts, a bearing swivel on top and an 8 ft windsock. */
export function windsockMastBlueprint(): Assembly {
  const up = rot(Z, 90) // a tube's length runs up
  const b = blueprint('windsock mast')
    .part('base', hardpoint({ widthMm: 300, thicknessMm: 12, holeMm: 9.525, material: 'steel-4130' }))
    .part('mast', roundTube({ odMm: 50.8, wallMm: 2.1, lengthM: 6, material: 'steel-4130' }), [0, 3.1, 0], up)
    .snap('mast.end-a', 'base.face', 'flush')
    .bolt('mast.end-a', 'base.face', bolt38(), 4, 0.15)
    .part('swivel', ballBearing({ boreMm: 25, odMm: 52, widthMm: 15 }), [0, 6.1, 0], up)
    .snap('swivel.face-a', 'mast.end-b', 'flush')
    .join('swivel.face-a', 'mast.end-b', 'fixed')
    .part('sock', windsock({ lengthM: 2.44, throatDiameterM: 0.457 }), [0, 6.5, 0])
    .snap('sock.spindle', 'swivel.bore', 'concentric', { axialOffsetM: 0 })
    .join('sock.spindle', 'swivel.bore', 'hinge')
  return b.assembly
}

// ───────────────────────────── cargo winch ─────────────────────────────

export type WinchOptions = { readonly sledKg?: number; readonly slopeDeg?: number; readonly fuseA?: number }

/**
 * 12 V winch: battery → 250 A fuse → contactor switch → DC motor → 12:60 and 12:60 spur reduction
 * (25:1) → wire-rope drum hauling a cargo sled up a slope. On a base plate bolted to four hardpoints.
 */
export function cargoWinchBlueprint(opts: WinchOptions = {}): Assembly {
  const b = blueprint('cargo winch')
    .part('plate', sheetPlate({ widthM: 0.5, heightM: 0.4, thicknessMm: 8, material: 'al-6061-t6', holeMm: 9.525 }))
  for (let k = 1; k <= 4; k++)
    b.part(`hardpoint-${k}`, hardpoint({ widthMm: 50, thicknessMm: 8, holeMm: 9.525, material: 'steel-4130' }), [0, -0.05, 0])
      .snap(`hardpoint-${k}.hole`, `plate.hole-${k}`, 'coaxial-bolts')
      .bolt(`hardpoint-${k}.hole`, `plate.hole-${k}`, bolt38(38))
  b.part('motor', dcMotor({ kvRpmPerV: 420, armatureOhm: 0.03, maxCurrentA: 400, massKg: 6, shaftMm: 12.7 }), [-0.15, 0.1, -0.1])
    .snap('motor.mount', 'plate.top', 'flush')
    .bolt('motor.mount', 'plate.top', boltM8(), 2, 0.08)
    .part('pinion-1', spurGear({ teeth: 12, moduleMm: 2, faceWidthMm: 20, boreMm: 12.7, material: 'steel-4130' }))
    .snap('pinion-1.bore', 'motor.shaft', 'concentric', { axialOffsetM: 0 })
    .join('pinion-1.bore', 'motor.shaft', 'fixed')
  const p1 = b.where('pinion-1.teeth').position
  b.part('gear-1', spurGear({ teeth: 60, moduleMm: 2, faceWidthMm: 18, boreMm: 15.875, material: 'steel-4130' }), [p1[0], p1[1], p1[2] + 0.1])
    .snap('gear-1.teeth', 'pinion-1.teeth', 'gear-mesh')
    .join('pinion-1.teeth', 'gear-1.teeth', 'gear')
    .part('shaft-2', shaft({ diameterMm: 15.875, lengthM: 0.12, material: 'steel-4130' }))
    .snap('shaft-2.end-a', 'gear-1.bore', 'concentric', { axialOffsetM: 0 })
    .join('gear-1.bore', 'shaft-2.end-a', 'fixed')
    .part('pinion-2', spurGear({ teeth: 12, moduleMm: 2.5, faceWidthMm: 25, boreMm: 15.875, material: 'steel-4130' }))
    .snap('pinion-2.bore', 'shaft-2.end-b', 'concentric', { axialOffsetM: 0 })
    .join('pinion-2.bore', 'shaft-2.end-b', 'fixed')
  const p2 = b.where('pinion-2.teeth').position
  b.part('gear-2', spurGear({ teeth: 60, moduleMm: 2.5, faceWidthMm: 22, boreMm: 19.05, material: 'steel-4130' }), [p2[0], p2[1], p2[2] + 0.1])
    .snap('gear-2.teeth', 'pinion-2.teeth', 'gear-mesh')
    .join('pinion-2.teeth', 'gear-2.teeth', 'gear')
    .part('shaft-3', shaft({ diameterMm: 19.05, lengthM: 0.3, material: 'steel-4130' }))
    .snap('shaft-3.end-b', 'gear-2.bore', 'concentric', { axialOffsetM: 0 })
    .join('gear-2.bore', 'shaft-3.end-b', 'fixed')
    .part('drum', cableDrum({ radiusM: 0.04, widthMm: 100, boreMm: 19.05, cableDiameterMm: 6.35, cableLengthM: 30, material: 'steel-4130' }))
    .snap('drum.bore', 'shaft-3.mid', 'concentric', { axialOffsetM: 0 })
    .join('drum.bore', 'shaft-3.mid', 'fixed')
  // Pillow blocks on spacer plates hold the two lay shafts.
  for (const [id, bore, on] of [['block-2', 15.875, 'shaft-2.mid'], ['block-3', 19.05, 'shaft-3.end-a']] as const) {
    b.part(id, pillowBlock({ boreMm: bore }))
      .snap(`${id}.bore`, on, 'concentric', { axialOffsetM: 0 })
      .join(`${id}.bore`, on, 'hinge')
    const base = b.where(`${id}.base`).position
    const top = b.where('plate.top').position
    const spacerMm = (base[1] - top[1]) * 1000
    b.part(`${id}-spacer`, sheetPlate({ widthM: 0.06, heightM: 0.12, thicknessMm: spacerMm, material: 'al-6061-t6', holeMm: 9.525 }), [base[0], base[1] - spacerMm / 2000, base[2]])
      .snap(`${id}-spacer.bottom`, 'plate.top', 'flush')
      .bolt(`${id}.base`, `${id}-spacer.top`, bolt38(64), 2, 0.09)
      .bolt(`${id}-spacer.bottom`, 'plate.top', bolt38(64), 2, 0.09)
  }
  // The sled waits at the bottom of the slope on the end of the rope.
  b.part('sled', cargoSled({ massKg: opts.sledKg ?? 300, slopeDeg: opts.slopeDeg ?? 15, frictionCoeff: 0.3 }), [0, 0, 8])
    .join('drum.cable', 'sled.tow-eye', 'cable')
  // Electrics: battery, fuse and contactor sit on the plate.
  const onPlate = (id: string, spec: PartSpec, mount: string, at: Vec3) =>
    b.part(id, spec, at).snap(`${id}.${mount}` as Ref, 'plate.top', 'flush').join(`${id}.${mount}` as Ref, 'plate.top', 'fixed')
  onPlate('battery', battery({ chemistry: 'lead-acid', nominalV: 12, capacityAh: 70 }), 'base', [0.1, 0.1, -0.08])
  onPlate('fuse', fuse({ ratingA: opts.fuseA ?? 250 }), 'mount', [0.2, 0.1, 0.15])
  onPlate('switch', toggleSwitch({ ratingA: 300, on: false }), 'mount', [0.2, 0.1, 0.1])
  return b
    .wire('battery.pos', 'fuse.in', 2, 1.0)
    .wire('fuse.out', 'switch.in')
    .wire('switch.out', 'motor.pos', 2, 1.0)
    .wire('motor.neg', 'battery.neg', 2, 1.8)
    .assembly
}

// ───────────────────────────── cabin power and heating ─────────────────────────────

export type CabinOptions = {
  readonly heaterWireAwg?: number
  readonly heaterWireLengthM?: number
  readonly setpointC?: number
  readonly heaterOhms?: number
  readonly kp?: number
  readonly ki?: number
}

/**
 * A small insulated cabin (2 m inside, 140 mm mineral wool, 6 mm birch skins) powered by a 2.4 m
 * home-built wind charger on a 6 m tower: rotor → shaft in a pillow block → 24 V DC generator →
 * 15 m of 8 AWG → charge fuse → 200 Ah battery bank, with a diversion regulator on the tower. A thermistor feeds a PID controller that
 * time-proportions a relay to a 0.5 Ω heater; a switched 50 W halogen lamp lights the room.
 * The cabin is its own sub-assembly with exposed charge terminals.
 */
export function cabinPowerHeatingBlueprint(opts: CabinOptions = {}): Assembly {
  return blueprint('cabin power and heating')
    .sub('cabin', cabinBlueprint(opts), [0, 0, 0])
    .sub('tower', windTowerBlueprint(), [6, 0, 0])
    .wire('tower.gen-pos', 'cabin.charge-pos', 8, 15)
    .wire('tower.gen-neg', 'cabin.charge-neg', 8, 15)
    .assembly
}

/** The wind charger on its tower; exposes the generator's terminals. */
export function windTowerBlueprint(): Assembly {
  const up = rot(Z, 90)
  const b = blueprint('wind charger tower')
    .part('footing', hardpoint({ widthMm: 400, thicknessMm: 16, holeMm: 15.875, material: 'steel-4130' }))
    .part('mast', roundTube({ odMm: 76.2, wallMm: 3.05, lengthM: 6, material: 'steel-4130' }), [0, 3.1, 0], up)
    .snap('mast.end-a', 'footing.face', 'flush')
    .bolt('mast.end-a', 'footing.face', hexBolt({ diameterMm: 15.875, lengthMm: 76, torqueNm: 120 }), 4, 0.2)
    .part('nacelle', sheetPlate({ widthM: 0.7, heightM: 0.3, thicknessMm: 10, material: 'al-6061-t6', holeMm: 9.525 }), [0, 6.1, 0])
    .snap('nacelle.bottom', 'mast.end-b', 'flush')
    .bolt('nacelle.bottom', 'mast.end-b', bolt38(), 4, 0.06)
    .part('generator', dcGenerator({ kvRpmPerV: 13.6, armatureOhm: 0.15, maxCurrentA: 60, massKg: 18, shaftMm: 19.05 }), [-0.2, 6.3, 0])
    .snap('generator.mount', 'nacelle.top', 'flush')
    .bolt('generator.mount', 'nacelle.top', boltM8(), 4, 0.1)
    .part('shaft', shaft({ diameterMm: 19.05, lengthM: 0.4, material: 'steel-4130' }))
    .snap('shaft.end-a', 'generator.shaft', 'concentric', { axialOffsetM: 0 })
    .join('shaft.end-a', 'generator.shaft', 'fixed')
    .part('block', pillowBlock({ boreMm: 19.05 }))
    .snap('block.bore', 'shaft.mid', 'concentric', { axialOffsetM: 0 })
    .join('block.bore', 'shaft.mid', 'hinge')
  const base = b.where('block.base').position
  const top = b.where('nacelle.top').position
  const spacerMm = (base[1] - top[1]) * 1000
  return b
    .part('spacer', sheetPlate({ widthM: 0.08, heightM: 0.15, thicknessMm: spacerMm, material: 'al-6061-t6', holeMm: 9.525 }), [base[0], base[1] - 0.02, base[2]])
    .snap('spacer.bottom', 'nacelle.top', 'flush')
    .bolt('block.base', 'spacer.top', bolt38(64), 2, 0.11)
    .bolt('spacer.bottom', 'nacelle.top', bolt38(64), 2, 0.11)
    .part('regulator', shuntRegulator({ setV: 28.2, maxA: 60, nominalV: 24 }), [0.25, 6.3, 0.08])
    .snap('regulator.mount', 'nacelle.top', 'flush')
    .join('regulator.mount', 'nacelle.top', 'fixed')
    .wire('generator.pos', 'regulator.pos', 10, 0.5)
    .wire('generator.neg', 'regulator.neg', 10, 0.5)
    .part('rotor', windRotor({ radiusM: 1.2, blades: 3, boreMm: 19.05 }))
    .snap('rotor.hub', 'shaft.end-b', 'concentric', { axialOffsetM: 0 })
    .join('rotor.hub', 'shaft.end-b', 'fixed')
    .expose('gen-pos', 'generator.pos')
    .expose('gen-neg', 'generator.neg')
    .assembly
}

/** The cabin alone: envelope, air, battery bank, thermostat, heater and lamp. */
export function cabinBlueprint(opts: CabinOptions = {}): Assembly {
  const W = 2, Hh = 2
  const panel = (w: number, h: number) => insulatedPanel({ widthM: w, heightM: h, skinMm: 6, coreMm: 140, skin: 'birch-ply', core: 'mineral-wool' })
  const t = 0.152
  const standUp = rot(X, -90) // panel's height runs up, its outside faces −Z
  const b = blueprint('cabin')
    .part('pier', hardpoint({ widthMm: 400, thicknessMm: 20, holeMm: 15.875, material: 'steel-4130' }), [0, -0.02, 0])
    .part('floor', panel(W, W), [0, 0.1, 0], rot(X, 180))
    .snap('floor.outside', 'pier.face', 'flush')
    .bolt('pier.face', 'floor.outside', hexBolt({ diameterMm: 12.7, lengthMm: 200, torqueNm: 60 }), 4, 0.3)
    .part('air', airSpace({ volumeM3: W * W * Hh, airChangesPerHour: 0.3 }), [0, t + Hh / 2, 0])
  const floorTop = b.where('floor.inside').position[1]
  const walls: [string, Quat, Vec3][] = [
    ['wall-south', standUp, [0, floorTop + Hh / 2, -(W / 2 - t / 2)]],
    ['wall-north', quatMul(rot(Y, 180), standUp), [0, floorTop + Hh / 2, W / 2 - t / 2]],
    ['wall-east', quatMul(rot(Y, -90), standUp), [W / 2 - t / 2, floorTop + Hh / 2, 0]],
    ['wall-west', quatMul(rot(Y, 90), standUp), [-(W / 2 - t / 2), floorTop + Hh / 2, 0]],
  ]
  for (const [id, q, at] of walls) b.part(id, panel(W - 0.01, Hh), at, q).snap(`${id}.base`, 'floor.inside', 'flush').join(`${id}.base`, 'floor.inside', 'fixed')
  const wallTop = b.where('wall-south.top').position[1]
  b.part('ceiling', panel(W, W), [0, wallTop + t / 2 + 0.01, 0])
    .snap('ceiling.inside', 'wall-south.top', 'flush')
  for (const [id] of walls) b.join(`${id}.top`, 'ceiling.inside', 'fixed')
  // The roof sheet lies on the ceiling panel, screwed down along both eaves and through the middle.
  const roofScrews = { bolt: hexBolt({ diameterMm: 6.35, lengthMm: 25, torqueNm: 5 }), count: 6, spacingM: 0.4 }
  b.part('roof', corrugatedSheet({ widthM: 2.4, lengthM: 2.4, thicknessMm: 0.48, material: 'steel-4130' }), [0, wallTop + 0.3, 0])
    .snap('roof.bottom', 'ceiling.outside', 'flush')
    .join('roof.hole-a', 'ceiling.outside', 'fastened', { fastener: roofScrews })
    .join('roof.hole-b', 'ceiling.outside', 'fastened', { fastener: roofScrews })
    .join('roof.bottom', 'ceiling.outside', 'fastened', { fastener: roofScrews })
  for (const id of ['floor', 'ceiling', ...walls.map((w) => w[0])]) b.join(`${id}.inside` as Ref, 'air.envelope', 'fixed')

  // Interior equipment on the floor, in the cabin's air.
  const inside = (id: string, spec: PartSpec, mount: string, x: number, z: number) =>
    b.part(id, spec, [x, floorTop + 0.3, z])
      .snap(`${id}.${mount}` as Ref, 'floor.inside', 'flush')
      .join(`${id}.${mount}` as Ref, 'floor.inside', 'fixed')
      .join(`${id}.${mount}` as Ref, 'air.interior', 'fixed')
  inside('battery', battery({ chemistry: 'lead-acid', nominalV: 24, capacityAh: 200 }), 'base', -0.5, -0.5)
  inside('charge-fuse', fuse({ ratingA: 60 }), 'mount', -0.2, -0.8)
  inside('heater-fuse', fuse({ ratingA: 60 }), 'mount', 0, -0.8)
  inside('lamp-fuse', fuse({ ratingA: 10 }), 'mount', 0.2, -0.8)
  inside('controls-fuse', fuse({ ratingA: 2 }), 'mount', 0.4, -0.8)
  inside('heater-relay', relay({ ratingA: 60, cycleS: 60, failSafe: 'open' }), 'mount', 0.3, -0.5)
  inside('heater', electricHeater({ ohms: opts.heaterOhms ?? 0.5, nominalV: 24 }), 'mount', 0.6, 0.3)
  inside('lamp-switch', toggleSwitch({ ratingA: 10, on: true }), 'mount', 0.5, -0.8)
  inside('lamp', halogenLamp({ watts: 50, nominalV: 24 }), 'mount', 0, 0.6)
  inside('thermistor', thermistor({ nominalV: 24 }), 'mount', -0.6, 0.6)
  inside('thermostat', pidController({ setpoint: opts.setpointC ?? 15, kp: opts.kp ?? 0.15, ki: opts.ki ?? 5e-5, kd: 0, outMin: 0, outMax: 1, nominalV: 24 }), 'mount', -0.3, 0.6)
  const awg = opts.heaterWireAwg ?? 6
  const len = opts.heaterWireLengthM ?? 2
  return b
    // Charging.
    .wire('charge-fuse.out', 'battery.pos')
    // Heater circuit.
    .wire('battery.pos', 'heater-fuse.in')
    .wire('heater-fuse.out', 'heater-relay.in')
    .wire('heater-relay.out', 'heater.in', awg, len)
    .wire('heater.out', 'battery.neg', awg, len)
    // Lamp.
    .wire('battery.pos', 'lamp-fuse.in')
    .wire('lamp-fuse.out', 'lamp-switch.in')
    .wire('lamp-switch.out', 'lamp.in', 14, 2)
    .wire('lamp.out', 'battery.neg', 14, 2)
    // Thermostat electronics.
    .wire('battery.pos', 'controls-fuse.in')
    .wire('controls-fuse.out', 'thermostat.pos', 18, 1)
    .wire('controls-fuse.out', 'thermistor.pos', 18, 1)
    .wire('thermostat.neg', 'battery.neg', 18, 1)
    .wire('thermistor.neg', 'battery.neg', 18, 1)
    .join('thermistor.out', 'thermostat.pv', 'signal')
    .join('thermostat.out', 'heater-relay.command', 'signal')
    .expose('charge-pos', 'charge-fuse.in')
    .expose('charge-neg', 'battery.neg')
    .assembly
}

// ───────────────────────────── wood-stove shelter ─────────────────────────────

/**
 * A 3 m timber-frame shelter: four 4×4 Sitka spruce posts on ground plates, two 2×6 beams, 2×6
 * edge joists and a mid-span purlin under a 24-gauge corrugated steel roof, birch-ply walls, and a
 * cast-iron wood stove inside. The roof carries an ordinary wet lowland snowfall (about 1.7 kPa).
 */
export function woodStoveShelterBlueprint(opts: { fuelKg?: number; burnRateKgPerHr?: number } = {}): Assembly {
  const S = 3, H = 2.2, half = S / 2
  const up = rot(Z, 90) // post length up; its local +Y (top) faces −X
  const b = blueprint('wood-stove shelter')
  const corners: [string, number, number][] = [['sw', -half, -half], ['se', half, -half], ['ne', half, half], ['nw', -half, half]]
  for (const [c, x, z] of corners) {
    b.part(`plate-${c}`, hardpoint({ widthMm: 150, thicknessMm: 6, holeMm: 12.7, material: 'steel-4130' }), [x, -0.003, z])
      .part(`post-${c}`, lumber({ widthMm: 89, depthMm: 89, lengthM: H, material: 'sitka-spruce', holeMm: 12.7 }), [x, H / 2 + 0.01, z], up)
      .snap(`post-${c}.end-a`, `plate-${c}.face`, 'flush')
      .bolt(`post-${c}.end-a`, `plate-${c}.face`, hexBolt({ diameterMm: 12.7, lengthMm: 150, torqueNm: 50 }), 2, 0.06)
  }
  const top = b.where('post-sw.end-b').position[1]
  for (const [id, z] of [['beam-south', -half], ['beam-north', half]] as const) {
    b.part(id, lumber({ widthMm: 38, depthMm: 140, lengthM: S + 0.4, material: 'sitka-spruce', holeMm: 12.7 }), [0, top + 0.1, z])
      .snap(`${id}.bottom`, `post-${z < 0 ? 'sw' : 'nw'}.end-b`, 'flush')
    for (const c of z < 0 ? ['sw', 'se'] : ['nw', 'ne']) b.bolt(`post-${c}.end-b`, `${id}.bottom`, hexBolt({ diameterMm: 12.7, lengthMm: 200, torqueNm: 50 }), 2, 0.05)
  }
  const roofY = b.where('beam-south.top').position[1]
  // Roof framing flush with the beam tops: a 2×6 edge joist over each side wall, hung between the
  // beams, and a 2×6 purlin across mid-span between the joists. Each side is roofed in two sheets
  // that meet over the purlin, so every sheet spans 1.5 m from a beam to the purlin.
  const framing = lumber({ widthMm: 38, depthMm: 140, lengthM: S - 0.038, material: 'sitka-spruce', holeMm: 12.7 })
  const hanger = bolt38(150)
  const frameY = roofY - 0.07
  for (const [id, x] of [['joist-west', -half], ['joist-east', half]] as const)
    b.part(id, framing, [x, frameY, 0], rot(Y, -90)) // its length runs north
      .snap(`${id}.end-a`, 'beam-south.side-b', 'flush')
      .bolt(`${id}.end-a`, 'beam-south.side-b', hanger, 4, 0.1)
      .bolt(`${id}.end-b`, 'beam-north.side-a', hanger, 4, 0.1)
  b.part('purlin', framing, [0, frameY, 0])
    .snap('purlin.end-a', 'joist-west.side-a', 'flush')
    .bolt('purlin.end-a', 'joist-west.side-a', hanger, 4, 0.1)
    .bolt('purlin.end-b', 'joist-east.side-b', hanger, 4, 0.1)
  const roofScrew = hexBolt({ diameterMm: 6.35, lengthMm: 64, torqueNm: 5 })
  const sheetL = (S + 0.2) / 2
  const sheets: [string, number, number, Ref, Ref][] = [
    ['roof-sw', -0.8, -sheetL / 2, 'beam-south.top', 'purlin.top'],
    ['roof-se', 0.8, -sheetL / 2, 'beam-south.top', 'purlin.top'],
    ['roof-nw', -0.8, sheetL / 2, 'purlin.top', 'beam-north.top'],
    ['roof-ne', 0.8, sheetL / 2, 'purlin.top', 'beam-north.top'],
  ]
  for (const [id, x, z, south, north] of sheets) // each sheet's length runs north
    b.part(id, corrugatedSheet({ widthM: 1.6, lengthM: sheetL, thicknessMm: 0.61, material: 'steel-4130' }), [x, roofY + 0.05, z], rot(Y, -90))
      .snap(`${id}.bottom`, 'beam-south.top', 'flush')
      .bolt(`${id}.hole-a`, south, roofScrew, 4, 0.4)
      .bolt(`${id}.hole-b`, north, roofScrew, 4, 0.4)
  // Ply walls between the posts, screwed to the posts' faces.
  const wallW = S - 0.089
  const ply = sheetPlate({ widthM: wallW, heightM: H, thicknessMm: 12, material: 'birch-ply', holeMm: 6.35 })
  const walls: [string, Quat, Vec3, string, string][] = [
    ['wall-south', rot(X, -90), [0, H / 2, -half], 'post-sw', 'post-se'],
    ['wall-north', rot(X, -90), [0, H / 2, half], 'post-nw', 'post-ne'],
    ['wall-east', quatMul(rot(Y, 90), rot(X, -90)), [half, H / 2, 0], 'post-ne', 'post-se'],
    ['wall-west', quatMul(rot(Y, 90), rot(X, -90)), [-half, H / 2, 0], 'post-nw', 'post-sw'],
  ]
  b.part('air', airSpace({ volumeM3: S * S * H, airChangesPerHour: 1.0 }), [0, H / 2, 0])
  for (const [id, q, at, pa, pb] of walls) {
    b.part(id, ply, at, q)
    // Edge-a faces −X locally: pick each post's side face that looks back at it.
    const ea = b.where(`${id}.edge-a`), eb = b.where(`${id}.edge-b`)
    // The post face that looks most squarely back at a wall edge.
    const faceToward = (post: string, n: Vec3) => {
      const faces = ['top', 'bottom', 'side-a', 'side-b'].map((f) => `${post}.${f}` as Ref)
      const facing = (r: Ref) => {
        const m = b.where(r).normal
        return m[0] * n[0] + m[1] * n[1] + m[2] * n[2]
      }
      return faces.reduce((best, f) => (facing(f) < facing(best) ? f : best))
    }
    const [postA, postB] = Math.abs(ea.position[0] - b.where(`${pa}.end-a` as Ref).position[0]) + Math.abs(ea.position[2] - b.where(`${pa}.end-a` as Ref).position[2]) <
      Math.abs(ea.position[0] - b.where(`${pb}.end-a` as Ref).position[0]) + Math.abs(ea.position[2] - b.where(`${pb}.end-a` as Ref).position[2]) ? [pa, pb] : [pb, pa]
    b.join(`${id}.edge-a`, faceToward(postA, ea.normal), 'fixed')
      .join(`${id}.edge-b`, faceToward(postB, eb.normal), 'fixed')
      .join(`${id}.top`, 'air.envelope', 'fixed')
  }
  for (const [id] of sheets) b.join(`${id}.bottom` as Ref, 'air.envelope', 'fixed')
  return b
    .part('hearth', hardpoint({ widthMm: 600, thicknessMm: 10, holeMm: 12.7, material: 'steel-4130' }), [0, 0.005, 0])
    .part('stove', woodStove({ fuelKg: opts.fuelKg ?? 12, burnRateKgPerHr: opts.burnRateKgPerHr ?? 2.5, lit: true }), [0, 0.4, 0])
    .snap('stove.base', 'hearth.face', 'flush')
    .join('stove.base', 'hearth.face', 'fixed')
    .join('stove.base', 'air.interior', 'fixed')
    .assembly
}
