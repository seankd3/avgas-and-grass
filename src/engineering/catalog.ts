// Atomic components: real stock, hardware and 1997-era equipment, each built from its numbers.
//
// A part is fully described by its `type` and `params`. Everything else (mass, inertia, ports,
// electrical and mechanical behaviour) is derived here, so a saved part is just its type and params
// and rebuilding it always gives the same physics. Fabricated stock takes continuous dimensions;
// bought equipment takes catalogue sizes and catalogue masses.
//
// Local frame conventions: lengths, spin axes and beam axes run along local +X. Plates lie in the
// X-Z plane with their face normal on +Y. The origin is the part's centre unless noted.

import { type Cut, type Hole, ledger, readCuts, remaining, type Stock, type WeakSection, weakSections } from './cuts'
import { clamp, cross, diag3, type Mat3, normalize, perpendicular, type Vec3 } from './math'
import { isMaterialId, material, type MaterialFamily, type MaterialId } from './materials'

// ───────────────────────────────── ports ─────────────────────────────────

export type PortKind =
  | 'shaft' // a round journal: diameterMm
  | 'bearing' // a round bore that accepts a shaft: boreMm
  | 'bolt-hole' // a through-hole for a bolt: boltDiameterMm, thicknessMm of the material it passes
  | 'face' // a flat mating surface: areaM2
  | 'wire-pos' // electrical terminal
  | 'wire-neg' // electrical terminal
  | 'signal-in'
  | 'signal-out'
  | 'fluid' // a pipe or hose fitting
  | 'cable' // a rope groove, belt groove or tow eye: pitchRadiusM where it wraps
  | 'gear-tooth' // a spur gear's teeth: pitchRadiusM, moduleMm, teeth; position at the gear centre
  | 'mount' // a structural mounting point

export type Port = {
  readonly id: string
  readonly kind: PortKind
  /** Local position, m. */
  readonly position: Vec3
  /** Local unit normal: outward for faces, the axis for shafts, bores, holes and gears. */
  readonly normal: Vec3
  /** Local unit tangent, perpendicular to the normal (orientation reference for snapping). */
  readonly tangent: Vec3
  readonly diameterMm?: number
  readonly boreMm?: number
  readonly boltDiameterMm?: number
  readonly thicknessMm?: number
  readonly pitchRadiusM?: number
  readonly moduleMm?: number
  readonly teeth?: number
  readonly gaugeAwg?: number
  readonly areaM2?: number
  /** Bolt holes: distance from the port point to the mating surface along the normal, m. */
  readonly seatM?: number
  /**
   * Bolt holes: length of bolt this part takes up, mm. The full depth crossed, which for a hollow
   * tube is its whole outside dimension (thicknessMm stays the wall that bears on the bolt).
   */
  readonly gripMm?: number
  /** Gear teeth: face width along the axis, mm (the port sits at the middle of the face). */
  readonly faceWidthMm?: number
  /**
   * An assembly seat: the one part type this port receives on that part's own `seat` port. The
   * single source for engine validation, one-click fitting and saved drawings alike.
   */
  readonly fits?: PartType
}

type PortExtra = Omit<Port, 'id' | 'kind' | 'position' | 'normal' | 'tangent'> & { tangent?: Vec3 }
function port(id: string, kind: PortKind, position: Vec3, normal: Vec3, extra: PortExtra = {}): Port {
  const n = normalize(normal)
  const { tangent, ...rest } = extra
  let t = tangent ? normalize(tangent) : perpendicular(n)
  // Keep the tangent exactly perpendicular.
  t = normalize(cross(cross(n, t), n))
  return { id, kind, position, normal: n, tangent: t, ...rest }
}

// ───────────────────────────────── domain specs ─────────────────────────────────

/** Beam section about local X: bending about local Y uses zMax, bending about Z uses yMax. */
export type Section = {
  readonly lengthM: number
  readonly areaM2: number
  readonly iyM4: number
  readonly izM4: number
  readonly yMaxM: number
  readonly zMaxM: number
  /** What is left at each cut in the ledger. */
  readonly weak?: readonly WeakSection[]
}

export type FastenerSpec = {
  readonly diameterMm: number
  readonly lengthMm: number
  readonly pitchMm: number
  readonly thread: 'iso-coarse' | 'unc'
  readonly torqueNm: number
  readonly nutFactor: number
  /** Clamp force from the tightening torque, N (capped at yield if over-torqued). */
  readonly preloadN: number
  readonly overTorqued: boolean
  readonly tensileStressAreaM2: number
  readonly shankAreaM2: number
  readonly proofN: number
  readonly tensileLimitN: number
  readonly shearLimitN: number
  readonly material: MaterialId
}

export type ElectricalSpec =
  | { readonly kind: 'battery'; readonly chemistry: 'lead-acid' | 'nicd'; readonly nominalV: number; readonly capacityAh: number; readonly internalOhm: number; readonly cells: number }
  | { readonly kind: 'machine'; readonly role: 'motor' | 'generator'; readonly kvRpmPerV: number; readonly armatureOhm: number; readonly maxCurrentA: number; readonly blockingDiode: boolean }
  | { readonly kind: 'load'; readonly role: 'heater' | 'lamp'; readonly hotOhms: number; readonly nominalV: number; readonly ratedW: number; readonly lumensPerW: number }
  | { readonly kind: 'conductor'; readonly awg: number; readonly lengthM: number }
  | { readonly kind: 'switch'; readonly closed: boolean; readonly ratingA: number }
  | { readonly kind: 'relay'; readonly ratingA: number; readonly cycleS: number; readonly failSafe: 'open' | 'closed' }
  | { readonly kind: 'fuse'; readonly ratingA: number; readonly coldOhm: number }
  | { readonly kind: 'solar'; readonly iscA: number; readonly vocV: number; readonly vmpV: number; readonly areaM2: number }
  | { readonly kind: 'electronics'; readonly nominalV: number; readonly supplyW: number; readonly minSupplyV: number }
  | { readonly kind: 'shunt'; readonly setV: number; readonly maxA: number; readonly slopeAPerV: number }

export type MechanicalSpec =
  | {
      readonly kind: 'rotor'
      /** Inertia about the spin axis (local X), kg·m². */
      readonly spinInertia: number
      /** The ports that turn with the rotor (the rest belong to its housing). */
      readonly rotorPorts: readonly string[]
      readonly turbine?: { readonly radiusM: number; readonly blades: number; readonly cpMax: number; readonly tsrOpt: number }
      readonly drum?: { readonly radiusM: number; readonly cableBreakN: number; readonly cableLengthM: number }
      readonly gear?: { readonly teeth: number; readonly moduleMm: number; readonly faceWidthMm: number; readonly lewisY: number }
    }
  | { readonly kind: 'bearing'; readonly boreMm: number; readonly frictionCoeff: number; readonly sealTorqueNm: number; readonly rolling: boolean }
  | { readonly kind: 'spring'; readonly rateNPerM: number; readonly freeLengthM: number }
  | { readonly kind: 'payload'; readonly massKg: number; readonly slopeDeg: number; readonly frictionCoeff: number }

export type SensorQuantity = 'temperature' | 'pressure' | 'wind' | 'voltage' | 'rpm'
export type ControlSpec =
  | { readonly kind: 'sensor'; readonly measures: SensorQuantity }
  | { readonly kind: 'comparator'; readonly threshold: number; readonly hysteresis: number; readonly invert: boolean }
  | { readonly kind: 'timer'; readonly mode: 'interval' | 'delay'; readonly periodS: number; readonly onS: number }
  | { readonly kind: 'pid'; readonly setpoint: number; readonly kp: number; readonly ki: number; readonly kd: number; readonly outMin: number; readonly outMax: number }
  | { readonly kind: 'beacon'; readonly frequencyMHz: number; readonly transmitW: number }

export type CombustionSpec = {
  readonly fuelKg: number
  readonly burnRateKgPerHr: number
  readonly heatValueJPerKg: number
  readonly efficiency: number
  readonly lit: boolean
}

export type Shape =
  | { readonly kind: 'box'; readonly size: Vec3 }
  | { readonly kind: 'cylinder'; readonly radius: number; readonly innerRadius: number; readonly length: number }

export type ParamValue = number | string | boolean
export type PartParams = Readonly<Record<string, ParamValue>>

export type PartSpec = {
  readonly type: PartType
  readonly params: PartParams
  readonly name: string
  readonly material: MaterialId
  readonly bought: boolean
  readonly massKg: number
  /** Centre of mass in the part frame, m. */
  readonly com: Vec3
  /** Inertia about the centre of mass in part axes, kg·m². */
  readonly inertia: Mat3
  readonly shape: Shape
  readonly surfaceAreaM2: number
  /** J/(kg·K): the material's, or a catalogue figure for composite equipment. */
  readonly specificHeat: number
  readonly ports: readonly Port[]
  /** The stock it was made from and every cut in it (cuts.ts). Mass, shape and strength follow from these. */
  readonly stock?: Stock
  readonly cuts?: readonly Cut[]
  readonly section?: Section
  readonly fastener?: FastenerSpec
  readonly electrical?: ElectricalSpec
  readonly mechanical?: MechanicalSpec
  readonly control?: ControlSpec
  readonly combustion?: CombustionSpec
  /** An enclosed air space (a shelter's interior). */
  readonly zone?: { readonly volumeM3: number; readonly airChangesPerHour: number }
  /** A wall or roof panel: area and conductance through its thickness (k/t), W/(m²·K). */
  readonly envelope?: { readonly areaM2: number; readonly conductanceWPerM2K: number }
  /** Projected area that collects snow when its +Y face points up, m². */
  readonly snowAreaM2?: number
  /** Drag coefficient times reference area for wind loads, m². */
  readonly dragAreaM2?: number
  /** Fixed to the ground or the host vehicle: carries the assembly's loads out. */
  readonly anchor?: boolean
  /** Insulation limit for windings or jackets, °C. */
  readonly maxTempC?: number
}

export function portOf(spec: PartSpec, id: string): Port | undefined {
  return spec.ports.find((p) => p.id === id)
}

// ───────────────────────────────── params schema ─────────────────────────────────

type NumField = { readonly kind: 'num'; readonly min: number; readonly max: number; readonly int?: boolean; readonly default?: number }
type MatField = { readonly kind: 'material'; readonly families?: readonly MaterialFamily[]; readonly default?: MaterialId }
type EnumField = { readonly kind: 'enum'; readonly values: readonly string[]; readonly default?: string }
type BoolField = { readonly kind: 'bool'; readonly default?: boolean }
/** Workshop cuts, saved only when there are any: a part drawn before them keeps the same params. */
type CutField = { readonly kind: 'cuts'; readonly default?: undefined }
type Field = { kind: 'bores'; default: string } | CutField | NumField | MatField | EnumField | BoolField
type Schema = Readonly<Record<string, Field>>

const num = (min: number, max: number, def?: number): NumField => ({ kind: 'num', min, max, default: def })
const int = (min: number, max: number, def?: number): NumField => ({ kind: 'num', min, max, int: true, default: def })
const mat = (def?: MaterialId, ...families: MaterialFamily[]): MatField => ({ kind: 'material', families, default: def })
const oneOf = (values: readonly string[], def?: string): EnumField => ({ kind: 'enum', values, default: def })
const cutField: CutField = { kind: 'cuts' }
const bool = (def?: boolean): BoolField => ({ kind: 'bool', default: def })

