// Parts-built four-stroke engines. An engine is found, not declared: each crankcase in a compiled
// assembly is followed seat by seat (main bearing → crankshaft → rods → pistons, decks → barrels →
// heads → plugs and carburettors, cam bore, magneto pad, flywheel journal). Nothing here refuses to
// run. Whatever is fitted turns over on the starter and does what its dimensions make it do: a
// piston too tall for its deck strikes the head, a tight one heats and seizes, a loose one blows
// by, a wide plug gap or a flooded carburettor cranks without catching, a light flywheel stalls
// between compressions, and a cylinder with nothing in it simply turns over free.
//
// Each cylinder's gas pressure is followed through its four strokes from the slider-crank volume
// (polytropic compression and expansion, n = 1.3) and turned into crank torque, p·A·dx/dθ,
// averaged over the angle each step sweeps. Thermodynamics after Heywood, Internal Combustion
// Engine Fundamentals (1988): real indicated efficiency as a share of the air-standard Otto cycle
// (ch. 5), volumetric efficiency falling with the inlet Mach index (ch. 7), friction mean
// effective pressure fmep = 0.97 + 0.15 N + 0.05 N² bar with N in thousands of rpm (ch. 13), and
// the MBT spark advance rising with speed (ch. 9).

import { barrelHeightM, type PartType, pistonCrownM, type Port } from './catalog'
import type { CompiledAssembly, FlatPart } from './compile'
import { worldPort } from './compile'
import {
  add,
  angleBetween,
  clamp,
  cross,
  dot,
  length,
  normalize,
  type Pose,
  quatFromAxisAngle,
  quatFromTo,
  quatMul,
  quatNormalize,
  reject,
  rotate,
  scale,
  sub,
  type Vec3,
} from './math'
import { airDensity, type ShaftLoad } from './mechanical'
import type { Env, MachineModel } from './model'
import { addHeat, type EngineRun, fail, type MachineState } from './state'

// ───────────────────────────── assembly ─────────────────────────────

export type EngineCylinder = {
  /** 1-based, as stamped on the crankcase decks. */
  readonly index: number
  readonly barrel?: string
  readonly head?: string
  readonly rod?: string
  readonly piston?: string
  readonly plug?: string
  readonly carburettor?: string
  /** A rod on its pin and a piston on the rod: they move with the crank. */
  readonly moves: boolean
  /** ...and the piston runs in a barrel under a head, so it traps a charge. */
  readonly compresses: boolean
  /** Its crankpin at top dead centre, assembly frame. */
  readonly pin: Vec3
  readonly boreMm: number
  readonly pistonMm: number
  /** Bore less piston, mm. Negative: the piston is bigger than its bore. */
  readonly clearanceMm: number
  readonly rodMm: number
  readonly sweptCc: number
  /** Volume above the piston at top dead centre: chamber plus any deck gap. */
  readonly clearanceCc: number
  readonly compressionRatio: number
  /** Crown to head face at top dead centre, mm. Negative: the crown would be in the head. */
  readonly deckClearanceMm: number
  /** How far either side of top dead centre the crown would be in the head, rad (0: it clears). */
  readonly strikeRad: number
  /** Crank angle past TDC where a rod shorter than the crank throw geometrically locks (0: it clears). */
  readonly bindRad: number
  readonly chamberCc: number
  readonly valveMm: number
  readonly gapMm: number
  readonly venturiMm: number
  readonly airFuelRatio: number
}

export type Engine = {
  readonly crankcase: string
  readonly crank?: string
  readonly flywheel?: string
  readonly camshaft?: string
  readonly magneto?: string
  readonly cylinders: readonly EngineCylinder[]
  /** What is not fitted, or does not sit on its seat. Notes for the mechanic; nothing is refused. */
  readonly issues: readonly string[]
  /** Crank axis (unit) and its point under the main bearing, assembly frame. */
  readonly axis: Vec3
  readonly origin: Vec3
  /** Cylinder direction (unit), assembly frame. */
  readonly up: Vec3
  /** Poses at top dead centre of the parts crankMotion moves. */
  readonly rest: ReadonlyMap<string, Pose>
  readonly strokeMm: number
  readonly displacementCc: number
  readonly liftMm: number
  readonly durationDeg: number
  readonly advanceDeg: number
  readonly governorRpm: number
}

/** Seated parts must sit on their seat within this, m, and line up within the angle. */
const SEAT_TOLERANCE_M = 0.0005
const SEAT_TILT_RAD = (0.5 * Math.PI) / 180

const NAMES: Partial<Record<PartType, string>> = {
  'engine-flywheel': 'flywheel',
  'connecting-rod': 'connecting rod',
  'cylinder-barrel': 'cylinder barrel',
  'cylinder-head': 'cylinder head',
  'spark-plug': 'spark plug',
}
const named = (type: PartType) => NAMES[type] ?? type.replaceAll('-', ' ')
const mm = (m: number) => (m * 1000).toFixed(m * 1000 < 1 ? 2 : 1)
const param = (p: FlatPart | undefined, key: string) => (p ? Number(p.spec.params[key]) : NaN)
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** Pose that puts a port's frame exactly onto a target frame (position, normal and tangent). */
function alignPort(target: { position: Vec3; normal: Vec3; tangent: Vec3 }, port: Port): Pose {
  const n = normalize(target.normal)
  const swing = quatFromTo(port.normal, n)
  const t = rotate(swing, port.tangent)
  const twist = Math.atan2(dot(n, cross(t, target.tangent)), dot(t, target.tangent))
  const quaternion = quatNormalize(quatMul(quatFromAxisAngle(n, twist), swing))
  return { position: sub(target.position, rotate(quaternion, port.position)), quaternion }
}