function validate(type: string, schema: Schema, input: Readonly<Record<string, unknown>>): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {}
  // Own keys only, on both sides: "__proto__" or "constructor" are never params.
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(schema, key)) throw new Error(`${type}: unknown param "${key}"`)
  }
  for (const [key, f] of Object.entries(schema)) {
    const v = (Object.hasOwn(input, key) ? input[key] : undefined) ?? f.default
    if (f.kind === 'cuts' && (v === undefined || v === '')) continue
    if (v === undefined) throw new Error(`${type}: missing param "${key}"`)
    switch (f.kind) {
      case 'num':
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${type}.${key}: expected a finite number`)
        if (v < f.min || v > f.max) throw new Error(`${type}.${key}: ${v} outside [${f.min}, ${f.max}]`)
        if (f.int && !Number.isInteger(v)) throw new Error(`${type}.${key}: expected an integer`)
        break
      case 'material':
        if (!isMaterialId(v)) throw new Error(`${type}.${key}: unknown material "${String(v)}"`)
        if (f.families?.length && !f.families.includes(material(v).family))
          throw new Error(`${type}.${key}: ${v} is not ${f.families.join(' or ')}`)
        break
      case 'bores':
      case 'cuts':
        if (typeof v !== 'string' || v.length > 4096) throw new Error(f.kind === 'bores' ? 'Invalid drill pattern' : 'Invalid list of cuts')
        break
      case 'enum':
        if (typeof v !== 'string' || !f.values.includes(v)) throw new Error(`${type}.${key}: expected one of ${f.values.join(', ')}`)
        break
      case 'bool':
        if (typeof v !== 'boolean') throw new Error(`${type}.${key}: expected a boolean`)
        break
    }
    out[key] = v as ParamValue
  }
  return out
}

type Built = Omit<PartSpec, 'type' | 'params'>
type AnyBuild = (p: Record<string, ParamValue>) => Built
const registry = new Map<string, { schema: Schema; build: AnyBuild }>()

/** Register a part type. `validate` guarantees the params match `schema` before `build` sees them. */
function define<P extends Record<string, ParamValue>>(type: string, schema: Schema, build: (p: P) => Built) {
  registry.set(type, { schema, build: build as unknown as AnyBuild })
  return (params: Partial<P> & Record<string, ParamValue> = {} as P): PartSpec => buildPart(type, params)
}

const cache = new Map<string, PartSpec>()

/** Build a part from its type and params, validating both. Same input, same (shared, frozen) spec. */
export function buildPart(type: string, params: Readonly<Record<string, unknown>>): PartSpec {
  const def = registry.get(type)
  if (!def) throw new Error(`unknown part type "${type}"`)
  const full = validate(type, def.schema, params)
  const key = type + JSON.stringify(Object.keys(full).sort().map((k) => [k, full[k]]))
  const hit = cache.get(key)
  if (hit) return hit
  const spec = deepFreeze({ type: type as PartType, params: full, ...def.build(full) }) as PartSpec
  cache.set(key, spec)
  return spec
}

/** Freeze an object and everything it holds: a cached spec is shared by every document that uses it. */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const v of Object.values(value)) deepFreeze(v)
  return Object.freeze(value)
}

/** Same parameter limits for the workshop and the compiler. */
export const partSchema = (type: PartType): Schema => registry.get(type)!.schema
export const partTypes = () => [...registry.keys()] as PartType[]

// ───────────────────────────────── geometry helpers ─────────────────────────────────

const MM = 1e-3
const G = 9.80665

/** Hollow cylinder about local X, centred. */
function cylinder(massKg: number, ro: number, ri: number, len: number) {
  const r2 = ro * ro + ri * ri
  return {
    inertia: diag3((massKg * r2) / 2, (massKg * (3 * r2 + len * len)) / 12, (massKg * (3 * r2 + len * len)) / 12),
    shape: { kind: 'cylinder', radius: ro, innerRadius: ri, length: len } as Shape,
    surfaceAreaM2: 2 * Math.PI * (ro + ri) * len + 2 * Math.PI * (ro * ro - ri * ri),
  }
}
function box(massKg: number, [x, y, z]: Vec3) {
  return {
    inertia: diag3((massKg * (y * y + z * z)) / 12, (massKg * (x * x + z * z)) / 12, (massKg * (x * x + y * y)) / 12),
    shape: { kind: 'box', size: [x, y, z] } as Shape,
    surfaceAreaM2: 2 * (x * y + y * z + z * x),
  }
}
/** A box of `massKg` whose volume is set by a bulk density, with the given proportions. */
function boxFromVolume(massKg: number, bulkDensity: number, ratio: Vec3) {
  const vol = massKg / bulkDensity
  const s = Math.cbrt(vol / (ratio[0] * ratio[1] * ratio[2]))
  return box(massKg, [ratio[0] * s, ratio[1] * s, ratio[2] * s])
}

const X: Vec3 = [1, 0, 0]
const NX: Vec3 = [-1, 0, 0]
const Y: Vec3 = [0, 1, 0]
const NY: Vec3 = [0, -1, 0]
const Z: Vec3 = [0, 0, 1]
const NZ: Vec3 = [0, 0, -1]

/** American Wire Gauge diameter, m (ASTM B258): d = 0.127 mm × 92^((36 − n)/39). 0 = 1/0, −1 = 2/0... */
export const awgDiameterM = (awg: number) => 0.127e-3 * Math.pow(92, (36 - awg) / 39)
export const awgAreaM2 = (awg: number) => (Math.PI / 4) * awgDiameterM(awg) ** 2
/** Wire gauges the catalogue stocks: 4/0 (−3) to 40 AWG. */
export const AWG_RANGE = { min: -3, max: 40 } as const
export const isAwg = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= AWG_RANGE.min && (n as number) <= AWG_RANGE.max
/** Copper and its 0.8 mm PVC jacket for a run of stranded wire, kg. */
export function wireRunMassKg(awg: number, lengthM: number) {
  const d = awgDiameterM(awg)
  return (material('copper').density * awgAreaM2(awg) + 1400 * Math.PI * (d + 0.0008) * 0.0008) * lengthM
}
/** Resistance of a copper conductor at a temperature, Ω. */
export function copperOhms(awg: number, lengthM: number, tempC = 20) {
  const cu = material('copper')
  return (cu.resistivity * (1 + cu.resistivityTempCoeff * (tempC - 20)) * lengthM) / awgAreaM2(awg)
}

// Lewis form factor Y for 20° full-depth spur teeth (Shigley, Table 14-2).
const LEWIS: readonly [number, number][] = [
  [12, 0.245], [13, 0.261], [14, 0.277], [15, 0.29], [16, 0.296], [17, 0.303], [18, 0.309], [19, 0.314],
  [20, 0.322], [21, 0.328], [22, 0.331], [24, 0.337], [26, 0.346], [28, 0.353], [30, 0.359], [34, 0.371],
  [38, 0.384], [43, 0.397], [50, 0.409], [60, 0.422], [75, 0.435], [100, 0.447], [150, 0.46], [300, 0.472],
]
function lewisY(teeth: number) {
  if (teeth <= LEWIS[0][0]) return LEWIS[0][1]
  for (let i = 1; i < LEWIS.length; i++) {
    if (teeth <= LEWIS[i][0]) {
      const [t0, y0] = LEWIS[i - 1], [t1, y1] = LEWIS[i]
      return y0 + ((y1 - y0) * (teeth - t0)) / (t1 - t0)
    }
  }
  return 0.485
}

// ISO 261 coarse pitches and ASME B1.1 UNC threads (inch diameter → threads per inch).
const ISO_COARSE: readonly [number, number][] = [
  [3, 0.5], [4, 0.7], [5, 0.8], [6, 1], [8, 1.25], [10, 1.5], [12, 1.75], [14, 2], [16, 2], [20, 2.5], [24, 3], [30, 3.5],
]
const UNC: readonly [number, number][] = [
  [0.25, 20], [0.3125, 18], [0.375, 16], [0.4375, 14], [0.5, 13], [0.625, 11], [0.75, 10], [0.875, 9], [1, 8],
]

// ───────────────────────────────── structural stock ─────────────────────────────────

/**
 * Holes `hole-1` … `hole-n` along X: evenly spaced, the first and last inset from the ends, until a saw
 * cut has fixed where each one is.
 */
function holesAlong(lengthM: number, count: number, inset: number, holeMm: number, fixed?: readonly [number, number][]): Hole[] {
  const hole = (n: number, xM: number): Hole => ({ kind: 'hole', port: `hole-${n}`, xM, zM: 0, diameterM: holeMm * MM, pilot: true })
  if (fixed) return fixed.map(([n, x]) => hole(n, x * MM))
  return Array.from({ length: count }, (_, k) => hole(k + 1, count === 1 ? 0 : -lengthM / 2 + inset + ((lengthM - 2 * inset) * k) / (count - 1)))
}

type Gross = { readonly areaM2: number; readonly iyM4: number; readonly izM4: number }
/**
 * Everything a length of tube or timber owes to its cuts: ledger, mass, balance, end faces, holes and
 * the section left at each cut.
 */
function worked(p: Record<string, ParamValue>, stock: Stock, gross: Gross, insetM: number, density: number, whole: Pick<Built, 'massKg' | 'inertia'>) {
  const work = readCuts(p.cuts)
  if (work.notches.length && stock.form !== 'timber') throw Error('Only timber takes a notch')
  const cuts = ledger(stock, holesAlong(stock.lengthM, p.holes as number, insetM, p.holeMm as number, work.holes), work)
  // Holes the stock came with leave its catalogue mass alone, so uncut stock keeps its own figures.
  const body = cuts.some((c) => c.kind !== 'hole') ? remaining(density, stock, gross, cuts) : { ...whole, com: [0, 0, 0] as Vec3 }
  const h = stock.lengthM / 2
  const end = (id: 'a' | 'b') => {
    const m = cuts.find((c) => c.kind === 'mitre' && c.end === id)
    const slope = m?.kind === 'mitre' ? m.slope : 0
    const side = id === 'a' ? -1 : 1
    return port(`end-${id}`, 'face', [side * h, 0, 0], [side, slope ? -side * slope : 0, 0], { areaM2: gross.areaM2 * Math.hypot(1, slope) })
  }
  const timber = stock.form === 'timber'
  const bolts = cuts.filter((c): c is Hole => c.kind === 'hole').map((c) =>
    port(c.port, 'bolt-hole', [c.xM, 0, 0], timber ? Z : Y, {
      tangent: X, boltDiameterMm: p.holeMm as number,
      // A through-bolt crosses both walls of a tube (they bear on it) and the whole hollow between them (its grip).
      ...(timber ? { thicknessMm: p.widthMm as number, seatM: stock.zM / 2 } : { thicknessMm: 2 * (p.wallMm as number), gripMm: stock.yM / MM, seatM: stock.yM / 2 }),
    }))
  return {
    massKg: body.massKg, com: body.com, inertia: body.inertia, stock, cuts,
    ends: [end('a'), end('b')], bolts,
    section: { lengthM: stock.lengthM, ...gross, yMaxM: stock.yM / 2, zMaxM: stock.zM / 2, weak: weakSections(stock, gross, cuts) },
  }
}

const faces = (lengthM: number, yM: number, zM: number): Port[] => [
  port('top', 'face', [0, yM / 2, 0], Y, { areaM2: lengthM * zM, tangent: X }),
  port('bottom', 'face', [0, -yM / 2, 0], NY, { areaM2: lengthM * zM, tangent: X }),
]
const tubeInset = (lengthM: number, holeMm: number) => Math.min((lengthM / 2) * 0.5, Math.max(2.5 * holeMm * MM, 0.02))

export const roundTube = define<{ odMm: number; wallMm: number; lengthM: number; material: MaterialId; holeMm: number; holes: number }>(
  'round-tube',
  { odMm: num(3, 600), wallMm: num(0.3, 60), lengthM: num(0.01, 20), material: mat(undefined, 'metal', 'polymer'), holeMm: num(2, 40, 6.35), holes: int(1, 50, 2), cuts: cutField },
  (p) => {
    if (p.wallMm * 2 >= p.odMm) throw new Error('round-tube: wall too thick for the diameter')
    const ro = (p.odMm / 2) * MM
    const ri = ro - p.wallMm * MM
    const area = Math.PI * (ro * ro - ri * ri)
    const mass = material(p.material).density * area * p.lengthM
    const ii = (Math.PI / 4) * (ro ** 4 - ri ** 4)
    const geometry = cylinder(mass, ro, ri, p.lengthM)
    const { ends, bolts, ...made } = worked(
      p, { form: 'round-tube', lengthM: p.lengthM, yM: 2 * ro, zM: 2 * ro, wallM: p.wallMm * MM }, { areaM2: area, iyM4: ii, izM4: ii },
      tubeInset(p.lengthM, p.holeMm), material(p.material).density, { massKg: mass, inertia: geometry.inertia },
    )
    return {
      name: `${p.odMm} × ${p.wallMm} mm ${material(p.material).name} tube, ${p.lengthM} m`,
      material: p.material, bought: false,
      ...geometry, ...made,
      specificHeat: material(p.material).specificHeat,
      ports: [...ends, ...bolts, ...faces(p.lengthM, 2 * ro, 2 * ro)],
    }
  },
)

export const squareTube = define<{ sideMm: number; wallMm: number; lengthM: number; material: MaterialId; holeMm: number; holes: number }>(
  'square-tube',
  { sideMm: num(5, 600), wallMm: num(0.3, 60), lengthM: num(0.01, 20), material: mat(undefined, 'metal', 'polymer'), holeMm: num(2, 40, 6.35), holes: int(1, 50, 2), cuts: cutField },
  (p) => {
    if (p.wallMm * 2 >= p.sideMm) throw new Error('square-tube: wall too thick for the side')
    const a = p.sideMm * MM
    const b = a - 2 * p.wallMm * MM
    const area = a * a - b * b
    const rho = material(p.material).density
    const mass = rho * area * p.lengthM
    const mo = rho * a * a * p.lengthM, mi = rho * b * b * p.lengthM
    const L2 = p.lengthM ** 2
    const ii = (a ** 4 - b ** 4) / 12
    const { ends, bolts, ...made } = worked(
      p, { form: 'square-tube', lengthM: p.lengthM, yM: a, zM: a, wallM: p.wallMm * MM }, { areaM2: area, iyM4: ii, izM4: ii },
      tubeInset(p.lengthM, p.holeMm), rho, { massKg: mass, inertia: diag3((mo * 2 * a * a - mi * 2 * b * b) / 12, (mo * (a * a + L2) - mi * (b * b + L2)) / 12, (mo * (a * a + L2) - mi * (b * b + L2)) / 12) },
    )
    return {
      name: `${p.sideMm} mm square ${material(p.material).name} tube, ${p.lengthM} m`,
      material: p.material, bought: false, ...made,
      shape: { kind: 'box', size: [p.lengthM, a, a] },
      surfaceAreaM2: 4 * (a + b) * p.lengthM,
      specificHeat: material(p.material).specificHeat,
      ports: [...ends, ...bolts, ...faces(p.lengthM, a, a)],
    }
  },
)

// Millimetres from plate centre, in drilling order. Port names stay stable when
// the next hole is drilled. Old drawings omit this field and keep their gross mass.
export function drillPattern(data: string): [number, number, number][] {
  const rows: unknown = JSON.parse(data)
  if (!Array.isArray(rows) || rows.length > 64) throw Error('Up to 64 extra holes per plate')
  return rows.map(row => {
    if (!Array.isArray(row) || row.length !== 3 || !row.every(Number.isFinite) || row[2] < 1 || row[2] > 100)
      throw Error('Expected X, Z and a 1–100 mm drill diameter')
    return [row[0], row[1], row[2]]
  })
}

/** Flat sheet or plate in the X-Z plane, normal +Y, with a bolt hole inset at each corner. */
export const sheetPlate = define<{ bores: string; widthM: number; heightM: number; thicknessMm: number; material: MaterialId; holeMm: number }>(
  'sheet-plate',
  { bores: { kind: 'bores', default: '[]' }, widthM: num(0.005, 10), heightM: num(0.005, 10), thicknessMm: num(0.2, 200), material: mat(), holeMm: num(2, 40, 6.35) },
  (p) => {
    const t = p.thicknessMm * MM
    const w = p.widthM, h = p.heightM
    const mat0 = material(p.material)
    let mass = mat0.density * w * h * t
    const geometry = box(mass, [w, t, h])
    const inertia = geometry.inertia
    const com: Vec3 = [0, 0, 0]
    const inset = Math.min(w, h) * 0.25 > 2.5 * p.holeMm * MM ? 2.5 * p.holeMm * MM : Math.min(w, h) * 0.25
    const cuts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz], i): Hole => (
      { kind: 'hole', port: `hole-${i + 1}`, xM: sx * (w / 2 - inset), zM: sz * (h / 2 - inset), diameterM: p.holeMm * MM, pilot: true }
    ))
    for (const [mmX, mmZ, diameter] of drillPattern(p.bores)) {
      const x = mmX * MM, z = mmZ * MM, r = diameter * MM / 2
      if (Math.abs(x) + r >= w / 2 || Math.abs(z) + r >= h / 2) throw Error('Drill breaks through plate edge')
      if (cuts.some((hole) => Math.hypot(x - hole.xM, z - hole.zM) <= r + hole.diameterM / 2))
        throw Error('Drill overlaps an existing hole')
      cuts.push({ kind: 'hole', port: 'drill-' + (cuts.length - 3), xM: x, zM: z, diameterM: diameter * MM, pilot: false })
      const m = mat0.density * Math.PI * r * r * t
      mass -= m
      com[0] -= m * x
      com[2] -= m * z
      inertia[0] -= m * (r * r / 4 + t * t / 12 + z * z)
      inertia[4] -= m * (r * r / 2 + x * x + z * z)
      inertia[8] -= m * (r * r / 4 + t * t / 12 + x * x)
      inertia[2] += m * x * z
    }
    com[0] /= mass
    com[2] /= mass
    inertia[0] -= mass * com[2] ** 2
    inertia[4] -= mass * (com[0] ** 2 + com[2] ** 2)
    inertia[8] -= mass * com[0] ** 2
    inertia[6] = inertia[2] += mass * com[0] * com[2]
    const stock: Stock = { form: 'plate', lengthM: w, yM: t, zM: h }
    const gross = { areaM2: h * t, iyM4: (t * h ** 3) / 12, izM4: (h * t ** 3) / 12 }
    return {
      name: `${p.thicknessMm} mm ${mat0.name} plate, ${w} × ${h} m`,
      material: p.material, bought: false, massKg: mass, com,
      ...geometry,
      specificHeat: mat0.specificHeat,
      ports: [
        port('top', 'face', [0, t / 2, 0], Y, { areaM2: w * h, tangent: X }),
        port('bottom', 'face', [0, -t / 2, 0], NY, { areaM2: w * h, tangent: X }),
        port('edge-a', 'face', [-w / 2, 0, 0], NX, { areaM2: h * t }),
        port('edge-b', 'face', [w / 2, 0, 0], X, { areaM2: h * t }),
        ...cuts.map((c) => port(c.port, 'bolt-hole', [c.xM, 0, c.zM], Y, { boltDiameterMm: c.diameterM / MM, thicknessMm: p.thicknessMm, tangent: X })),
      ],
      stock, cuts,
      section: { lengthM: w, ...gross, yMaxM: t / 2, zMaxM: h / 2, weak: weakSections(stock, gross, cuts) },
      envelope: { areaM2: w * h, conductanceWPerM2K: mat0.thermalConductivity / t },
      snowAreaM2: w * h,
    }
  },
)

/** Sawn dimensional lumber along X: depth on Y (the strong way under vertical load), width on Z. */
export const lumber = define<{ widthMm: number; depthMm: number; lengthM: number; material: MaterialId; holeMm: number; holes: number }>(
  'lumber',
  { widthMm: num(5, 400), depthMm: num(5, 400), lengthM: num(0.05, 12), material: mat('sitka-spruce', 'wood'), holeMm: num(3, 30, 9.525), holes: int(1, 50, 2), cuts: cutField },
  (p) => {
    const b = p.widthMm * MM, d = p.depthMm * MM
    const mat0 = material(p.material)
    const mass = mat0.density * b * d * p.lengthM
    const geometry = box(mass, [p.lengthM, d, b])
    const { ends, bolts, ...made } = worked(
      p, { form: 'timber', lengthM: p.lengthM, yM: d, zM: b }, { areaM2: b * d, iyM4: (d * b ** 3) / 12, izM4: (b * d ** 3) / 12 },
      Math.min(p.lengthM * 0.25, 0.05), mat0.density, { massKg: mass, inertia: geometry.inertia },
    )
    return {
      name: `${p.widthMm} × ${p.depthMm} mm ${mat0.name}, ${p.lengthM} m`,
      material: p.material, bought: false,
      ...geometry, ...made,
      specificHeat: mat0.specificHeat,
      ports: [
        ...ends, ...bolts, ...faces(p.lengthM, d, b),
        port('side-a', 'face', [0, 0, -b / 2], [0, 0, -1], { areaM2: p.lengthM * d, tangent: X }),
        port('side-b', 'face', [0, 0, b / 2], Z, { areaM2: p.lengthM * d, tangent: X }),
      ],
    }
  },
)

/** Corrugated roofing or wall sheet (2.67" pitch, 1/2" depth): 13 % more metal than its cover width. */
export const corrugatedSheet = define<{ widthM: number; lengthM: number; thicknessMm: number; material: MaterialId }>(
  'corrugated-sheet',
  { widthM: num(0.1, 3), lengthM: num(0.1, 12), thicknessMm: num(0.2, 3, 0.48), material: mat('steel-4130', 'metal') },
  (p) => {
    const t = p.thicknessMm * MM
    const depth = 0.0127
    const mat0 = material(p.material)
    const mass = mat0.density * p.widthM * 1.13 * p.lengthM * t
    // Corrugations stiffen it along X: a sine profile's I per width ≈ t·depth²/8.
    const iz = (t * depth * depth * p.widthM) / 8
    return {
      name: `${p.thicknessMm} mm corrugated ${mat0.name}, ${p.widthM} × ${p.lengthM} m`,
      material: p.material, bought: false, massKg: mass, com: [0, 0, 0],
      ...box(mass, [p.lengthM, depth, p.widthM]),
      specificHeat: mat0.specificHeat,
      ports: [
        port('top', 'face', [0, depth / 2, 0], Y, { areaM2: p.lengthM * p.widthM, tangent: X }),
        port('bottom', 'face', [0, -depth / 2, 0], NY, { areaM2: p.lengthM * p.widthM, tangent: X }),
        port('hole-a', 'bolt-hole', [-p.lengthM / 2 + 0.05, 0, 0], Y, { boltDiameterMm: 6.35, thicknessMm: p.thicknessMm, gripMm: depth / MM }),
        port('hole-b', 'bolt-hole', [p.lengthM / 2 - 0.05, 0, 0], Y, { boltDiameterMm: 6.35, thicknessMm: p.thicknessMm, gripMm: depth / MM }),
      ],
      section: { lengthM: p.lengthM, areaM2: p.widthM * 1.13 * t, iyM4: (t * p.widthM ** 3) / 12, izM4: iz, yMaxM: depth / 2, zMaxM: p.widthM / 2 },
      envelope: { areaM2: p.lengthM * p.widthM, conductanceWPerM2K: mat0.thermalConductivity / t },
      snowAreaM2: p.lengthM * p.widthM,
    }
  },
)

/** Structural insulated wall panel: two skins on a fibre core, in the X-Z plane, normal +Y. */
export const insulatedPanel = define<{ widthM: number; heightM: number; skinMm: number; coreMm: number; skin: MaterialId; core: MaterialId }>(
  'insulated-panel',
  { widthM: num(0.1, 6), heightM: num(0.1, 6), skinMm: num(1, 40, 12), coreMm: num(5, 400, 140), skin: mat('birch-ply'), core: mat('mineral-wool') },
  (p) => {
    const s = material(p.skin), c = material(p.core)
    const ts = p.skinMm * MM, tc = p.coreMm * MM
    const area = p.widthM * p.heightM
    const ms = s.density * area * ts * 2, mc = c.density * area * tc
    const mass = ms + mc
    const t = 2 * ts + tc
    const resistance = (2 * ts) / s.thermalConductivity + tc / c.thermalConductivity
    // Sandwich: skins carry bending at their separation.
    const iz = p.heightM * (t ** 3 - tc ** 3) / 12
    return {
      name: `Insulated panel ${p.widthM} × ${p.heightM} m, ${p.coreMm} mm ${c.name}`,
      material: p.skin, bought: false, massKg: mass, com: [0, 0, 0],
      ...box(mass, [p.widthM, t, p.heightM]),
      specificHeat: (ms * s.specificHeat + mc * c.specificHeat) / mass,
      ports: [
        port('inside', 'face', [0, -t / 2, 0], NY, { areaM2: area, tangent: X }),
        port('outside', 'face', [0, t / 2, 0], Y, { areaM2: area, tangent: X }),
        port('edge-a', 'face', [-p.widthM / 2, 0, 0], NX, { areaM2: p.heightM * t }),
        port('edge-b', 'face', [p.widthM / 2, 0, 0], X, { areaM2: p.heightM * t }),
        port('base', 'face', [0, 0, -p.heightM / 2], [0, 0, -1], { areaM2: p.widthM * t }),
        port('top', 'face', [0, 0, p.heightM / 2], Z, { areaM2: p.widthM * t }),
      ],
      section: { lengthM: p.widthM, areaM2: 2 * ts * p.heightM, iyM4: (2 * ts * p.heightM ** 3) / 12, izM4: iz, yMaxM: t / 2, zMaxM: p.heightM / 2 },
      envelope: { areaM2: area, conductanceWPerM2K: 1 / resistance },
    }
  },
)

// ───────────────────────────────── fasteners ─────────────────────────────────

/**
 * Hex bolt with washer and nut. Preload from torque by T = K·F·d (Shigley eq. 8-27, K = 0.2 dry
 * zinc-plated). Tensile stress area A_t = π/4 (d − 0.9382 p)² (ISO 898-1) or π/4 (D − 0.9743/n)²
 * (ASME B1.1). Proof load ≈ 0.92 × yield × A_t; shear on the full shank at 0.6 × ultimate.
 */
export const hexBolt = define<{ diameterMm: number; lengthMm: number; material: MaterialId; torqueNm: number }>(
  'hex-bolt',
  { diameterMm: num(3, 36), lengthMm: num(6, 400), material: mat('steel-grade5', 'metal'), torqueNm: num(0, 3000) },
  (p) => {
    const mat0 = material(p.material)
    const dIn = p.diameterMm / 25.4
    const unc = UNC.find(([d]) => Math.abs(d - dIn) < 0.0005) // inch sizes to within 0.013 mm
    let pitchMm: number
    let at: number
    if (unc) {
      pitchMm = 25.4 / unc[1]
      at = (Math.PI / 4) * ((dIn - 0.9743 / unc[1]) * 25.4e-3) ** 2
    } else {
      pitchMm = ISO_COARSE.reduce((best, row) => (Math.abs(row[0] - p.diameterMm) < Math.abs(best[0] - p.diameterMm) ? row : best))[1]
      at = (Math.PI / 4) * ((p.diameterMm - 0.9382 * pitchMm) * MM) ** 2
    }
    const d = p.diameterMm * MM
    const shank = (Math.PI / 4) * d * d
    const nutFactor = 0.2
    const proof = 0.92 * mat0.yieldMPa * 1e6 * at
    const fromTorque = p.torqueNm / (nutFactor * d)
    const overTorqued = fromTorque > mat0.yieldMPa * 1e6 * at
    const preload = Math.min(fromTorque, mat0.yieldMPa * 1e6 * at)
    // Shank + hex head (1.5d across flats, 0.65d tall) + nut (0.85d) + washer (2.2d OD, 0.18d).
    const hex = (h: number) => (3 * Math.sqrt(3) / 2) * (0.75 * d) ** 2 * h
    const vol = shank * p.lengthMm * MM + hex(0.65 * d) + hex(0.85 * d) - shank * 0.85 * d + (Math.PI / 4) * ((2.2 * d) ** 2 - (1.1 * d) ** 2) * 0.18 * d
    const mass = vol * mat0.density
    const L = p.lengthMm * MM
    return {
      name: `${p.diameterMm} mm × ${p.lengthMm} mm ${mat0.name} hex bolt, nut and washer at ${p.torqueNm} N·m`,
      material: p.material, bought: true, massKg: mass, com: [0, 0, 0],
      ...cylinder(mass, d / 2, 0, L),
      specificHeat: mat0.specificHeat,
      ports: [
        port('shank', 'shaft', [0, 0, 0], X, { diameterMm: p.diameterMm }),
        port('head', 'face', [-L / 2, 0, 0], NX, { areaM2: Math.PI * (0.75 * d) ** 2 }),
      ],
      fastener: {
        diameterMm: p.diameterMm, lengthMm: p.lengthMm, pitchMm, thread: unc ? 'unc' : 'iso-coarse', torqueNm: p.torqueNm,
        nutFactor, preloadN: preload, overTorqued, tensileStressAreaM2: at, shankAreaM2: shank, proofN: proof,
        tensileLimitN: mat0.ultimateMPa * 1e6 * at, shearLimitN: 0.6 * mat0.ultimateMPa * 1e6 * shank, material: p.material,
      },
    }
  },
)

// ───────────────────────────────── mechanical ─────────────────────────────────

/** Deep-groove ball bearing (62xx-style). Friction torque M = μ·F·d/2 with μ = 0.0015 (SKF). */
export const ballBearing = define<{ boreMm: number; odMm: number; widthMm: number; frictionCoeff: number; sealed: boolean }>(
  'ball-bearing',
  { boreMm: num(3, 300), odMm: num(8, 500), widthMm: num(3, 120), frictionCoeff: num(0.0005, 0.01, 0.0015), sealed: bool(true) },
  (p) => {
    if (p.odMm <= p.boreMm + 4) throw new Error('ball-bearing: outer diameter must exceed bore by the ring sections')
    const ro = (p.odMm / 2) * MM, ri = (p.boreMm / 2) * MM, w = p.widthMm * MM
    const mass = material('steel-52100').density * Math.PI * (ro * ro - ri * ri) * w * 0.55
    return {
      name: `${p.boreMm} × ${p.odMm} × ${p.widthMm} mm ball bearing${p.sealed ? ', sealed' : ''}`,
      material: 'steel-52100', bought: true, massKg: mass, com: [0, 0, 0],
      ...cylinder(mass, ro, ri, w),
      specificHeat: material('steel-52100').specificHeat,
      ports: [
        port('bore', 'bearing', [0, 0, 0], X, { boreMm: p.boreMm }),
        port('outer', 'shaft', [0, 0, 0], X, { diameterMm: p.odMm }),
        port('face-a', 'face', [-w / 2, 0, 0], NX, { areaM2: Math.PI * (ro * ro - ri * ri) }),
        port('face-b', 'face', [w / 2, 0, 0], X, { areaM2: Math.PI * (ro * ro - ri * ri) }),
      ],
      // Contact-seal drag, about 0.02 N·m on a 20 mm bore (SKF rolling bearings catalogue, seal friction).
      mechanical: { kind: 'bearing', boreMm: p.boreMm, frictionCoeff: p.frictionCoeff, sealTorqueNm: p.sealed ? 0.001 * p.boreMm : 0, rolling: true },
    }
  },
)

/** Plain bushing (PTFE, bronze-backed etc.): sliding friction, no balls. */
export const bushing = define<{ boreMm: number; odMm: number; lengthMm: number; material: MaterialId }>(
  'bushing',
  { boreMm: num(3, 300), odMm: num(5, 400), lengthMm: num(3, 300), material: mat('ptfe') },
  (p) => {
    if (p.odMm <= p.boreMm) throw new Error('bushing: outer diameter must exceed the bore')
    const mat0 = material(p.material)
    const ro = (p.odMm / 2) * MM, ri = (p.boreMm / 2) * MM, l = p.lengthMm * MM
    const mass = mat0.density * Math.PI * (ro * ro - ri * ri) * l
    return {
      name: `${p.boreMm} mm ${mat0.name} bushing`,
      material: p.material, bought: true, massKg: mass, com: [0, 0, 0],
      ...cylinder(mass, ro, ri, l),
      specificHeat: mat0.specificHeat,
      ports: [
        port('bore', 'bearing', [0, 0, 0], X, { boreMm: p.boreMm }),
        port('outer', 'shaft', [0, 0, 0], X, { diameterMm: p.odMm }),
      ],
      mechanical: { kind: 'bearing', boreMm: p.boreMm, frictionCoeff: mat0.frictionCoeff, sealTorqueNm: 0, rolling: false },
    }
  },
)

/**
 * Pillow-block bearing (UCP2xx: a sealed insert bearing in a gray-iron housing). Shaft centre height
 * about 1.65 × bore above the base (UCP204: 20 mm bore, 33.3 mm height, 0.65 kg).
 */
export const pillowBlock = define<{ boreMm: number }>(
  'pillow-block',
  { boreMm: num(10, 120) },
  (p) => {
    const H = 1.65 * p.boreMm * MM
    const mass = 0.65 * (p.boreMm / 20) ** 2.2
    const size: Vec3 = [0.04 * (p.boreMm / 20), 1.6 * H, 6.4 * H]
    return {
      name: `${p.boreMm} mm pillow-block bearing`,
      material: 'cast-iron', bought: true, massKg: mass, com: [0, -0.2 * H, 0], ...box(mass, size),
      specificHeat: material('cast-iron').specificHeat,
      ports: [
        port('bore', 'bearing', [0, 0, 0], X, { boreMm: p.boreMm }),
        port('base', 'face', [0, -H, 0], NY, { areaM2: size[0] * size[2], tangent: X }),
      ],
      mechanical: { kind: 'bearing', boreMm: p.boreMm, frictionCoeff: 0.0015, sealTorqueNm: 0.0015 * p.boreMm, rolling: true },
    }
  },
)

export const shaft = define<{ diameterMm: number; lengthM: number; material: MaterialId }>(
  'shaft',
  { diameterMm: num(2, 400), lengthM: num(0.01, 10), material: mat('steel-4130', 'metal') },
  (p) => {
    const r = (p.diameterMm / 2) * MM
    const mat0 = material(p.material)
    const mass = mat0.density * Math.PI * r * r * p.lengthM
    const geo = cylinder(mass, r, 0, p.lengthM)
    const h = p.lengthM / 2
    const area = Math.PI * r * r
    const ii = (Math.PI / 4) * r ** 4
    return {
      name: `${p.diameterMm} mm ${mat0.name} shaft, ${p.lengthM} m`,
      material: p.material, bought: false, massKg: mass, com: [0, 0, 0], ...geo,
      specificHeat: mat0.specificHeat,
      ports: [
        port('end-a', 'shaft', [-h, 0, 0], X, { diameterMm: p.diameterMm }),
        port('mid', 'shaft', [0, 0, 0], X, { diameterMm: p.diameterMm }),
        port('end-b', 'shaft', [h, 0, 0], X, { diameterMm: p.diameterMm }),
      ],
      section: { lengthM: p.lengthM, areaM2: area, iyM4: ii, izM4: ii, yMaxM: r, zMaxM: r },
      mechanical: { kind: 'rotor', spinInertia: geo.inertia[0], rotorPorts: ['end-a', 'mid', 'end-b'] },
    }
  },
)

/** Involute spur gear, 20° pressure angle: pitch radius = m·z/2. */
export const spurGear = define<{ teeth: number; moduleMm: number; faceWidthMm: number; boreMm: number; material: MaterialId }>(
  'spur-gear',
  { teeth: int(8, 400), moduleMm: num(0.3, 20), faceWidthMm: num(2, 300), boreMm: num(2, 300), material: mat('steel-4130', 'metal', 'polymer') },
  (p) => {
    const rp = (p.moduleMm * p.teeth) / 2 * MM
    const rb = (p.boreMm / 2) * MM
    if (rb >= rp - 1.25 * p.moduleMm * MM) throw new Error('spur-gear: bore larger than the root circle')
    const mat0 = material(p.material)
    const w = p.faceWidthMm * MM
    const mass = mat0.density * Math.PI * (rp * rp - rb * rb) * w
    const geo = cylinder(mass, rp, rb, w)
    return {
      name: `${p.teeth}T module ${p.moduleMm} ${mat0.name} spur gear`,
      material: p.material, bought: false, massKg: mass, com: [0, 0, 0], ...geo,
      specificHeat: mat0.specificHeat,
      ports: [
        port('bore', 'bearing', [0, 0, 0], X, { boreMm: p.boreMm }),
        port('teeth', 'gear-tooth', [0, 0, 0], X, { pitchRadiusM: rp, moduleMm: p.moduleMm, teeth: p.teeth, faceWidthMm: p.faceWidthMm }),
      ],
      mechanical: {
        kind: 'rotor', spinInertia: geo.inertia[0], rotorPorts: ['bore', 'teeth'],
        gear: { teeth: p.teeth, moduleMm: p.moduleMm, faceWidthMm: p.faceWidthMm, lewisY: lewisY(p.teeth) },
      },
    }
  },
)

export const pulley = define<{ radiusM: number; widthMm: number; boreMm: number; material: MaterialId }>(
  'pulley',
  { radiusM: num(0.005, 2), widthMm: num(3, 300), boreMm: num(2, 300), material: mat('al-6061-t6', 'metal', 'polymer') },
  (p) => {
    const rb = (p.boreMm / 2) * MM
    if (rb >= p.radiusM * 0.9) throw new Error('pulley: bore too large for the radius')
    const mat0 = material(p.material)
    const w = p.widthMm * MM
    const mass = mat0.density * Math.PI * (p.radiusM ** 2 - rb * rb) * w * 0.6
    const geo = cylinder(mass, p.radiusM, rb, w)
    return {
      name: `${(p.radiusM * 2000).toFixed(0)} mm ${mat0.name} pulley`,
      material: p.material, bought: true, massKg: mass, com: [0, 0, 0], ...geo,
      specificHeat: mat0.specificHeat,
      ports: [
        port('bore', 'bearing', [0, 0, 0], X, { boreMm: p.boreMm }),
        port('groove', 'cable', [0, 0, 0], X, { pitchRadiusM: p.radiusM }),
      ],
      mechanical: { kind: 'rotor', spinInertia: geo.inertia[0], rotorPorts: ['bore', 'groove'] },
    }
  },
)

/** Helical compression spring; coil mean diameter 6 wire diameters (spring index 6). k = G d⁴ / (8 D³ n). */
export const coilSpring = define<{ rateNPerM: number; freeLengthM: number; wireDiameterMm: number; material: MaterialId }>(
  'coil-spring',
  { rateNPerM: num(10, 1e7), freeLengthM: num(0.005, 2), wireDiameterMm: num(0.2, 40), material: mat('steel-grade5', 'metal') },
  (p) => {
    const mat0 = material(p.material)
    const d = p.wireDiameterMm * MM
    const D = 6 * d
    const shear = (mat0.youngsGPa * 1e9) / (2 * 1.3)
    const coils = (shear * d ** 4) / (8 * D ** 3 * p.rateNPerM)
    const mass = mat0.density * (Math.PI / 4) * d * d * Math.PI * D * (coils + 2)
    const h = p.freeLengthM / 2
    return {
      name: `${(p.rateNPerM / 1000).toFixed(1)} kN/m coil spring, ${coils.toFixed(1)} active coils`,
      material: p.material, bought: true, massKg: mass, com: [0, 0, 0],
      ...cylinder(mass, D / 2 + d / 2, D / 2 - d / 2, p.freeLengthM),
      specificHeat: mat0.specificHeat,
      ports: [port('end-a', 'mount', [-h, 0, 0], NX), port('end-b', 'mount', [h, 0, 0], X)],
      mechanical: { kind: 'spring', rateNPerM: p.rateNPerM, freeLengthM: p.freeLengthM },
    }
  },
)

/**
 * Winch drum with its wire rope. 6×19 IWRC improved plow steel: minimum breaking force ≈ 0.8 kN per mm²
 * of nominal diameter squared, rope mass ≈ 0.0039 kg/m per mm² (Wire Rope Users Manual, 4th ed.).
 */
export const cableDrum = define<{ radiusM: number; widthMm: number; boreMm: number; cableDiameterMm: number; cableLengthM: number; material: MaterialId }>(
  'cable-drum',
  { radiusM: num(0.01, 1), widthMm: num(10, 1000), boreMm: num(5, 200), cableDiameterMm: num(1, 40), cableLengthM: num(0.5, 500), material: mat('steel-4130', 'metal') },
  (p) => {
    const mat0 = material(p.material)
    const w = p.widthMm * MM
    const shell = mat0.density * 2 * Math.PI * p.radiusM * 0.006 * w
    const flanges = mat0.density * 2 * Math.PI * ((p.radiusM * 1.6) ** 2 - p.radiusM ** 2) * 0.005
    const rope = 0.0039 * p.cableDiameterMm ** 2 * p.cableLengthM
    const mass = shell + flanges + rope
    const geo = cylinder(mass, p.radiusM * 1.3, (p.boreMm / 2) * MM, w)
    const pitch = p.radiusM + (p.cableDiameterMm / 2) * MM
    return {
      name: `Winch drum ${(p.radiusM * 2000).toFixed(0)} mm with ${p.cableLengthM} m of ${p.cableDiameterMm} mm wire rope`,
      material: p.material, bought: false, massKg: mass, com: [0, 0, 0], ...geo,
      specificHeat: mat0.specificHeat,
      ports: [
        port('bore', 'bearing', [0, 0, 0], X, { boreMm: p.boreMm }),
        port('cable', 'cable', [0, pitch, 0], Z, { pitchRadiusM: pitch }),
      ],
      mechanical: {
        kind: 'rotor', spinInertia: geo.inertia[0], rotorPorts: ['bore', 'cable'],
        drum: { radiusM: pitch, cableBreakN: 800 * p.cableDiameterMm ** 2, cableLengthM: p.cableLengthM },
      },
    }
  },
)

/** One leaf of a butt hinge. Two leaves joined at their knuckles by a hinge connection make a hinge. */
export const hingeLeaf = define<{ pinDiameterMm: number; leafLengthMm: number; leafWidthMm: number; thicknessMm: number; material: MaterialId }>(
  'hinge-leaf',
  { pinDiameterMm: num(2, 40, 6.35), leafLengthMm: num(20, 1000, 100), leafWidthMm: num(10, 300, 40), thicknessMm: num(0.5, 12, 2.5), material: mat('steel-304', 'metal') },
  (p) => {
    const mat0 = material(p.material)
    const L = p.leafLengthMm * MM, W = p.leafWidthMm * MM, t = p.thicknessMm * MM
    const mass = mat0.density * L * W * t
    return {
      name: `${p.leafLengthMm} mm hinge leaf`,
      material: p.material, bought: true, massKg: mass, com: [0, 0, W / 2],
      ...box(mass, [L, t, W]),
      specificHeat: mat0.specificHeat,
      ports: [
        port('knuckle', 'bolt-hole', [0, 0, 0], X, { boltDiameterMm: p.pinDiameterMm, thicknessMm: p.leafLengthMm, seatM: 0 }),
        port('leaf', 'face', [0, -t / 2, W / 2], NY, { areaM2: L * W, tangent: X }),
        port('screw', 'bolt-hole', [0, 0, W * 0.6], Y, { boltDiameterMm: 4.8, thicknessMm: p.thicknessMm }),
      ],
    }
  },
)

/** Self-contained hand pump with reservoir and a release valve. */
export const handPump = define<{ flowLpm: number; reliefMPa: number }>(
  'hand-pump', { flowLpm: num(0.1, 3, 1.5), reliefMPa: num(1, 30, 8) },
  () => ({
    name: 'Hydraulic hand pump', bought: true, specificHeat: material('steel-4130').specificHeat, material: 'steel-4130',
    massKg: 3.6, com: [0, 0, 0], ...box(3.6, [0.28, 0.1, 0.1]),
    ports: [port('out', 'fluid', [0.14, 0, 0], X, { diameterMm: 6 }), port('base', 'face', [0, -0.05, 0], NY)],
  }),
)

/** Single acting cylinder with integral guide. Carriage slides along local X. */
export const hydraulicSlide = define<{ lengthM: number; boreMm: number }>(
  'hydraulic-slide', { lengthM: num(0.15, 3, 0.9), boreMm: num(8, 80, 20) },
  p => {
    const d = (p.boreMm + 12) * MM
    const mass = material('steel-4130').density * (d * d - Math.PI * (p.boreMm * MM / 2) ** 2) * p.lengthM
    return {
      name: 'Hydraulic lift rail', bought: true, specificHeat: material('steel-4130').specificHeat, material: 'steel-4130',
      massKg: mass, com: [0, 0, 0], ...box(mass, [p.lengthM, d, d]),
      ports: [
        port('in', 'fluid', [-p.lengthM / 2 + 0.04, 0, d / 2], Z, { diameterMm: 6 }),
        port('track', 'face', [0, d / 2, 0], Y, { tangent: X }),
        port('base', 'face', [0, -d / 2, 0], NY, { tangent: X }),
      ],
    }
  },
)

/** Linear rail (fixed member of a slide). */
export const linearRail = define<{ lengthM: number; widthMm: number; material: MaterialId }>(
  'linear-rail',
  { lengthM: num(0.05, 6), widthMm: num(5, 100, 20), material: mat('steel-4130', 'metal') },
  (p) => {
    const mat0 = material(p.material)
    const w = p.widthMm * MM
    const mass = mat0.density * w * w * 0.7 * p.lengthM
    return {
      name: `${p.widthMm} mm linear rail, ${p.lengthM} m`,
      material: p.material, bought: true, massKg: mass, com: [0, 0, 0],
      ...box(mass, [p.lengthM, w * 0.8, w]),
      specificHeat: mat0.specificHeat,
      ports: [
        port('track', 'face', [0, w * 0.4, 0], Y, { areaM2: p.lengthM * w, tangent: X }),
        port('base', 'face', [0, -w * 0.4, 0], NY, { areaM2: p.lengthM * w, tangent: X }),
      ],
      section: { lengthM: p.lengthM, areaM2: w * w * 0.7, iyM4: w ** 4 / 14, izM4: w ** 4 / 16, yMaxM: w * 0.4, zMaxM: w / 2 },
    }
  },
)

/** Linear carriage running on a rail (recirculating balls: μ ≈ 0.003). */
export const linearCarriage = define<{ widthMm: number; lengthMm: number }>(
  'linear-carriage',
  { widthMm: num(5, 100, 20), lengthMm: num(10, 300, 60) },
  (p) => {
    const w = p.widthMm * MM * 2, l = p.lengthMm * MM
    const mass = material('steel-52100').density * w * l * w * 0.3 * 0.5
    return {
      name: `Linear carriage for ${p.widthMm} mm rail`,
      material: 'steel-52100', bought: true, massKg: mass, com: [0, 0, 0],
      ...box(mass, [l, w * 0.3, w]),
      specificHeat: material('steel-52100').specificHeat,
      ports: [
        port('track', 'face', [0, -w * 0.15, 0], NY, { areaM2: l * w, tangent: X }),
        port('top', 'face', [0, w * 0.15, 0], Y, { areaM2: l * w, tangent: X }),
      ],
    }
  },
)

// ───────────────────────────────── electrical ─────────────────────────────────

/**
 * Lead-acid (flooded SLI/deep cycle, 2.0 V/cell, about 40 Wh/kg, 2.2 kg/L) or vented NiCd (1.2 V/cell,
 * about 35 Wh/kg, 1.8 kg/L), per Linden & Reddy, Handbook of Batteries (3rd ed. 2002), chs. 23 and 27.
 * Default internal resistance per cell ≈ 0.06 Ω·Ah / capacity (a 12 V 60 Ah battery ≈ 6 mΩ).
 */
export const battery = define<{ chemistry: string; nominalV: number; capacityAh: number; internalOhm: number }>(
  'battery',
  { chemistry: oneOf(['lead-acid', 'nicd'], 'lead-acid'), nominalV: num(1.2, 120), capacityAh: num(0.1, 2000), internalOhm: num(0, 10, 0) },
  (p) => {
    const lead = p.chemistry === 'lead-acid'
    const cellV = lead ? 2 : 1.2
    const cells = Math.max(1, Math.round(p.nominalV / cellV))
    const internalOhm = p.internalOhm > 0 ? p.internalOhm : (cells * (lead ? 0.06 : 0.05)) / p.capacityAh
    const wh = p.nominalV * p.capacityAh
    const mass = wh / (lead ? 40 : 35)
    const geo = boxFromVolume(mass, lead ? 2200 : 1800, [1.4, 1.1, 1])
    const [sx, sy] = geo.shape.kind === 'box' ? geo.shape.size : [0, 0, 0]
    return {
      name: `${p.nominalV} V ${p.capacityAh} Ah ${lead ? 'lead-acid' : 'NiCd'} battery`,
      material: lead ? 'lead' : 'steel-304', bought: true, massKg: mass, com: [0, 0, 0], ...geo,
      specificHeat: lead ? 900 : 1000, // whole-battery figure, plates plus electrolyte (Linden ch. 3)
      ports: [
        port('pos', 'wire-pos', [sx * 0.35, sy / 2, 0], Y),
        port('neg', 'wire-neg', [-sx * 0.35, sy / 2, 0], Y),
        port('base', 'face', [0, -sy / 2, 0], NY, { areaM2: sx * (geo.shape.kind === 'box' ? geo.shape.size[2] : 0) }),
      ],
      electrical: { kind: 'battery', chemistry: lead ? 'lead-acid' : 'nicd', nominalV: p.nominalV, capacityAh: p.capacityAh, internalOhm, cells },
    }
  },
)

// Workshop drives. The shaft and the housing are distinct ports. Inertia includes
// the flywheel or chuck. The 120 V cord goes to the shop panel, outside the DC nets.
function rotatingUnit(
  name: string,
  massKg: number,
  length: number,
  radius: number,
  journal: number,
  input: boolean,
  inertia: number,
): Built {
  const face = (length / 2 + 0.02) * (input ? -1 : 1)
  return {
    name,
    material: 'steel-4130',
    bought: true,
    massKg,
    com: [0, 0, 0],
    ...cylinder(massKg, radius, 0, length),
    specificHeat: 470,
    ports: [
      input
        ? port('hub', 'bearing', [face, 0, 0], X, { boreMm: journal })
        : port('shaft', 'shaft', [face, 0, 0], X, { diameterMm: journal }),
      port('foot', 'face', [0, -radius, 0], NY, { areaM2: length * radius }),
    ],
    mechanical: { kind: 'rotor', spinInertia: inertia, rotorPorts: [input ? 'hub' : 'shaft'] },
  }
}

export const petrolEngine = define<{ displacementCc: number; governorRpm: number; shaftMm: number }>(
  'petrol-engine',
  { displacementCc: num(35, 300, 140), governorRpm: num(1200, 4200, 3600), shaftMm: num(8, 40, 20) },
  (p) =>
    rotatingUnit(
      `${p.displacementCc} cc four-stroke`,
      3 + p.displacementCc * 0.06,
      0.26,
      0.135,
      p.shaftMm,
      false,
      p.displacementCc * 0.000085,
    ),
)
export const inverterAlternator = define<{ ratingW: number; ratedRpm: number; boreMm: number }>(
  'inverter-alternator',
  { ratingW: num(200, 3000, 1800), ratedRpm: num(600, 6000, 3200), boreMm: num(8, 40, 20) },
  (p) => rotatingUnit(`${p.ratingW} W inverter alternator`, 1.8 + p.ratingW * 0.003, 0.2, 0.105, p.boreMm, true, p.ratingW * 0.000003),
)
export const inductionMotor = define<{ ratingW: number; polePairs: number; shaftMm: number }>(
  'induction-motor',
  { ratingW: num(150, 2400, 650), polePairs: int(1, 6, 2), shaftMm: num(8, 40, 20) },
  (p) =>
    rotatingUnit(
      `${p.ratingW} W · ${p.polePairs * 2} pole motor`,
      2 + p.ratingW * 0.006,
      0.22,
      0.09,
      p.shaftMm,
      false,
      p.ratingW * 0.000006,
    ),
)
export const toolSpindle = define<{ operation: 'drill' | 'mill' | 'lathe'; boreMm: number; chuckMm: number }>(
  'tool-spindle',
  { operation: oneOf(['drill', 'mill', 'lathe'], 'drill'), boreMm: num(8, 40, 20), chuckMm: num(50, 200, 90) },
  (p) => {
    const r = p.chuckMm / 2000,
      mass = 1.3 + 900 * r * r
    return rotatingUnit(`${p.chuckMm} mm ${p.operation} spindle`, mass, 0.17, r, p.boreMm, true, (mass * r * r) / 2)
  },
)
export const weldingDynamo = define<{ boreMm: number; arcAmps: number }>(
  'welding-dynamo',
  { boreMm: num(8, 40, 20), arcAmps: num(45, 110, 70) },
  (p) => rotatingUnit(`${p.arcAmps} A welding dynamo`, 3 + p.arcAmps * 0.075, 0.24, 0.105, p.boreMm, true, 0.005),
)
export const shopRam = define<{ operation: 'press' | 'hoist'; boreMm: number }>(
  'shop-ram',
  { operation: oneOf(['press', 'hoist'], 'press'), boreMm: num(12, 70, 40) },
  (p) => {
    const massKg = 2 + p.boreMm * 0.08
    return {
      name: `${p.boreMm} mm ${p.operation} ram`,
      material: 'steel-4130',
      bought: true,
      massKg,
      com: [0, 0, 0],
      ...box(massKg, [0.12, 0.36, 0.12]),
      specificHeat: 470,
      ports: [port('in', 'fluid', [0, 0.12, 0.06], Z, { diameterMm: 6 }), port('mount', 'face', [0, -0.18, 0], NY)],
    }
  },
)

function machineBody(massKg: number, shaftMm: number, extraPorts: Port[]) {
  // A permanent-magnet machine: about 4,500 kg/m³ overall, length 1.6 × diameter.
  const vol = massKg / 4500
  const r = Math.cbrt(vol / (Math.PI * 3.2))
  const len = 3.2 * r
  const geo = cylinder(massKg, r, 0, len)
  // Armature: about 35 % of the mass at 0.6 of the frame radius.
  const spinInertia = 0.5 * 0.35 * massKg * (0.6 * r) ** 2
  return {
    geo, spinInertia,
    ports: [
      port('shaft', 'shaft', [len / 2 + 0.03, 0, 0], X, { diameterMm: shaftMm }),
      port('mount', 'face', [0, -r, 0], NY, { areaM2: len * r }),
      port('pos', 'wire-pos', [-len / 2, r * 0.5, 0], NX),
      port('neg', 'wire-neg', [-len / 2, -r * 0.5, 0], NX),
      ...extraPorts,
    ],
  }
}

/** Permanent-magnet DC motor. Kt = Ke = 60 / (2π·Kv) N·m/A; back-EMF = Ke·ω. */
export const dcMotor = define<{ kvRpmPerV: number; armatureOhm: number; maxCurrentA: number; massKg: number; shaftMm: number }>(
  'dc-motor',
  { kvRpmPerV: num(1, 10000), armatureOhm: num(0.0005, 100), maxCurrentA: num(0.1, 2000), massKg: num(0.05, 500, 5), shaftMm: num(2, 80, 12.7) },
  (p) => {
    const b = machineBody(p.massKg, p.shaftMm, [])
    return {
      name: `DC motor ${p.kvRpmPerV} rpm/V, ${p.maxCurrentA} A`,
      material: 'steel-4130', bought: true, massKg: p.massKg, com: [0, 0, 0], ...b.geo,
      specificHeat: 460, // iron and copper
      ports: b.ports,
      electrical: { kind: 'machine', role: 'motor', kvRpmPerV: p.kvRpmPerV, armatureOhm: p.armatureOhm, maxCurrentA: p.maxCurrentA, blockingDiode: false },
      mechanical: { kind: 'rotor', spinInertia: b.spinInertia, rotorPorts: ['shaft'] },
      maxTempC: 155, // class F winding insulation (NEMA MG 1)
    }
  },
)

/** Permanent-magnet DC generator with a blocking diode (a wind charger's cut-out). */
export const dcGenerator = define<{ kvRpmPerV: number; armatureOhm: number; maxCurrentA: number; massKg: number; shaftMm: number; blockingDiode: boolean }>(
  'dc-generator',
  { kvRpmPerV: num(1, 10000), armatureOhm: num(0.0005, 100), maxCurrentA: num(0.1, 2000), massKg: num(0.05, 500, 12), shaftMm: num(2, 80, 19.05), blockingDiode: bool(true) },
  (p) => {
    const b = machineBody(p.massKg, p.shaftMm, [])
    return {
      name: `DC generator ${p.kvRpmPerV} rpm/V, ${p.maxCurrentA} A`,
      material: 'steel-4130', bought: true, massKg: p.massKg, com: [0, 0, 0], ...b.geo,
      specificHeat: 460,
      ports: b.ports,
      electrical: { kind: 'machine', role: 'generator', kvRpmPerV: p.kvRpmPerV, armatureOhm: p.armatureOhm, maxCurrentA: p.maxCurrentA, blockingDiode: p.blockingDiode },
      mechanical: { kind: 'rotor', spinInertia: b.spinInertia, rotorPorts: ['shaft'] },
      maxTempC: 155,
    }
  },
)

/**
 * Horizontal-axis wind rotor with carved Sitka spruce blades (the home-built chargers of the era).
 * Cp(λ) = Cp,max·(2λ/λ* − (λ/λ*)²): zero at standstill and at runaway 2λ*, peak at λ*.
 * Hub bore on the spin axis (+X), rotor plane at the origin.
 */
export const windRotor = define<{ radiusM: number; blades: number; boreMm: number; cpMax: number; tsrOpt: number }>(
  'wind-rotor',
  { radiusM: num(0.2, 30), blades: int(1, 8, 3), boreMm: num(5, 200, 19.05), cpMax: num(0.05, 0.593, 0.4), tsrOpt: num(0, 14, 0) },
  (p) => {
    const spruce = material('sitka-spruce')
    const L = p.radiusM * 0.88
    const chord = 0.08 * p.radiusM
    const blade = spruce.density * L * chord * 0.12 * chord * 0.7 * 1.0
    const hub = material('steel-4130').density * Math.PI * (0.12 * p.radiusM) ** 2 * 0.03
    const mass = p.blades * blade + hub
    const spin = p.blades * blade * (p.radiusM ** 2 * 0.36) + 0.5 * hub * (0.12 * p.radiusM) ** 2
    const tsrOpt = p.tsrOpt > 0 ? p.tsrOpt : p.blades <= 2 ? 7.5 : p.blades === 3 ? 6 : 4
    return {
      name: `${p.blades}-blade ${(p.radiusM * 2).toFixed(1)} m spruce wind rotor`,
      material: 'sitka-spruce', bought: false, massKg: mass, com: [0, 0, 0],
      inertia: diag3(spin, spin / 2, spin / 2),
      shape: { kind: 'cylinder', radius: p.radiusM, innerRadius: 0, length: chord },
      surfaceAreaM2: p.blades * 2 * L * chord,
      specificHeat: spruce.specificHeat,
      ports: [port('hub', 'bearing', [0, 0, 0], X, { boreMm: p.boreMm })],
      mechanical: { kind: 'rotor', spinInertia: spin, rotorPorts: ['hub'], turbine: { radiusM: p.radiusM, blades: p.blades, cpMax: p.cpMax, tsrOpt } },
      // Rotor thrust at peak power ≈ 8/9 of the swept area (actuator disc at a = 1/3).
      dragAreaM2: (8 / 9) * Math.PI * p.radiusM ** 2,
    }
  },
)

/** Framed glass monocrystalline module (1997: about 12 % efficient, 11 kg/m²), 36 cells. */
export const solarPanel = define<{ watts: number; nominalV: number }>(
  'solar-panel',
  { watts: num(1, 1000), nominalV: num(6, 48, 12) },
  (p) => {
    const area = p.watts / (1000 * 0.12)
    const vmp = p.nominalV * 17 / 12, voc = p.nominalV * 21 / 12
    const side = Math.sqrt(area / 2)
    const mass = 11 * area
    return {
      name: `${p.watts} W ${p.nominalV} V solar module`,
      material: 'al-6061-t6', bought: true, massKg: mass, com: [0, 0, 0],
      ...box(mass, [2 * side, 0.035, side]),
      specificHeat: 800,
      ports: [
        port('pos', 'wire-pos', [0, -0.0175, side * 0.3], NY),
        port('neg', 'wire-neg', [0, -0.0175, -side * 0.3], NY),
        port('mount', 'face', [0, -0.0175, 0], NY, { areaM2: area, tangent: X }),
        port('face', 'face', [0, 0.0175, 0], Y, { areaM2: area, tangent: X }),
      ],
      electrical: { kind: 'solar', iscA: (p.watts / vmp) * 1.08, vocV: voc, vmpV: vmp, areaM2: area },
      snowAreaM2: area,
      dragAreaM2: 1.2 * area,
    }
  },
)

/** Stranded copper wire with PVC jacket (rated 105 °C). R = ρL/A from AWG. */
export const copperWire = define<{ awg: number; lengthM: number }>(
  'copper-wire',
  { awg: int(AWG_RANGE.min, AWG_RANGE.max), lengthM: num(0.01, 1000) },
  (p) => {
    const d = awgDiameterM(p.awg)
    const mass = wireRunMassKg(p.awg, p.lengthM)
    return {
      name: `${p.awg} AWG copper wire, ${p.lengthM} m`,
      material: 'copper', bought: true, massKg: mass, com: [0, 0, 0],
      ...cylinder(mass, d / 2 + 0.0008, 0, Math.min(p.lengthM, 0.3)),
      surfaceAreaM2: Math.PI * (d + 0.0016) * p.lengthM,
      specificHeat: material('copper').specificHeat,
      ports: [port('a', 'wire-pos', [-0.15, 0, 0], NX, { gaugeAwg: p.awg }), port('b', 'wire-neg', [0.15, 0, 0], X, { gaugeAwg: p.awg })],
      electrical: { kind: 'conductor', awg: p.awg, lengthM: p.lengthM },
      maxTempC: 105,
    }
  },
)

const smallBox = (mass: number, size: Vec3) => box(mass, size)
function twoTerminal(size: Vec3, extra: Port[] = []): Port[] {
  return [
    port('in', 'wire-pos', [-size[0] / 2, 0, 0], NX),
    port('out', 'wire-neg', [size[0] / 2, 0, 0], X),
    port('mount', 'face', [0, -size[1] / 2, 0], NY, { areaM2: size[0] * size[2] }),
    ...extra,
  ]
}

export const toggleSwitch = define<{ ratingA: number; on: boolean }>(
  'toggle-switch',
  { ratingA: num(0.1, 500, 20), on: bool(false) },
  (p) => ({
    name: `${p.ratingA} A toggle switch`,
    material: 'copper', bought: true, massKg: 0.04, com: [0, 0, 0], ...smallBox(0.04, [0.03, 0.03, 0.015]),
    specificHeat: 600, ports: twoTerminal([0.03, 0.03, 0.015]),
    electrical: { kind: 'switch', closed: p.on, ratingA: p.ratingA },
  }),
)

/**
 * Electromechanical relay: closes its contacts when its command signal is above 0.5. With cycleS > 0
 * it time-proportions instead (closed for the commanded fraction of each cycle), as heater controls do.
 * On lost or invalid command it falls to its declared fail-safe state.
 */
export const relay = define<{ ratingA: number; cycleS: number; failSafe: string }>(
  'relay',
  { ratingA: num(0.1, 500, 30), cycleS: num(0, 600, 0), failSafe: oneOf(['open', 'closed'], 'open') },
  (p) => ({
    name: `${p.ratingA} A relay`,
    material: 'copper', bought: true, massKg: 0.06, com: [0, 0, 0], ...smallBox(0.06, [0.03, 0.03, 0.03]),
    specificHeat: 600,
    ports: twoTerminal([0.03, 0.03, 0.03], [port('command', 'signal-in', [0, 0.015, 0], Y)]),
    electrical: { kind: 'relay', ratingA: p.ratingA, cycleS: p.cycleS, failSafe: p.failSafe as 'open' | 'closed' },
  }),
)

/** Blade fuse. Element drop about 0.1 V at rating (SAE J1284); blows at 1.35× rating within an hour. */
export const fuse = define<{ ratingA: number }>(
  'fuse',
  { ratingA: num(0.1, 1000) },
  (p) => ({
    name: `${p.ratingA} A fuse`,
    material: 'copper', bought: true, massKg: 0.01, com: [0, 0, 0], ...smallBox(0.01, [0.02, 0.02, 0.005]),
    specificHeat: 500, ports: twoTerminal([0.02, 0.02, 0.005]),
    electrical: { kind: 'fuse', ratingA: p.ratingA, coldOhm: 0.1 / p.ratingA },
  }),
)

/** Open-coil resistive heater with a steel convector body. Watts at a voltage = V²/R. */
export const electricHeater = define<{ ohms: number; nominalV: number; massKg: number }>(
  'electric-heater',
  { ohms: num(0.05, 10000), nominalV: num(1, 480, 24), massKg: num(0.2, 100, 3) },
  (p) => {
    const geo = box(p.massKg, [0.4, 0.3, 0.1])
    const ratedW = (p.nominalV * p.nominalV) / p.ohms
    return {
      name: `${ratedW.toFixed(0)} W (${p.ohms} Ω) electric heater`,
      material: 'steel-4130', bought: true, massKg: p.massKg, com: [0, 0, 0], ...geo,
      surfaceAreaM2: 0.6, // finned convector
      specificHeat: material('steel-4130').specificHeat,
      ports: twoTerminal([0.4, 0.3, 0.1]),
      electrical: { kind: 'load', role: 'heater', hotOhms: p.ohms, nominalV: p.nominalV, ratedW, lumensPerW: 0 },
      maxTempC: 400,
    }
  },
)

/**
 * Shunt (diversion) charge regulator with its dump resistors: above its set voltage it bleeds the
 * surplus into its own resistor bank, so a wind charger is never left unloaded and the battery is not
 * boiled. 2.35 V/cell for lead-acid (28.2 V on a 24 V bank).
 */
export const shuntRegulator = define<{ setV: number; maxA: number; nominalV: number }>(
  'shunt-regulator',
  { setV: num(1, 200, 28.2), maxA: num(0.1, 500, 60), nominalV: num(1, 200, 24) },
  (p) => ({
    name: `${p.maxA} A diversion regulator at ${p.setV} V`,
    material: 'steel-4130', bought: true, massKg: 4, com: [0, 0, 0], ...box(4, [0.3, 0.2, 0.12]),
    surfaceAreaM2: 1.2, // finned dump-resistor grid
    specificHeat: 500,
    ports: [
      port('pos', 'wire-pos', [-0.15, 0.05, 0], NX),
      port('neg', 'wire-neg', [-0.15, -0.05, 0], NX),
      port('mount', 'face', [0, -0.1, 0], NY, { areaM2: 0.036 }),
    ],
    electrical: { kind: 'shunt', setV: p.setV, maxA: p.maxA, slopeAPerV: p.maxA / 0.5 },
    maxTempC: 350,
  }),
)

/** Tungsten-halogen work lamp: hot resistance V²/P, about 20 lm/W at rated volts. */
export const halogenLamp = define<{ watts: number; nominalV: number }>(
  'halogen-lamp',
  { watts: num(1, 2000, 55), nominalV: num(1, 240, 12) },
  (p) => ({
    name: `${p.watts} W ${p.nominalV} V halogen work lamp`,
    material: 'steel-4130', bought: true, massKg: 0.6, com: [0, 0, 0], ...box(0.6, [0.15, 0.12, 0.08]),
    specificHeat: 500, ports: twoTerminal([0.15, 0.12, 0.08]),
    electrical: { kind: 'load', role: 'lamp', hotOhms: (p.nominalV * p.nominalV) / p.watts, nominalV: p.nominalV, ratedW: p.watts, lumensPerW: 20 },
  }),
)

// Signal electronics: a small box with supply terminals, valid while its supply is above 75 % of nominal.
function electronics(name: string, nominalV: number, supplyW: number, ports: Port[], extra: Pick<PartSpec, 'control'>): Built {
  return {
    name, material: 'copper', bought: true, massKg: 0.05, com: [0, 0, 0], ...box(0.05, [0.08, 0.05, 0.04]),
    specificHeat: 900,
    ports: [
      port('pos', 'wire-pos', [-0.04, 0.01, 0], NX),
      port('neg', 'wire-neg', [-0.04, -0.01, 0], NX),
      port('mount', 'face', [0, -0.025, 0], NY, { areaM2: 0.0032 }),
      ...ports,
    ],
    electrical: { kind: 'electronics', nominalV, supplyW, minSupplyV: 0.75 * nominalV },
    ...extra,
  }
}
const out = () => port('out', 'signal-out', [0.04, 0, 0], X)
const inp = (id = 'in') => port(id, 'signal-in', [0, 0.025, 0], Y)

function sensorDef(type: string, measures: SensorQuantity, label: string) {
  return define<{ nominalV: number }>(type, { nominalV: num(3, 48, 12) }, (p) =>
    electronics(label, p.nominalV, 0.02, [out()], { control: { kind: 'sensor', measures } }),
  )
}
/** NTC thermistor probe: reads its own temperature (so place it where you want to measure). */
export const thermistor = sensorDef('thermistor', 'temperature', 'NTC thermistor temperature sensor')
export const pressureSensor = sensorDef('pressure-sensor', 'pressure', 'Barometric pressure sensor')
/** Cup anemometer: reads the wind where it stands (zero indoors). */
export const anemometer = sensorDef('anemometer', 'wind', 'Cup anemometer')
/** Reads the voltage across its own supply terminals. */
export const voltageSensor = sensorDef('voltage-sensor', 'voltage', 'Voltage sensor')
/** Magnetic pickup: reads the rpm of the rotating part its mount port is fixed to. */
export const rpmSensor = sensorDef('rpm-sensor', 'rpm', 'Magnetic rpm pickup')

export const comparator = define<{ threshold: number; hysteresis: number; invert: boolean; nominalV: number }>(
  'comparator',
  { threshold: num(-1e9, 1e9), hysteresis: num(0, 1e9, 0), invert: bool(false), nominalV: num(3, 48, 12) },
  (p) => electronics(`Comparator at ${p.threshold}`, p.nominalV, 0.1, [inp(), out()], {
    control: { kind: 'comparator', threshold: p.threshold, hysteresis: p.hysteresis, invert: p.invert },
  }),
)

export const timer = define<{ mode: string; periodS: number; onS: number; nominalV: number }>(
  'timer',
  { mode: oneOf(['interval', 'delay'], 'interval'), periodS: num(0.01, 86400, 60), onS: num(0, 86400, 10), nominalV: num(3, 48, 12) },
  (p) => electronics(`${p.mode} timer`, p.nominalV, 0.1, [inp(), out()], {
    control: { kind: 'timer', mode: p.mode as 'interval' | 'delay', periodS: p.periodS, onS: p.onS },
  }),
)

export const pidController = define<{ setpoint: number; kp: number; ki: number; kd: number; outMin: number; outMax: number; nominalV: number }>(
  'pid-controller',
  { setpoint: num(-1e9, 1e9), kp: num(-1e6, 1e6), ki: num(-1e6, 1e6, 0), kd: num(-1e6, 1e6, 0), outMin: num(-1e9, 1e9, 0), outMax: num(-1e9, 1e9, 1), nominalV: num(3, 48, 12) },
  (p) => {
    if (!(p.outMin < p.outMax)) throw new Error('pid-controller: outMin must be below outMax')
    return electronics(`PID controller, setpoint ${p.setpoint}`, p.nominalV, 0.3, [inp('pv'), out()], {
      control: { kind: 'pid', setpoint: p.setpoint, kp: p.kp, ki: p.ki, kd: p.kd, outMin: p.outMin, outMax: p.outMax },
    })
  },
)

/** VHF homing beacon: transmits while powered (and keyed, if its key input is wired). */
export const vhfBeacon = define<{ frequencyMHz: number; transmitW: number; nominalV: number }>(
  'vhf-beacon',
  { frequencyMHz: num(30, 300, 121.5), transmitW: num(0.01, 100, 1), nominalV: num(3, 48, 12) },
  (p) => {
    // Class-C transmitter about 40 % efficient, plus 1 W of receiver and keyer.
    const b = electronics(`${p.frequencyMHz} MHz VHF beacon`, p.nominalV, 1 + p.transmitW / 0.4, [inp('key')], {
      control: { kind: 'beacon', frequencyMHz: p.frequencyMHz, transmitW: p.transmitW },
    })
    return { ...b, massKg: 1.2, ...box(1.2, [0.2, 0.08, 0.15]), ports: [...b.ports, port('antenna', 'mount', [0, 0.04, 0], Y)] }
  },
)

// ───────────────────────────────── wilderness & homestead ─────────────────────────────────

/**
 * Cast-iron box stove (non-catalytic, 1990s EPA Phase II, about 60 % efficient). Seasoned birch or
 * spruce at 20 % moisture gives about 15.5 MJ/kg (USDA FPL Techline "Fuel value calculator").
 */
export const woodStove = define<{ fuelKg: number; burnRateKgPerHr: number; lit: boolean; massKg: number }>(
  'wood-stove',
  { fuelKg: num(0, 50, 8), burnRateKgPerHr: num(0.2, 8, 1.5), lit: bool(true), massKg: num(20, 400, 110) },
  (p) => {
    const geo = box(p.massKg, [0.6, 0.6, 0.45])
    return {
      name: `Cast-iron wood stove, ${p.burnRateKgPerHr} kg/h`,
      material: 'cast-iron', bought: true, massKg: p.massKg + p.fuelKg, com: [0, 0, 0], ...geo,
      specificHeat: material('cast-iron').specificHeat,
      ports: [
        port('base', 'face', [0, -0.3, 0], NY, { areaM2: 0.27, tangent: X }),
        port('flue', 'fluid', [0, 0.3, 0], Y, { diameterMm: 152 }),
        port('damper', 'signal-in', [0.3, 0.2, 0], X),
      ],
      combustion: { fuelKg: p.fuelKg, burnRateKgPerHr: p.burnRateKgPerHr, heatValueJPerKg: 15.5e6, efficiency: 0.6, lit: p.lit },
      maxTempC: 760, // gray iron over-fire: cracking and warping
    }
  },
)

/** The interior air of a shelter. Its air is buoyant, so it carries no weight. */
export const airSpace = define<{ volumeM3: number; airChangesPerHour: number }>(
  'air-space',
  { volumeM3: num(0.1, 5000), airChangesPerHour: num(0, 20, 0.5) },
  (p) => ({
    name: `${p.volumeM3} m³ enclosed air space`,
    material: 'mineral-wool', bought: false, massKg: 0, com: [0, 0, 0],
    inertia: diag3(0, 0, 0), shape: { kind: 'box', size: [Math.cbrt(p.volumeM3), Math.cbrt(p.volumeM3), Math.cbrt(p.volumeM3)] },
    surfaceAreaM2: 0, specificHeat: 1005,
    ports: [port('envelope', 'mount', [0, 0, 0], Y), port('interior', 'mount', [0, 0, 0], Y)],
    zone: { volumeM3: p.volumeM3, airChangesPerHour: p.airChangesPerHour },
  }),
)

/** Wall tent: 12 oz canvas on a frame of 6061 poles (ridge, eaves, legs, rafters). */
export const canvasTent = define<{ widthM: number; depthM: number; wallHeightM: number; ridgeHeightM: number; poleOdMm: number }>(
  'canvas-tent',
  { widthM: num(1, 10, 3), depthM: num(1, 15, 4), wallHeightM: num(0.5, 3, 1.5), ridgeHeightM: num(1, 5, 2.5), poleOdMm: num(10, 60, 25.4) },
  (p) => {
    if (p.ridgeHeightM <= p.wallHeightM) throw new Error('canvas-tent: ridge must be above the walls')
    const rafter = Math.hypot(p.widthM / 2, p.ridgeHeightM - p.wallHeightM)
    const poles = 3 * p.depthM + 4 * p.wallHeightM + 4 * rafter
    const ro = (p.poleOdMm / 2) * MM, ri = ro - 0.0016
    const frame = material('al-6061-t6').density * Math.PI * (ro * ro - ri * ri) * poles
    const canvasArea = 2 * p.depthM * (p.wallHeightM + rafter) + 2 * (p.widthM * p.wallHeightM + (p.widthM * (p.ridgeHeightM - p.wallHeightM)) / 2)
    const t = 0.0006
    const canvas = material('cotton-canvas').density * canvasArea * t
    const mass = frame + canvas
    return {
      name: `${p.widthM} × ${p.depthM} m canvas wall tent`,
      material: 'cotton-canvas', bought: true, massKg: mass, com: [0, p.wallHeightM * 0.7, 0],
      ...box(mass, [p.depthM, p.ridgeHeightM, p.widthM]),
      specificHeat: (frame * 896 + canvas * 1300) / mass,
      ports: [
        port('base', 'face', [0, 0, 0], NY, { areaM2: p.widthM * p.depthM, tangent: X }),
        port('stove-jack', 'fluid', [p.depthM / 4, p.ridgeHeightM * 0.9, p.widthM / 4], Y, { diameterMm: 152 }),
        port('stake-1', 'mount', [-p.depthM / 2, 0, -p.widthM / 2], NY),
        port('stake-2', 'mount', [p.depthM / 2, 0, -p.widthM / 2], NY),
        port('stake-3', 'mount', [p.depthM / 2, 0, p.widthM / 2], NY),
        port('stake-4', 'mount', [-p.depthM / 2, 0, p.widthM / 2], NY),
      ],
      envelope: { areaM2: canvasArea, conductanceWPerM2K: material('cotton-canvas').thermalConductivity / t },
      snowAreaM2: p.widthM * p.depthM,
      dragAreaM2: 1.2 * p.depthM * p.ridgeHeightM,
    }
  },
)

/**
 * Nylon-dyed cotton windsock on a swivel spindle (FAA AC 150/5345-27: 18 in throat, 8 ft long for
 * the small size). Full drag at a stiff breeze: Cd ≈ 0.7 on throat area × length/throat.
 */
export const windsock = define<{ lengthM: number; throatDiameterM: number }>(
  'windsock',
  { lengthM: num(0.5, 6, 2.44), throatDiameterM: num(0.1, 1.5, 0.457) },
  (p) => {
    const area = Math.PI * p.throatDiameterM * 0.75 * p.lengthM
    const mass = material('cotton-canvas').density * area * 0.0004 + 1.5 // fabric plus throat frame and spindle
    return {
      name: `${p.lengthM} m windsock`,
      material: 'cotton-canvas', bought: true, massKg: mass, com: [p.lengthM / 2, 0, 0],
      ...box(mass, [p.lengthM, p.throatDiameterM, p.throatDiameterM]),
      specificHeat: 1300,
      ports: [port('spindle', 'shaft', [0, -p.throatDiameterM / 2 - 0.15, 0], NY, { diameterMm: 25 })],
      dragAreaM2: 0.7 * Math.PI * (p.throatDiameterM / 2) ** 2 * 3,
    }
  },
)

/** Orange rubber runway cone marker. */
export const runwayCone = define<{ heightM: number }>(
  'runway-cone',
  { heightM: num(0.2, 1.5, 0.71) },
  (p) => {
    const mass = 2.8 * (p.heightM / 0.71) ** 2
    return {
      name: `${Math.round(p.heightM * 1000)} mm runway cone`,
      material: 'natural-rubber', bought: true, massKg: mass, com: [0, -p.heightM / 4, 0],
      ...box(mass, [p.heightM * 0.5, p.heightM, p.heightM * 0.5]),
      specificHeat: material('natural-rubber').specificHeat,
      ports: [port('base', 'face', [0, -p.heightM / 2, 0], NY, { areaM2: (p.heightM * 0.5) ** 2, tangent: X })],
      dragAreaM2: 0.5 * 0.25 * p.heightM * p.heightM,
    }
  },
)

const FUEL_DENSITY: Record<string, number> = { avgas: 0.72, diesel: 0.84, kerosene: 0.8, gasoline: 0.74 }

/** Steel fuel drum or tank (55 US gal drum = 208 L, 1.2 mm shell). The fuel sits at the bottom. */
export const fuelDrum = define<{ capacityL: number; fuelL: number; fuel: string; material: MaterialId }>(
  'fuel-drum',
  { capacityL: num(1, 50000, 208), fuelL: num(0, 50000, 0), fuel: oneOf(Object.keys(FUEL_DENSITY), 'avgas'), material: mat('steel-4130', 'metal') },
  (p) => {
    if (p.fuelL > p.capacityL) throw new Error('fuel-drum: more fuel than capacity')
    const V = p.capacityL / 1000
    const r = Math.cbrt(V / (Math.PI * 2.4)) // height 1.5 × diameter
    const h = 2.4 * r
    const t = 0.0012
    const shell = material(p.material).density * (2 * Math.PI * r * h + 2 * Math.PI * r * r) * t
    const fuelKg = p.fuelL * FUEL_DENSITY[p.fuel]
    const fill = (p.fuelL / 1000) / (Math.PI * r * r)
    const mass = shell + fuelKg
    // Axis vertical: the drum stands on its base. Fuel centroid at fill/2 above the base.
    const comY = mass > 0 ? (fuelKg * (fill / 2 - h / 2)) / mass : 0
    const shellI = { axial: shell * r * r, trans: shell * (r * r / 2 + h * h / 12) }
    const fuelI = { axial: (fuelKg * r * r) / 2, trans: fuelKg * (r * r / 4 + fill * fill / 12) }
    const dy = fill / 2 - h / 2 - comY
    const trans = shellI.trans + shell * comY * comY + fuelI.trans + fuelKg * dy * dy
    return {
      name: `${p.capacityL} L ${p.fuel} drum, ${p.fuelL} L aboard`,
      material: p.material, bought: true, massKg: mass, com: [0, comY, 0],
      inertia: diag3(trans, shellI.axial + fuelI.axial, trans),
      shape: { kind: 'box', size: [2 * r, h, 2 * r] },
      surfaceAreaM2: 2 * Math.PI * r * h + 2 * Math.PI * r * r,
      specificHeat: mass > 0 ? (shell * 477 + fuelKg * 2000) / mass : 477,
      ports: [
        port('base', 'face', [0, -h / 2, 0], NY, { areaM2: Math.PI * r * r, tangent: X }),
        port('bung', 'fluid', [r * 0.6, h / 2, 0], Y, { diameterMm: 50.8 }),
        port('vent', 'fluid', [-r * 0.6, h / 2, 0], Y, { diameterMm: 19 }),
      ],
    }
  },
)

/** Cargo on a sled or skid, pulled up a slope by a cable. */
export const cargoSled = define<{ massKg: number; slopeDeg: number; frictionCoeff: number }>(
  'cargo-sled',
  { massKg: num(1, 50000), slopeDeg: num(-60, 60, 0), frictionCoeff: num(0, 1.5, 0.3) },
  (p) => ({
    name: `${p.massKg} kg cargo sled on a ${p.slopeDeg}° slope`,
    material: 'birch-ply', bought: false, massKg: p.massKg, com: [0, 0, 0], ...box(p.massKg, [1.2, 0.5, 0.8]),
    specificHeat: 1600,
    ports: [port('tow-eye', 'cable', [0.6, 0, 0], X, { pitchRadiusM: 0 }), port('base', 'face', [0, -0.25, 0], NY, { areaM2: 0.96 })],
    mechanical: { kind: 'payload', massKg: p.massKg, slopeDeg: p.slopeDeg, frictionCoeff: p.frictionCoeff },
  }),
)

/** A fitting fixed to the ground or the host vehicle (concrete pier, airframe hardpoint). */
export const hardpoint = define<{ widthMm: number; thicknessMm: number; holeMm: number; material: MaterialId }>(
  'hardpoint',
  { widthMm: num(10, 1000, 60), thicknessMm: num(1, 100, 6), holeMm: num(2, 40, 9.525), material: mat('steel-4130', 'metal') },
  (p) => {
    const w = p.widthMm * MM, t = p.thicknessMm * MM
    const mass = material(p.material).density * w * w * t
    return {
      name: `${p.widthMm} mm hardpoint`,
      material: p.material, bought: false, massKg: mass, com: [0, 0, 0], ...box(mass, [w, t, w]),
      specificHeat: material(p.material).specificHeat,
      ports: [
        port('face', 'face', [0, t / 2, 0], Y, { areaM2: w * w, tangent: X }),
        port('hole', 'bolt-hole', [0, 0, 0], Y, { boltDiameterMm: p.holeMm, thicknessMm: p.thicknessMm, tangent: X }),
        port('mount', 'mount', [0, t / 2, 0], Y),
      ],
      anchor: true,
    }
  },
)

// ── wheel parts ──

/** Bias-ply tundra tyre, natural rubber: carcass and tread about 7 % of the swept volume (8.50-6: ≈ 8 kg). */
export const tire = define<{ outerDiameterM: number; widthM: number; rimDiameterM: number }>(
  'tire',
  { outerDiameterM: num(0.1, 2.5), widthM: num(0.03, 1), rimDiameterM: num(0.05, 2) },
  (p) => {
    const ro = p.outerDiameterM / 2, ri = p.rimDiameterM / 2
    if (ri >= ro) throw new Error('tire: rim larger than the tyre')
    const mass = material('natural-rubber').density * Math.PI * (ro * ro - ri * ri) * p.widthM * 0.07
    const geo = cylinder(mass, ro, ri, p.widthM)
    return {
      name: `${(p.outerDiameterM / 0.0254).toFixed(0)} in tundra tyre`,
      material: 'natural-rubber', bought: true, massKg: mass, com: [0, 0, 0], ...geo,
      mechanical: { kind: 'rotor', spinInertia: (mass * (ro * ro + ri * ri)) / 2, rotorPorts: ['hub'] },
      // A thin shell of rubber: inertia mostly at the tread.
      inertia: diag3(mass * (ro * ro + ri * ri) / 2, mass * (3 * (ro * ro + ri * ri) + p.widthM ** 2) / 12, mass * (3 * (ro * ro + ri * ri) + p.widthM ** 2) / 12),
      specificHeat: material('natural-rubber').specificHeat,
      ports: [
        port('hub', 'bearing', [0, 0, 0], X),
        port('bead-a', 'face', [-p.widthM / 2, ri, 0], NX, { diameterMm: p.rimDiameterM * 1000 }),
        port('bead-b', 'face', [p.widthM / 2, ri, 0], X, { diameterMm: p.rimDiameterM * 1000 }),
        port('tread', 'face', [0, -ro, 0], NY, { areaM2: p.widthM * 0.1 }),
      ],
    }
  },
)

/** Split-rim half: spun 6061 flange and web with a bearing seat and a bolt circle. Mates at x = 0. */
export const rimHalf = define<{ diameterM: number; widthM: number; thicknessMm: number; bearingOdMm: number; bolts: number; boltCircleM: number; holeMm: number; material: MaterialId }>(
  'rim-half',
  { diameterM: num(0.05, 2), widthM: num(0.01, 0.5), thicknessMm: num(1, 20, 4), bearingOdMm: num(8, 300, 47), bolts: int(3, 12, 6), boltCircleM: num(0.02, 1, 0.1), holeMm: num(3, 20, 6.35), material: mat('al-6061-t6', 'metal') },
  (p) => {
    const mat0 = material(p.material)
    const r = p.diameterM / 2, t = p.thicknessMm * MM, rb = (p.bearingOdMm / 2) * MM
    if (p.boltCircleM / 2 >= r || p.boltCircleM / 2 <= rb) throw new Error('rim-half: bolt circle must lie on the web')
    const web = mat0.density * Math.PI * (r * r - rb * rb) * t
    const barrel = mat0.density * 2 * Math.PI * r * p.widthM * t
    const hub = mat0.density * Math.PI * ((rb + 0.006) ** 2 - rb * rb) * p.widthM
    const mass = web + barrel + hub
    // Web at x = 0 (the mating face), barrel and hub extending to +widthM. COM from the pieces.
    const comX = (barrel + hub) * (p.widthM / 2) / mass
    const ixx = web * (r * r + rb * rb) / 2 + barrel * r * r + hub * rb * rb
    const iyy = web * (r * r + rb * rb) / 4 + barrel * (r * r / 2 + p.widthM ** 2 / 12) + hub * (rb * rb / 2 + p.widthM ** 2 / 12)
      + web * comX * comX + (barrel + hub) * (p.widthM / 2 - comX) ** 2
    const holes = Array.from({ length: p.bolts }, (_, i) => {
      const a = (2 * Math.PI * i) / p.bolts
      return port(`bolt-${i + 1}`, 'bolt-hole', [0, (Math.cos(a) * p.boltCircleM) / 2, (Math.sin(a) * p.boltCircleM) / 2], NX, { boltDiameterMm: p.holeMm, thicknessMm: p.thicknessMm, seatM: 0 })
    })
    return {
      name: `${(p.diameterM / 0.0254).toFixed(0)} in ${mat0.name} rim half`,
      material: p.material, bought: false, massKg: mass, com: [comX, 0, 0],
      inertia: diag3(ixx, iyy, iyy),
      shape: { kind: 'cylinder', radius: r, innerRadius: rb, length: p.widthM },
      surfaceAreaM2: 2 * Math.PI * (r * r - rb * rb) + 4 * Math.PI * r * p.widthM,
      specificHeat: mat0.specificHeat,
      ports: [
        port('mating-face', 'face', [0, 0, 0], NX, { areaM2: Math.PI * (r * r - rb * rb) }),
        port('bearing-seat', 'bearing', [p.widthM / 2, 0, 0], X, { boreMm: p.bearingOdMm }),
        port('bead', 'face', [p.widthM, r, 0], NX, { diameterMm: p.diameterM * 1000 }),
        ...holes,
      ],
    }
  },
)

// ───────────────────────────────── four-stroke engine components ─────────────────────────────────
//
// A small air-cooled OHV four-stroke, built up part by part. The crankcase frame is the engine
// frame: the crank axis runs along local +X through its origin and the cylinders stand on +Y, so a
// drawing shows the crank at top dead centre of cylinder 1. Every seat names the part type it takes
// (`fits`), and that part's own `seat` port (only these parts have one) lands exactly on it
// (fitOffset in engine.ts): faces meet face to face, journals and mounts run coaxial. Proportions follow 1990s industrial singles and
// twins (Honda GX, Briggs I/C): 64 mm bore, 44 mm stroke, 80 mm rod, 8.4:1, governed at 3,600 rpm.

/** Height of a cylinder barrel from its base to its head face, m. */
export const barrelHeightM = (boreMm: number) => 1.2 * boreMm * MM
/** Wrist pin centre to piston crown (compression height), m. */
export const pistonCrownM = (diameterMm: number) => 0.42 * diameterMm * MM
/** Wrist pin centre to the bottom of the skirt, m. */
export const pistonSkirtM = (diameterMm: number) => 0.43 * diameterMm * MM
/** Position along the crank axis of cylinder `i` (0-based) of `n`, centred on the main bearing, m. */
export const cylinderX = (i: number, n: number, pitchMm: number) => (i - (n - 1) / 2) * pitchMm * MM
/** Crankcase envelope: length along the crank, width across it, deck height and sump depth, m. */
export function crankcaseSize(cylinders: number, pitchMm: number, deckMm: number, footMm: number) {
  const deck = deckMm * MM
  return {
    length: (cylinders - 1) * pitchMm * MM + 0.11,
    width: 0.11 + 0.45 * deck,
    deck,
    foot: footMm * MM,
  }
}
/** Rear flywheel journal and front output journal along the crank, m. */
export function crankEnds(throws: number, pitchMm: number) {
  const half = ((throws - 1) * pitchMm * MM) / 2
  return { rear: -(half + 0.075), front: half + 0.1 }
}
/** Head width across the flats and the height of its finned body, m. */
export const headSize = (valveMm: number) => {
  const side = 3.6 * valveMm * MM
  return { side, body: 0.45 * side, cover: 0.18 * side }
}
const CAM_JOURNAL_MM = 14
const AL_DENSITY = material('al-6061-t6').density
const IRON_DENSITY = material('cast-iron').density
const STEEL_DENSITY = material('steel-4130').density

/** Ribbed cast crankcase and oil sump: main bearing, cam bore, one deck per cylinder, magneto pad. */
export const crankcase = define<{
  cylinders: number
  deckMm: number
  footMm: number
  mainMm: number
  pitchMm: number
  material: MaterialId
}>(
  'crankcase',
  {
    cylinders: int(1, 2, 1),
    deckMm: num(30, 200, 53),
    footMm: num(60, 260, 120),
    mainMm: num(8, 40, 20),
    pitchMm: num(60, 200, 100),
    material: mat('al-6061-t6', 'metal'),
  },
  (p) => {
    const n = p.cylinders
    const { length, width, deck, foot } = crankcaseSize(n, p.pitchMm, p.deckMm, p.footMm)
    const size: Vec3 = [length, deck + foot, width]
    const mat0 = material(p.material)
    // A 6 mm cast shell, plus a third again for ribs, bosses and bearing housings.
    const shell = 2 * (size[0] * size[1] + size[1] * size[2] + size[2] * size[0])
    const massKg = mat0.density * shell * 0.006 * 1.35
    const decks = Array.from({ length: n }, (_, i) =>
      port(`deck-${i + 1}`, 'face', [cylinderX(i, n, p.pitchMm), deck, 0], Y, {
        tangent: X,
        areaM2: (p.pitchMm * MM) ** 2 * 0.5,
        fits: 'cylinder-barrel',
      }),
    )
    return {
      name: `${n === 1 ? 'Single' : 'Inline twin'} crankcase, ${p.mainMm} mm main`,
      material: p.material,
      bought: false,
      massKg,
      com: [0, (deck - foot) / 2, 0],
      ...box(massKg, size),
      surfaceAreaM2: shell * 1.6,
      specificHeat: mat0.specificHeat,
      ports: [
        port('main', 'bearing', [0, 0, 0], X, { tangent: Y, boreMm: p.mainMm, fits: 'crankshaft' }),
        ...decks,
        port('cam', 'bearing', [0, 0.5 * deck, -0.28 * width], X, {
          tangent: Y,
          boreMm: CAM_JOURNAL_MM,
          fits: 'camshaft',
        }),
        port('ignition', 'face', [-length / 2 + 0.04, 0, -width / 2], NZ, {
          tangent: X,
          areaM2: 0.003,
          fits: 'magneto',
        }),
        port('foot', 'face', [0, -foot, 0], NY, { tangent: X, areaM2: length * width }),
      ],
    }
  },
)

/** Forged, counterweighted crankshaft: one throw per cylinder (a 360° twin fires on alternate turns). */
export const crankshaft = define<{ throws: number; strokeMm: number; shaftMm: number; pitchMm: number }>(
  'crankshaft',
  { throws: int(1, 2, 1), strokeMm: num(20, 120, 44), shaftMm: num(8, 40, 20), pitchMm: num(60, 200, 100) },
  (p) => {
    const n = p.throws
    const r = (p.strokeMm / 2) * MM
    const rj = (p.shaftMm / 2) * MM
    const webR = r + 0.75 * p.shaftMm * MM
    const web = Math.max(8, 0.55 * p.shaftMm) * MM
    const pin = 0.8 * p.shaftMm * MM
    const { rear, front } = crankEnds(n, p.pitchMm)
    const len = front - rear
    // Journals end to end, two counterweighted webs (about 62 % of a full disc) and a pin per throw.
    const journals = STEEL_DENSITY * Math.PI * rj * rj * len
    const webs = 2 * n * STEEL_DENSITY * Math.PI * webR * webR * web * 0.62
    const pinMass = n * STEEL_DENSITY * Math.PI * rj * rj * pin
    const massKg = journals + webs + pinMass
    const spinInertia = 0.5 * journals * rj * rj + 0.45 * webs * webR * webR + pinMass * r * r
    const geo = cylinder(massKg, webR, 0, len)
    const pins = Array.from({ length: n }, (_, i) =>
      port(`pin-${i + 1}`, 'shaft', [cylinderX(i, n, p.pitchMm), r, 0], X, {
        tangent: Y,
        diameterMm: p.shaftMm,
        fits: 'connecting-rod',
      }),
    )
    return {
      name: `${p.strokeMm} mm stroke ${n === 1 ? 'single' : 'twin'} crankshaft`,
      material: 'steel-4130',
      bought: false,
      massKg,
      com: [(front + rear) / 2, 0, 0],
      ...geo,
      inertia: diag3(spinInertia, geo.inertia[4], geo.inertia[8]),
      specificHeat: material('steel-4130').specificHeat,
      ports: [
        port('seat', 'shaft', [0, 0, 0], X, { tangent: Y, diameterMm: p.shaftMm }),
        port('shaft', 'shaft', [front, 0, 0], X, { tangent: Y, diameterMm: p.shaftMm }),
        port('rear', 'shaft', [rear, 0, 0], X, { tangent: Y, diameterMm: p.shaftMm, fits: 'engine-flywheel' }),
        ...pins,
      ],
      mechanical: { kind: 'rotor', spinInertia, rotorPorts: ['shaft', 'rear'] },
    }
  },
)

/** Cast-iron flywheel with a heavy rim and a ring of cooling-fan fins on its outboard face. */
export const engineFlywheel = define<{ massKg: number; radiusMm: number; boreMm: number }>(
  'engine-flywheel',
  { massKg: num(1, 30, 4), radiusMm: num(50, 250, 105), boreMm: num(8, 40, 20) },
  (p) => {
    const R = p.radiusMm * MM
    const t = clamp(p.massKg / (IRON_DENSITY * Math.PI * R * R * 0.5), 0.012, 0.08)
    const geo = cylinder(p.massKg, R, (p.boreMm / 2) * MM, t)
    // Most of the iron is in the rim: k ≈ 0.79 R.
    const spinInertia = 0.62 * p.massKg * R * R
    return {
      name: `${p.massKg} kg cast-iron flywheel, ${p.radiusMm} mm radius`,
      material: 'cast-iron',
      bought: false,
      massKg: p.massKg,
      com: [-(t / 2 + 0.006), 0, 0],
      ...geo,
      // A thin disc: the two diameters share the spin moment (perpendicular axis theorem).
      inertia: diag3(spinInertia, spinInertia / 2 + (p.massKg * t * t) / 12, spinInertia / 2 + (p.massKg * t * t) / 12),
      surfaceAreaM2: geo.surfaceAreaM2 * 1.6,
      specificHeat: material('cast-iron').specificHeat,
      ports: [port('seat', 'bearing', [0, 0, 0], X, { tangent: Y, boreMm: p.boreMm })],
      mechanical: { kind: 'rotor', spinInertia, rotorPorts: ['seat'] },
    }
  },
)

/** Forged I-beam connecting rod: big end on the crankpin, wrist pin at `lengthMm` along +Y. */
export const connectingRod = define<{ lengthMm: number; bigEndMm: number }>(
  'connecting-rod',
  { lengthMm: num(50, 250, 80), bigEndMm: num(8, 40, 20) },
  (p) => {
    const L = p.lengthMm * MM
    const be = p.bigEndMm * MM
    const eye = 0.8 * be
    const small = 0.45 * be
    const w = 0.6 * be
    const massKg =
      STEEL_DENSITY *
      (0.3 * be * be * L + Math.PI * (eye * eye - (be / 2) ** 2) * w + Math.PI * (small * small - (0.3 * be) ** 2) * w)
    const size: Vec3 = [w, L + eye + small, 2 * eye]
    return {
      name: `${p.lengthMm} mm connecting rod`,
      material: 'steel-4130',
      bought: false,
      massKg,
      com: [0, (L + small - eye) / 2, 0],
      ...box(massKg, size),
      specificHeat: material('steel-4130').specificHeat,
      ports: [
        port('seat', 'bearing', [0, 0, 0], X, { tangent: Y, boreMm: p.bigEndMm }),
        port('wrist', 'mount', [0, L, 0], Y, { tangent: X, fits: 'piston' }),
      ],
    }
  },
)

/** Cast flat-top piston with two compression rings and an oil ring, on its wrist pin. */
export const piston = define<{ diameterMm: number }>(
  'piston',
  { diameterMm: num(30, 120, 63.94) },
  (p) => {
    const D = p.diameterMm * MM
    const crown = pistonCrownM(p.diameterMm)
    const skirt = pistonSkirtM(p.diameterMm)
    // A hollow skirt: about 28 % of the solid, with rings and pin.
    const massKg = AL_DENSITY * (Math.PI / 4) * D * D * (crown + skirt) * 0.28
    return {
      name: `${p.diameterMm} mm piston`,
      material: 'al-6061-t6',
      bought: true,
      massKg,
      com: [0, (crown - skirt) / 2, 0],
      ...box(massKg, [D, crown + skirt, D]),
      specificHeat: material('al-6061-t6').specificHeat,
      ports: [
        port('seat', 'mount', [0, 0, 0], Y, { tangent: X }),
        port('crown', 'face', [0, crown, 0], Y, { tangent: X, areaM2: (Math.PI / 4) * D * D }),
      ],
    }
  },
)

/** Finned aluminium cylinder barrel with a cast-iron liner. */
export const cylinderBarrel = define<{ boreMm: number }>(
  'cylinder-barrel',
  { boreMm: num(30, 120, 64) },
  (p) => {
    const rb = (p.boreMm / 2) * MM
    const rw = rb + 0.005
    const finR = 0.72 * p.boreMm * MM
    const h = barrelHeightM(p.boreMm)
    const fins = Math.max(4, Math.floor(h / 0.0075))
    const finArea = Math.PI * (finR * finR - rw * rw)
    const liner = IRON_DENSITY * Math.PI * ((rb + 0.0025) ** 2 - rb * rb) * h
    const wall = AL_DENSITY * Math.PI * (rw * rw - (rb + 0.0025) ** 2) * h
    const massKg = liner + wall + AL_DENSITY * fins * finArea * 0.0022
    return {
      name: `${p.boreMm} mm finned cylinder barrel`,
      material: 'al-6061-t6',
      bought: false,
      massKg,
      com: [0, h / 2, 0],
      ...box(massKg, [2 * finR, h, 2 * finR]),
      surfaceAreaM2: 2 * fins * finArea + 2 * Math.PI * finR * h,
      specificHeat: 820,
      ports: [
        port('seat', 'face', [0, 0, 0], NY, { tangent: X, areaM2: Math.PI * (rw * rw - rb * rb) }),
        port('head', 'face', [0, h, 0], Y, { tangent: X, areaM2: Math.PI * (rw * rw - rb * rb), fits: 'cylinder-head' }),
      ],
    }
  },
)

/** Finned OHV cylinder head: combustion chamber, two valves under a rocker cover, plug boss, intake. */
export const cylinderHead = define<{ chamberCc: number; valveMm: number }>(
  'cylinder-head',
  { chamberCc: num(3, 80, 16), valveMm: num(12, 45, 26) },
  (p) => {
    const { side, body, cover } = headSize(p.valveMm)
    const height = body + cover
    const massKg = AL_DENSITY * side * side * body * 0.55 + AL_DENSITY * side * 0.5 * side * cover * 0.2
    return {
      name: `OHV cylinder head, ${p.chamberCc} cc chamber, ${p.valveMm} mm valves`,
      material: 'al-6061-t6',
      bought: false,
      massKg,
      com: [0, height / 2, 0],
      ...box(massKg, [side, height, side]),
      surfaceAreaM2: side * side * 28,
      specificHeat: material('al-6061-t6').specificHeat,
      ports: [
        port('seat', 'face', [0, 0, 0], NY, { tangent: X, areaM2: side * side * 0.5 }),
        port('spark', 'mount', [0, body, 0.27 * side], Y, { tangent: X, fits: 'spark-plug' }),
        port('intake', 'face', [-0.22 * side, 0.5 * body, -side / 2], NZ, {
          tangent: X,
          areaM2: 0.0012,
          fits: 'carburettor',
        }),
      ],
    }
  },
)

/** 14 mm spark plug: ceramic insulator, hex and a side electrode set to `gapMm`. */
export const sparkPlug = define<{ gapMm: number }>(
  'spark-plug',
  { gapMm: num(0.2, 2, 0.7) },
  (p) => ({
    name: `Spark plug, ${p.gapMm} mm gap`,
    material: 'steel-4130',
    bought: true,
    massKg: 0.045,
    com: [0, 0.0185, 0],
    ...box(0.045, [0.022, 0.075, 0.022]),
    specificHeat: 600,
    ports: [port('seat', 'mount', [0, 0, 0], Y, { tangent: X })],
  }),
)

/** Float-bowl carburettor with choke plate and oiled-foam air cleaner; air flows along +Z. */
export const carburettor = define<{ venturiMm: number; airFuelRatio: number }>(
  'carburettor',
  { venturiMm: num(8, 40, 18), airFuelRatio: num(8, 22, 12.8) },
  (p) => {
    const massKg = 0.35 + p.venturiMm * 0.008
    return {
      name: `${p.venturiMm} mm float carburettor, ${p.airFuelRatio}:1`,
      material: 'al-6061-t6',
      bought: true,
      massKg,
      com: [0, -0.012, -0.05],
      ...box(massKg, [0.075, 0.09, 0.1]),
      specificHeat: 900,
      ports: [port('seat', 'face', [0, 0, 0], Z, { tangent: X, areaM2: 0.0012 })],
    }
  },
)

/** Ground camshaft: an intake and an exhaust lobe, turned at half crank speed. */
export const camshaft = define<{ liftMm: number; durationDeg: number }>(
  'camshaft',
  { liftMm: num(2, 14, 6), durationDeg: num(180, 320, 240) },
  (p) => {
    const r = (CAM_JOURNAL_MM / 2) * MM
    const massKg = STEEL_DENSITY * Math.PI * r * r * 0.1 + 2 * STEEL_DENSITY * 0.012 * (0.02 + p.liftMm * MM) ** 2
    const geo = cylinder(massKg, r + p.liftMm * MM, 0, 0.1)
    return {
      name: `Camshaft, ${p.liftMm} mm lift, ${p.durationDeg}° duration`,
      material: 'steel-4130',
      bought: false,
      massKg,
      com: [0, 0, 0],
      ...geo,
      specificHeat: material('steel-4130').specificHeat,
      ports: [port('seat', 'shaft', [0, 0, 0], X, { tangent: Y, diameterMm: CAM_JOURNAL_MM })],
    }
  },
)

/** Flywheel magneto and its flyweight governor: sets ignition timing and the governed speed. */
export const magneto = define<{ advanceDeg: number; governorRpm: number }>(
  'magneto',
  { advanceDeg: num(0, 40, 22), governorRpm: num(1200, 6000, 3600) },
  (p) => ({
    name: `Magneto, ${p.advanceDeg}° advance, governed ${p.governorRpm} rpm`,
    material: 'steel-4130',
    bought: true,
    massKg: 0.6,
    com: [0, 0, -0.025],
    ...box(0.6, [0.075, 0.07, 0.05]),
    specificHeat: 460,
    ports: [port('seat', 'face', [0, 0, 0], Z, { tangent: X, areaM2: 0.003 })],
  }),
)

export type PartType =
  | 'petrol-engine' | 'inverter-alternator' | 'induction-motor' | 'tool-spindle' | 'shop-ram' | 'welding-dynamo'
  | 'round-tube' | 'square-tube' | 'sheet-plate' | 'lumber' | 'corrugated-sheet' | 'insulated-panel'
  | 'hex-bolt' | 'ball-bearing' | 'bushing' | 'pillow-block' | 'shaft' | 'spur-gear' | 'pulley' | 'coil-spring' | 'cable-drum'
  | 'hand-pump' | 'hydraulic-slide' | 'hinge-leaf' | 'linear-rail' | 'linear-carriage'
  | 'battery' | 'dc-motor' | 'dc-generator' | 'wind-rotor' | 'solar-panel' | 'copper-wire' | 'toggle-switch'
  | 'relay' | 'fuse' | 'shunt-regulator' | 'electric-heater' | 'halogen-lamp' | 'thermistor' | 'pressure-sensor' | 'anemometer'
  | 'voltage-sensor' | 'rpm-sensor' | 'comparator' | 'timer' | 'pid-controller' | 'vhf-beacon'
  | 'wood-stove' | 'air-space' | 'canvas-tent' | 'windsock' | 'runway-cone' | 'fuel-drum' | 'cargo-sled'
  | 'hardpoint' | 'tire' | 'rim-half'
  | 'crankcase' | 'crankshaft' | 'engine-flywheel' | 'connecting-rod' | 'piston' | 'cylinder-barrel'
  | 'cylinder-head' | 'spark-plug' | 'carburettor' | 'camshaft' | 'magneto'

export const STANDARD_GRAVITY = G