/** Faces meet face to face; journals, bores and mounts run coaxial. */
const facing = (a: Port, b: Port) => a.kind === 'face' && b.kind === 'face'

/**
 * The pose that puts a part's `seat` port exactly on a host seat. Faces meet face to face
 * (opposite normals); journals, bores and mounts run coaxial (one normal). The tangents agree, so
 * a crankshaft lands at top dead centre and a rod points up its cylinder.
 */
export function fitOffset(seat: { port: Port; position: Vec3; normal: Vec3; tangent: Vec3 }, partSeat: Port): Pose {
  return alignPort({ ...seat, normal: facing(seat.port, partSeat) ? scale(seat.normal, -1) : seat.normal }, partSeat)
}

/** The reverse: the pose that brings a host's seat onto a part already standing on the bench. */
export function hostOffset(part: { port: Port; position: Vec3; normal: Vec3; tangent: Vec3 }, hostSeat: Port): Pose {
  return alignPort({ ...part, normal: facing(part.port, hostSeat) ? scale(part.normal, -1) : part.normal }, hostSeat)
}

/** Every crankcase in the assembly, with what is fitted to it. */
export function findEngines(c: CompiledAssembly): Engine[] {
  // Structural joins at each port, both ways round.
  const joined = new Map<string, { part: string; port: string }[]>()
  for (const j of c.connections) {
    if (!['fixed', 'fastened', 'hinge', 'slider'].includes(j.behavior)) continue
    for (const [mine, other] of [
      [j.a, j.b],
      [j.b, j.a],
    ]) {
      const k = `${mine.part}:${mine.port}`
      joined.set(k, [...(joined.get(k) ?? []), other])
    }
  }
  const cases = c.parts.filter((p) => p.spec.type === 'crankcase')
  return cases.map((p) => inspect(c, p, joined, cases.length > 1 ? `${p.path}: ` : ''))
}

/** Crank angle past TDC where a connecting rod shorter than or equal to the crank throw locks (0: clears 90°). */
function bindAngle(r: number, L: number) {
  if (!Number.isFinite(r) || !Number.isFinite(L) || r <= 0 || L > r) return 0
  return Math.asin(clamp(Math.max(0, L - 1e-4) / r, 0, 1))
}

/** Crank angle either side of TDC over which a crown `deckM` too tall stays in the head. */
function strikeAngle(r: number, L: number, deckM: number) {
  if (deckM >= 0) return 0
  // Wrist height x(θ) = r·cos θ + √(L² − r²·sin² θ) falls from r + L at TDC to L − r at BDC.
  const reach = r + L + deckM
  const bind = bindAngle(r, L)
  if (bind === 0 && reach <= L - r) return Math.PI
  let lo = 0
  let hi = bind > 0 ? bind : Math.PI
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2
    const s = Math.sin(mid)
    if (r * Math.cos(mid) + Math.sqrt(Math.max(0, L * L - r * r * s * s)) > reach) lo = mid
    else hi = mid
  }
  return lo
}

function inspect(
  c: CompiledAssembly,
  block: FlatPart,
  joined: ReadonlyMap<string, readonly { part: string; port: string }[]>,
  prefix: string,
): Engine {
  const issues: string[] = []
  const rest = new Map<string, Pose>()
  const note = (text: string) => issues.push(prefix + text)

  // The part seated on a host's port, if it is the right part and sits true.
  function seated(host: FlatPart, portId: string, where: string): FlatPart | undefined {
    const seat = worldPort(host, portId)
    const want = seat.port.fits!
    const ends = joined.get(`${host.path}:${portId}`) ?? []
    const end = ends.find((e) => c.byPath.get(e.part)!.spec.type === want)
    if (!end) {
      const other = ends[0] && c.byPath.get(ends[0].part)
      if (other) note(`${cap(where)} takes a ${named(want)}, not a ${named(other.spec.type)}.`)
      return
    }
    const part = c.byPath.get(end.part)!
    if (end.port !== 'seat') {
      note(`The ${named(want)} at ${where} is joined by its ${end.port}, not its seat.`)
      return
    }
    const mine = worldPort(part, 'seat')
    const off = length(sub(mine.position, seat.position))
    const tilt = angleBetween(mine.normal, facing(seat.port, mine.port) ? scale(seat.normal, -1) : seat.normal)
    if (off > SEAT_TOLERANCE_M) note(`The ${named(want)} sits ${mm(off)} mm off ${where}.`)
    else if (tilt > SEAT_TILT_RAD) note(`The ${named(want)} at ${where} is ${((tilt * 180) / Math.PI).toFixed(1)}° out of line.`)
    else return part
  }

  const n = Number(block.spec.params.cylinders)
  const axis = normalize(rotate(block.pose.quaternion, [1, 0, 0]))
  const up = normalize(rotate(block.pose.quaternion, [0, 1, 0]))
  const origin = worldPort(block, 'main').position

  const crank = seated(block, 'main', 'the main bearing')
  if (!crank) note('No crankshaft in the main bearing.')
  const throws = param(crank, 'throws')
  const flywheel = crank && seated(crank, 'rear', 'the crank’s rear journal')
  if (crank && !flywheel) note('No flywheel on the crank.')
  const camshaft = seated(block, 'cam', 'the cam bore')
  if (!camshaft) note('No camshaft: the valves stay shut.')
  const magneto = seated(block, 'ignition', 'the magneto pad')
  if (!magneto) note('No magneto: nothing fires the plugs.')
  for (const p of [crank, flywheel, camshaft]) if (p) rest.set(p.path, p.pose)

  const strokeMm = param(crank, 'strokeMm')
  const r = (strokeMm / 2) * 1e-3
  const cylinders: EngineCylinder[] = []
  for (let i = 1; i <= n; i++) {
    const barrel = seated(block, `deck-${i}`, `deck ${i}`)
    if (!barrel) note(`Cylinder ${i} has no barrel.`)
    const head = barrel && seated(barrel, 'head', `the top of barrel ${i}`)
    if (barrel && !head) note(`Cylinder ${i} has no head.`)
    const plug = head && seated(head, 'spark', `head ${i}`)
    if (head && !plug) note(`Cylinder ${i} has no spark plug.`)
    const carburettor = head && seated(head, 'intake', `the intake of head ${i}`)
    if (head && !carburettor) note(`Cylinder ${i} has no carburettor.`)
    const hasPin = crank !== undefined && i <= throws
    if (crank && !hasPin) note(`The crankshaft has no throw for cylinder ${i}.`)
    const rod = hasPin ? seated(crank, `pin-${i}`, `crank pin ${i}`) : undefined
    if (hasPin && !rod) note(`Crank pin ${i} has no connecting rod.`)
    const piston = rod && seated(rod, 'wrist', `the wrist of rod ${i}`)
    if (rod && !piston) note(`Cylinder ${i} has no piston.`)
    for (const p of [rod, piston]) if (p) rest.set(p.path, p.pose)

    const boreMm = param(barrel, 'boreMm')
    const pistonMm = param(piston, 'diameterMm')
    const rodMm = param(rod, 'lengthMm')
    const area = (Math.PI / 4) * (boreMm * 1e-3) ** 2
    let inBore = false
    let deck = NaN
    if (piston && barrel) {
      // The piston has to run up the barrel's bore to trap anything.
      const base = worldPort(barrel, 'seat').position
      const bore = normalize(rotate(barrel.pose.quaternion, [0, 1, 0]))
      const off = length(reject(sub(worldPort(piston, 'seat').position, base), bore))
      inBore = off <= 0.0003
      if (!inBore) note(`Piston ${i} runs ${mm(off)} mm off the bore of barrel ${i}.`)
      const face = dot(sub(base, origin), up) + barrelHeightM(boreMm)
      deck = face - (r + rodMm * 1e-3 + pistonCrownM(pistonMm))
    }
    const compresses = inBore && head !== undefined
    const chamberCc = param(head, 'chamberCc')
    const sweptCc = area * strokeMm * 1e-3 * 1e6
    const clearanceCc = chamberCc + area * Math.max(0, deck) * 1e6
    cylinders.push({
      index: i,
      barrel: barrel?.path,
      head: head?.path,
      rod: rod?.path,
      piston: piston?.path,
      plug: plug?.path,
      carburettor: carburettor?.path,
      moves: piston !== undefined,
      compresses,
      pin: hasPin ? worldPort(crank, `pin-${i}`).position : origin,
      boreMm,
      pistonMm,
      clearanceMm: boreMm - pistonMm,
      rodMm,
      sweptCc,
      clearanceCc,
      compressionRatio: (sweptCc + clearanceCc) / clearanceCc,
      deckClearanceMm: deck * 1000,
      strikeRad: compresses ? strikeAngle(r, rodMm * 1e-3, deck) : 0,
      bindRad: rod !== undefined && Number.isFinite(rodMm) ? bindAngle(r, rodMm * 1e-3) : 0,
      chamberCc,
      valveMm: param(head, 'valveMm'),
      gapMm: param(plug, 'gapMm'),
      venturiMm: param(carburettor, 'venturiMm'),
      airFuelRatio: param(carburettor, 'airFuelRatio'),
    })
  }
  return {
    crankcase: block.path,
    crank: crank?.path,
    flywheel: flywheel?.path,
    camshaft: camshaft?.path,
    magneto: magneto?.path,
    cylinders,
    issues,
    axis,
    origin,
    up,
    rest,
    strokeMm,
    displacementCc: cylinders.reduce((sum, cyl) => sum + (cyl.compresses ? cyl.sweptCc : 0), 0),
    liftMm: param(camshaft, 'liftMm'),
    durationDeg: param(camshaft, 'durationDeg'),
    advanceDeg: param(magneto, 'advanceDeg'),
    governorRpm: param(magneto, 'governorRpm'),
  }
}

// ───────────────────────────── the four-stroke cycle ─────────────────────────────

const P_ATM = 101325
const POLYTROPIC = 1.3
/** Lower heating value of petrol, J/kg, and its density, kg/L. */
const PETROL_LHV = 43.5e6
const PETROL_DENSITY = 0.74
const STOICHIOMETRIC = 14.7
/** Sea-level standard air the carburettor jets are set for, kg/m³. */
const SEA_LEVEL_RHO = 1.225
const SPEED_OF_SOUND = 343
/** The magneto has to turn this fast to spark. */
const FIRING_RPM = 250
/** Below this the cam's compression release holds an exhaust valve off its seat. */
const RELEASE_RPM = 800
/** An electric-start set that drops below this is cranked again. */
const AUTO_START_RPM = 600
/** Real indicated work as a share of the air-standard Otto cycle's. */
const INDICATED = 0.66
/** Heat lost to the walls between compression and expansion, as a share of the charge's. */
const WALL_LOSS = 0.08
const GOVERNOR_LAG_S = 0.08
const READOUT_LAG_S = 0.3

/** Friction mean effective pressure of a small SI engine, Pa. */
const frictionMep = (rpm: number) => {
  const k = rpm / 1000
  return 1e5 * (0.97 + 0.15 * k + 0.05 * k * k)
}

/** The bench brake takes up through a centrifugal clutch between 1,000 and 2,000 rpm. */
const clutch = (rpm: number) => clamp((rpm - 1000) / 1000, 0, 1)

/** Volumetric fill from cam timing: long-duration cams breathe best at higher speeds. */
function camFill(rpm: number, durationDeg: number) {
  const peak = 3000 * (durationDeg / 240) ** 2
  return clamp(0.9 - 0.22 * ((rpm - peak) / peak) ** 2, 0.45, 0.9)
}

/**
 * Breathing through the narrowest of the carburettor venturi, the valve and its curtain (π·d·lift):
 * the inlet Mach index of the peak intake flow, and the choke it brings on above about 0.55.
 */
function breathing(rpm: number, cyl: EngineCylinder, liftMm: number, durationDeg: number) {
  const valve = Math.min((Math.PI / 4) * (cyl.valveMm * 1e-3) ** 2, Math.PI * cyl.valveMm * 1e-3 * liftMm * 1e-3)
  const venturi = cyl.carburettor ? (Math.PI / 4) * (cyl.venturiMm * 1e-3) ** 2 : Infinity
  const throat = 0.85 * Math.min(venturi, valve)
  const mean = (cyl.sweptCc * 1e-6 * rpm) / 120 / throat
  const mach = (mean * (720 / durationDeg) * 1.6) / SPEED_OF_SOUND
  return 1 / Math.sqrt(1 + (mach / 0.55) ** 4)
}

/** Best-torque spark advance, degrees before TDC, and the magneto's centrifugal advance curve. */
const mbtAdvance = (rpm: number) => 10 + 20 * Math.min(1, rpm / 3600)
const sparkAdvance = (advanceDeg: number, rpm: number) => advanceDeg * (0.45 + 0.55 * Math.min(1, rpm / 3000))

/** How much of the ideal work a spark at this timing gets; over-advance at high compression knocks. */
function timing(advanceDeg: number, rpm: number, compressionRatio: number) {
  const off = sparkAdvance(advanceDeg, rpm) - mbtAdvance(rpm)
  const knock = compressionRatio > 10.5 && off > 0 ? 0.02 * off * (compressionRatio - 10.5) : 0
  return clamp(1 - 0.00035 * off * off - knock, 0.3, 1)
}

/** Strokes a plug gap fails to spark: weak below about 0.4 mm, blown out above about 1 mm. */
const gapMisfire = (gapMm: number) =>
  gapMm < 0.42 ? clamp((0.42 - gapMm) / 0.14, 0, 1) : gapMm > 1.02 ? clamp((gapMm - 1.02) / 0.2, 0, 1) : 0

/** Strokes a mixture fails to light: flooded below about 10:1, too lean above about 18:1. */
const mixtureMisfire = (afr: number) => 1 - clamp((afr - 9.6) / 1.2, 0, 1) * clamp((18.6 - afr) / 1.2, 0, 1)

/** Share of the charge that blows past the rings, from the piston clearance, mm. */
const blowby = (clearanceMm: number) => clamp((clearanceMm - 0.06) / 0.45, 0, 0.85)

/** Clearance with the piston grown into a hot barrel: aluminium outgrows the iron liner. */
const hotClearance = (cyl: EngineCylinder, barrelC: number) => cyl.clearanceMm - 0.0003 * Math.max(0, barrelC - 15)

/** Is cycle `k` of cylinder `i` one that misfires? An even, repeatable spread of misses. */
const misses = (k: number, i: number, rate: number) => rate > 0 && ((((k + 1) * 0.6180339887 + i * 0.37) % 1) + 1) % 1 < rate

/** Slider-crank: piston drop from TDC, m, and its rate with crank angle, m/rad. */
function slider(r: number, L: number, theta: number) {
  const s = Math.sin(theta)
  const c = Math.cos(theta)
  const sinTerm = clamp(r * s, -0.99 * L, 0.99 * L)
  const root = Math.sqrt(Math.max(L * L - sinTerm * sinTerm, (0.05 * L) ** 2))
  return { drop: r + L - (r * c + root), rate: r * s * (1 + (r * c) / root) }
}

const ema = (from: number, to: number, dt: number, lag: number) => from + (to - from) * Math.min(1, dt / lag)

/** One cylinder this sub-step: the pressures it will see over a cycle, and what it burns. */
type CylinderCycle = {
  readonly cyl: EngineCylinder
  readonly phase: number
  readonly area: number
  readonly clearance: number
  readonly bdc: number
  /** Absolute charge pressure at BDC, Pa, after blowby and compression release. */
  readonly charge: number
  /** Manifold pressure on the intake stroke, Pa. */
  readonly manifold: number
  /** Combustion pressure coefficient: p = k·(Vc/V)^n on a firing stroke, Pa. */
  readonly k: number
  readonly misfire: number
  /** Valves shut (no camshaft): the trapped air is squeezed on every turn. */
  readonly shut: boolean
  readonly leak: number
}

/** Gauge pressure on a piston at cycle angle φ (0 = firing TDC), Pa. */
function pressure(c: CylinderCycle, phi: number, fires: boolean, r: number, L: number) {
  const theta = phi % (2 * Math.PI)
  const v = c.clearance + c.area * slider(r, L, theta).drop
  const squeezed = c.charge * (c.bdc / v) ** POLYTROPIC
  if (c.shut) return squeezed - P_ATM
  const stroke = Math.floor(phi / Math.PI)
  if (stroke === 3) return squeezed - P_ATM
  if (stroke === 0) {
    const burnt = fires ? c.k * (c.clearance / v) ** POLYTROPIC : 0
    return squeezed * (1 - WALL_LOSS - c.leak) + burnt - P_ATM
  }
  if (stroke === 2) return c.manifold - P_ATM
  return 0
}

/**
 * One sub-step of engine `index`: read the starter, ignition, throttle and governor, fill each
 * cylinder, and return the gas torque at the crank averaged over the angle the crank sweeps this
 * step, so a long step at speed integrates the firing pulses instead of sampling them. Fuel is
 * drawn, heat is added to the barrels, heads and crankcase, and seizure is checked.
 */
export function fire(model: MachineModel, state: MachineState, index: number, dt: number, env: Env): ShaftLoad | undefined {
  const engine = model.engines[index]
  const run = state.engines[index]
  if (!engine || !run) return
  const g = engine.crank === undefined ? undefined : model.groupOf.get(engine.crank)
  if (g === undefined) {
    run.phase = 'stopped'
    run.symptom = run.crank ? 'The starter spins nothing: there is no crankshaft' : 'No crankshaft'
    return
  }
  const sign = model.groups[g].members.find((m) => m.part === engine.crank)!.sign
  const omega = sign * state.omega[g]
  const rpm = (Math.abs(omega) * 30) / Math.PI
  run.rpm = rpm
  if (!Number.isFinite(dt) || dt <= 0) return
  const crank = engine.crank!
  if (run.seized) {
    run.phase = 'seized'
    run.symptom = 'Seized in the bore'
    return { path: crank, resistanceNm: 1e9 }
  }
  if (run.struck) {
    run.phase = 'struck'
    return { path: crank, resistanceNm: 1e9 }
  }

  const temp = (path: string | undefined) => (path ? (state.temp.get(path) ?? env.ambientTempC) : env.ambientTempC)
  const working = engine.cylinders.filter((c) => c.moves)
  const sweptM3 = working.reduce((s, c) => s + (Number.isFinite(c.sweptCc) ? c.sweptCc : 0), 0) * 1e-6
  const size = Math.max(0.5, (sweptM3 / 141.5e-6) ** 0.7)

  // Pistons too big or grown tight in a hot bore drag; with no clearance left, they seize.
  let dragNm = 0
  for (const cyl of working) {
    if (!cyl.barrel || !Number.isFinite(cyl.clearanceMm)) continue
    const hot = hotClearance(cyl, temp(cyl.barrel))
    if (hot <= 0 && (rpm > 1 || run.crank || run.autoStart)) {
      run.seized = true
      fail(state, cyl.piston!, `seized in bore: ${hot.toFixed(3)} mm clearance at ${temp(cyl.barrel).toFixed(0)} °C`)
      run.phase = 'seized'
      run.symptom = 'Seized in the bore'
      return { path: crank, resistanceNm: 1e9 }
    }
    if (hot < 0.02) {
      const tight = 2.5 * ((0.02 - hot) / 0.02) * (cyl.boreMm / 64) ** 2
      dragNm += tight
      addHeat(state, cyl.barrel, 0.7 * tight * Math.abs(omega))
      addHeat(state, cyl.piston!, 0.3 * tight * Math.abs(omega))
    }
  }

  const frictionNm = sweptM3 > 0 ? (frictionMep(rpm) * sweptM3) / (4 * Math.PI) + 0.05 : 0.05
  const fuelled = run.fuelL > 0
  // An electric-start set keeps cranking until it runs, and again whenever it stalls.
  const starting = run.crank || (run.autoStart && run.on && fuelled && (run.phase !== 'running' || rpm < AUTO_START_RPM))
  const starterNm = starting ? 9 * size * clamp(1 - rpm / 500, 0, 1) : 0
  run.sensedRpm = ema(run.sensedRpm, rpm, dt, GOVERNOR_LAG_S)
  const governor = Number.isFinite(engine.governorRpm) ? clamp((1.03 - run.sensedRpm / engine.governorRpm) / 0.08, 0, 1) : 1
  const opening = Math.min(clamp(run.throttle, 0, 1), governor)
  const release = rpm < RELEASE_RPM
  const sparks = run.on && engine.magneto !== undefined && rpm >= FIRING_RPM && omega > 0
  const rho = airDensity(env.ambientTempC, env.pressurePa)
  const r = (engine.strokeMm / 2) * 1e-3

  // Each cylinder's cycle at this speed and throttle.
  const cycles: CylinderCycle[] = []
  let fuelKgPerCycle = 0
  let heatPerCycle = 0
  for (const cyl of engine.cylinders) {
    if (!cyl.compresses) continue
    const shut = engine.camshaft === undefined
    const area = (Math.PI / 4) * (cyl.boreMm * 1e-3) ** 2
    const clearance = cyl.clearanceCc * 1e-6
    const swept = cyl.sweptCc * 1e-6
    const leak = blowby(cyl.clearanceMm)
    const fill = shut ? 1 : camFill(rpm, engine.durationDeg) * breathing(rpm, cyl, engine.liftMm, engine.durationDeg)
    const throttle = cyl.carburettor ? 0.14 + 0.86 * opening : 1
    const charge = P_ATM * fill * throttle * (1 - leak) * (release && !shut ? 0.35 : 1)
    // Fuel follows the air through the jets whether or not anything lights it.
    const air = shut ? 0 : rho * swept * fill * throttle * (release ? 0.5 : 1)
    const afr = cyl.airFuelRatio * Math.sqrt(rho / SEA_LEVEL_RHO)
    const fuel = cyl.carburettor && fuelled ? air / afr : 0
    const lights = sparks && cyl.plug !== undefined && fuel > 0
    const misfire = lights ? 1 - (1 - gapMisfire(cyl.gapMm)) * (1 - mixtureMisfire(afr)) : 1
    const otto = 1 - cyl.compressionRatio ** (1 - POLYTROPIC)
    const work =
      Math.min(fuel, air / STOICHIOMETRIC) * PETROL_LHV * INDICATED * otto * (1 - leak) *
      timing(engine.advanceDeg, rpm, cyl.compressionRatio)
    const expansion = (clearance / (POLYTROPIC - 1)) * (1 - (clearance / (clearance + swept)) ** (POLYTROPIC - 1))
    cycles.push({
      cyl,
      phase: (cyl.index - 1) * 2 * Math.PI,
      area,
      clearance,
      bdc: clearance + swept,
      charge,
      manifold: P_ATM * throttle,
      k: misfire < 1 && work > 0 ? work / expansion : 0,
      misfire,
      shut,
      leak,
    })
    fuelKgPerCycle += fuel
    heatPerCycle += Math.min(fuel, air / STOICHIOMETRIC) * PETROL_LHV * (1 - misfire)
  }

  // Gas torque averaged over the swept angle.
  const sweep = omega * dt
  const samples = Math.min(128, Math.max(1, Math.ceil(Math.abs(sweep) / 0.1)))
  let gasNm = 0
  let firedStrokes = 0
  let strokes = 0
  for (let j = 0; j < samples; j++) {
    const at = run.angle + ((j + 0.5) / samples) * sweep
    const turns = Math.floor(at / (4 * Math.PI))
    for (const c of cycles) {
      const phi = (((at - c.phase) % (4 * Math.PI)) + 4 * Math.PI) % (4 * Math.PI)
      const fires = c.k > 0 && !misses(run.cycle + turns, c.cyl.index, c.misfire)
      const L = c.cyl.rodMm * 1e-3
      gasNm += (pressure(c, phi, fires, r, L) * c.area * slider(r, L, phi % (2 * Math.PI)).rate) / samples
      if (phi < Math.PI) {
        strokes++
        if (fires) firedStrokes++
      }
    }
  }

  // Fuel, heat and the readings.
  const fuelKgPerS = omega > 0 ? (fuelKgPerCycle * rpm) / 120 : 0
  const litres = Math.min(run.fuelL, (fuelKgPerS / PETROL_DENSITY) * dt)
  run.fuelL -= litres
  run.fuelUsedL += litres
  run.flowLph = (fuelKgPerS / PETROL_DENSITY) * 3600
  const released = omega > 0 && sparks ? (heatPerCycle * rpm) / 120 : 0
  // About 30 % of the heat released goes to the walls; the flywheel's fan blows most of it off.
  const fan = engine.flywheel ? 0.8 * Math.min(1, rpm / 3000) : 0
  for (const c of cycles) {
    const share = (0.3 * released * (1 - fan)) / cycles.length
    if (c.cyl.barrel) addHeat(state, c.cyl.barrel, 0.4 * share)
    if (c.cyl.head) addHeat(state, c.cyl.head, 0.6 * share)
  }
  addHeat(state, engine.crankcase, frictionNm * Math.abs(omega))
  if (strokes) run.fired = ema(run.fired, firedStrokes / strokes, dt, 0.5)
  run.opening = opening
  run.torqueNm = ema(run.torqueNm, gasNm - frictionNm - dragNm, dt, READOUT_LAG_S)
  run.powerW = run.torqueNm * Math.abs(omega)
  run.ripple = ema(run.ripple, Math.abs(rpm - run.sensedRpm) / Math.max(run.sensedRpm, 100), dt, 0.5)
  describe(run, cycles, rpm, starting, sparks, rho)

  return {
    path: crank,
    torqueNm: gasNm + starterNm,
    resistanceNm: frictionNm + dragNm + Math.max(0, run.loadNm) * clutch(rpm),
  }
}

/** What a mechanic at the stand would say, from what the engine is doing. */
function describe(
  run: EngineRun,
  cycles: readonly CylinderCycle[],
  rpm: number,
  starting: boolean,
  sparks: boolean,
  rho: number,
) {
  const running = run.fired > 0.3 && rpm >= FIRING_RPM
  const was = run.phase
  run.phase = running
    ? 'running'
    : starting
      ? 'cranking'
      : was === 'running' || was === 'stalled'
        ? 'stalled'
        : 'stopped'
  if (run.struck) {
    run.phase = 'struck'
    if (!run.symptom) run.symptom = 'Piston struck the head at top dead centre'
    return
  }
  const leaky = cycles.some((c) => c.leak > 0.25)
  if (running) {
    const misfiring = cycles.some((c) => c.misfire > 0.08)
    run.symptom = misfiring
      ? 'Misfiring'
      : leaky
        ? 'Low compression: blowing by the rings'
        : run.ripple > 0.04
          ? 'Running lumpy: the flywheel is too light'
          : run.opening < Math.min(1, run.throttle) - 0.02
            ? 'Running, governed'
            : 'Running'
    return
  }
  if (!starting) {
    run.symptom =
      run.phase === 'stalled' ? 'Stalled' : rpm > 1 ? 'Coasting' : run.on ? 'Ready to crank' : 'Ignition off'
    return
  }
  // Cranking without catching: say why.
  const afr = (c: CylinderCycle) => c.cyl.airFuelRatio * Math.sqrt(rho / SEA_LEVEL_RHO)
  run.symptom = !cycles.length
    ? 'Spinning free: nothing to compress'
    : rpm < FIRING_RPM
      ? 'Cranking'
      : !run.on
        ? 'Cranking, ignition off'
        : run.fuelL <= 0
          ? 'Cranking: out of fuel'
          : cycles.every((c) => !c.cyl.carburettor)
            ? 'Cranking: no fuel'
            : !sparks || cycles.every((c) => !c.cyl.plug || gapMisfire(c.cyl.gapMm) > 0.95)
              ? 'Cranking: no spark'
              : cycles.every((c) => c.shut)
                ? 'Cranking: the valves stay shut'
                : cycles.every((c) => afr(c) < 11)
                  ? 'Flooded: it won’t catch'
                  : cycles.every((c) => afr(c) > 17.5)
                    ? 'Too lean: it won’t catch'
                    : leaky
                      ? 'Cranking: no compression'
                      : 'Cranking'
}

/** Every engine's load for one sub-step. */
export function fireEngines(model: MachineModel, state: MachineState, dt: number, env: Env): ShaftLoad[] {
  const loads: ShaftLoad[] = []
  model.engines.forEach((_, i) => {
    const load = fire(model, state, i, dt, env)
    if (load) loads.push(load)
  })
  return loads
}

/** Groups that turn with this one through gears and belts. */
function driveOf(model: MachineModel, g: number) {
  const seen = new Set([g])
  const queue = [g]
  while (queue.length) {
    const k = queue.pop()!
    for (const c of model.couplings) {
      const other = c.a === k ? c.b : c.b === k ? c.a : -1
      if (other >= 0 && !seen.has(other)) seen.add(other), queue.push(other)
    }
  }
  return seen
}

/**
 * Advance each crank by its speed over the sub-step (trapezoidal, from the speeds before). A crank
 * that would carry a too-tall piston into its head stops dead where the crown meets the head.
 */
export function turnCranks(model: MachineModel, state: MachineState, dt: number, before: Float64Array) {
  if (!Number.isFinite(dt) || dt <= 0) return
  model.engines.forEach((engine, i) => {
    const g = engine.crank === undefined ? undefined : model.groupOf.get(engine.crank)
    if (g === undefined) return
    const sign = model.groups[g].members.find((m) => m.part === engine.crank)!.sign
    const run = state.engines[i]
    let delta = (sign * (before[g] + state.omega[g]) * dt) / 2
    const strike = engine.cylinders.reduce((most, c) => Math.max(most, c.strikeRad), 0)
    const bindCyl = engine.cylinders.reduce<EngineCylinder | undefined>(
      (best, c) => (c.bindRad > 0 && (!best || c.bindRad < best.bindRad) ? c : best),
      undefined,
    )
    if (run.struck) return
    if (bindCyl && delta !== 0) {
      // A connecting rod shorter than the crank throw cannot cross 90°: lock at ±bindRad around TDC.
      const a = ((run.angle + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI
      const room = delta > 0 ? Math.max(0, bindCyl.bindRad - a) : Math.max(0, a + bindCyl.bindRad)
      if (Math.abs(delta) >= room) {
        delta = Math.sign(delta) * room
        for (const k of driveOf(model, g)) state.omega[k] = 0
        run.struck = true
        run.phase = 'struck'
        run.symptom = 'Connecting rod is too short for the crank throw'
        fail(state, bindCyl.rod!, `binds: ${bindCyl.rodMm} mm rod cannot clear a ${engine.strokeMm} mm stroke`)
      }
    }
    if (!run.struck && strike > 0 && delta !== 0) {
      // Every turn the pistons rise to top dead centre, and the crown meets the head `strike` short
      // of it: going forward at 2πm − strike, going back at 2πm + strike. They can leave, not enter.
      const a = run.angle
      const room =
        strike >= Math.PI
          ? 0
          : delta > 0
            ? 2 * Math.PI * Math.ceil((a + strike - 1e-9) / (2 * Math.PI)) - strike - a
            : a - (2 * Math.PI * Math.floor((a - strike + 1e-9) / (2 * Math.PI)) + strike)
      if (Math.abs(delta) >= room) {
        delta = Math.sign(delta) * Math.max(0, room)
        for (const k of driveOf(model, g)) state.omega[k] = 0
        run.struck = true
        run.phase = 'struck'
        run.symptom = 'Piston struck the head at top dead centre'
        const cyl = engine.cylinders.find((c) => c.strikeRad === strike)!
        fail(state, cyl.piston!, `struck the head: ${(-cyl.deckClearanceMm).toFixed(1)} mm too tall at top dead centre`)
      }
    }
    const turned = run.angle + delta
    run.cycle += Math.floor(turned / (4 * Math.PI))
    run.angle = ((turned % (4 * Math.PI)) + 4 * Math.PI) % (4 * Math.PI)
  })
}

// ───────────────────────────── kinematics ─────────────────────────────

export type PartMotion = { readonly path: string; readonly pose: Pose }

/**
 * Where the moving parts are at a crank angle, assembly frame: the crankshaft and flywheel turn
 * about the crank axis, each rod's big end follows its pin while its wrist slides up the bore
 * (slider-crank, x = r·cos θ + √(L² − r²·sin² θ)), the pistons ride the wrists, and the camshaft
 * turns at half speed.
 */
export function crankMotion(engine: Engine, angle: number): PartMotion[] {
  const out: PartMotion[] = []
  if (!engine.crank || !Number.isFinite(angle)) return out
  const about = (path: string, axis: Vec3, centre: Vec3, theta: number) => {
    const pose = engine.rest.get(path)
    if (!pose) return
    const q = quatFromAxisAngle(axis, theta)
    out.push({
      path,
      pose: {
        position: add(centre, rotate(q, sub(pose.position, centre))),
        quaternion: quatNormalize(quatMul(q, pose.quaternion)),
      },
    })
  }
  about(engine.crank, engine.axis, engine.origin, angle)
  if (engine.flywheel) about(engine.flywheel, engine.axis, engine.origin, angle)
  if (engine.camshaft) {
    const cam = engine.rest.get(engine.camshaft)!
    about(engine.camshaft, normalize(rotate(cam.quaternion, [1, 0, 0])), cam.position, angle / 2)
  }
  const r = (engine.strokeMm / 2) * 1e-3
  const side = cross(engine.axis, engine.up)
  const s = Math.sin(angle)
  const c = Math.cos(angle)
  for (const cyl of engine.cylinders) {
    if (!cyl.rod || !Number.isFinite(cyl.rodMm)) continue
    const L = cyl.rodMm * 1e-3
    if (L <= 0) continue
    const centre = sub(cyl.pin, scale(engine.up, r))
    const off = clamp(r * s, -0.999 * L, 0.999 * L)
    const pin = add(centre, add(scale(engine.up, r * c), scale(side, off)))
    const wrist = r * c + Math.sqrt(Math.max(0, L * L - off * off))
    const tilt = Math.atan2(-off, wrist - r * c)
    const rod = engine.rest.get(cyl.rod)!
    const q = quatFromAxisAngle(engine.axis, tilt)
    out.push({
      path: cyl.rod,
      pose: {
        position: add(pin, rotate(q, sub(rod.position, cyl.pin))),
        quaternion: quatNormalize(quatMul(q, rod.quaternion)),
      },
    })
    const piston = cyl.piston && engine.rest.get(cyl.piston)
    if (piston)
      out.push({
        path: cyl.piston!,
        pose: { position: add(piston.position, scale(engine.up, wrist - (r + L))), quaternion: piston.quaternion },
      })
  }
  return out
}
