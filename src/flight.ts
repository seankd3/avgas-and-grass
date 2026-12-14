import { altitude, blend, clamp, runway, smooth, strips, worldBounds } from './land'
import * as Gear from './sim/gear'
import { g, tires, type Wheels } from './sim/gear'

export const step = 1 / 120
export const rad = Math.PI / 180
export const kt = 1.94384
export const ft = 3.28084
export { tires, type Wheels } from './sim/gear'
// brakeLeft and brakeRight (0 to 1) work the heel brakes one at a time; without them `brake` sets both.
export type Controls = {
  power: number
  pitch: number
  roll: number
  rudder: number
  brake: boolean
  brakeLeft?: number
  brakeRight?: number
  // From src/systems: the engine's power as a share of a full-throttle static run (0 when it
  // isn't running, lagging the throttle as the prop spools) and its rpm. Without them the
  // throttle lever stands in.
  engine?: number
  rpm?: number
}
export const neutral: Controls = { power: 0, pitch: 0, roll: 0, rudder: 0, brake: false }

// A 1990s 180 hp two-seat bush plane at about 1550 lb. SI units, angles in radians.
export const airframe = {
  mass: Gear.mass,
  area: 17.5,
  span: 10.7,
  chord: 1.64,
  inertia: { roll: 950, pitch: 1250, yaw: 1850 },
  lift: 0.5, // lift coefficient at zero fuselage angle of attack
  slope: 4.8, // lift per radian
  stall: 0.24, // critical angle of attack, clean
  parasite: 0.042,
  induced: 0.065, // 1 / (π e AR)
  thrust: 2400, // static thrust at full power, N
  pitchSpeed: 90, // airspeed where the fixed-pitch prop stops pulling at full power, m/s
  disc: 2.84, // propeller disc area, m²
}
const A = airframe
const panel = 0.22 * A.span // where each wing half's lift acts
const weight = A.mass * g
// Trimmed angle of attack: trim 0 flies about 60 kt, full nose-down about 95 kt, full nose-up 45 kt.
const trimAlpha = (t: number) => 0.04 + t * (t > 0 ? 0.11 : 0.085)

type V3 = [number, number, number]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s]
const unit = (a: V3) => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
// Body axes in world space, forward, up and right, from heading, pitch and bank.
function axes(heading: number, pitch: number, bank: number): [V3, V3, V3] {
  const ch = Math.cos(heading),
    sh = Math.sin(heading),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch),
    cb = Math.cos(bank),
    sb = Math.sin(bank)
  const r0: V3 = [ch, 0, sh],
    u0: V3 = [-sh * sp, cp, ch * sp]
  return [
    [sh * cp, sp, -ch * cp],
    [u0[0] * cb + r0[0] * sb, u0[1] * cb + r0[1] * sb, u0[2] * cb + r0[2] * sb],
    [r0[0] * cb - u0[0] * sb, r0[1] * cb - u0[1] * sb, r0[2] * cb - u0[2] * sb],
  ]
}
const toWorld = ([f, u, r]: [V3, V3, V3], b: V3): V3 => [
  f[0] * b[0] + u[0] * b[1] + r[0] * b[2],
  f[1] * b[0] + u[1] * b[1] + r[1] * b[2],
  f[2] * b[0] + u[2] * b[1] + r[2] * b[2],
]
const toward = (from: number, to: number, rate: number) => from + clamp(to - from, -rate, rate)
// Solve the 3×3 system whose columns are J for x in J·x = e, by Cramer's rule.
function solve3(J: number[][], e: number[]) {
  const det = (a: number[], b: number[], c: number[]) =>
    a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1])
  const D = det(J[0], J[1], J[2]) || 1
  return [det(e, J[1], J[2]) / D, det(J[0], e, J[2]) / D, det(J[0], J[1], e) / D]
}
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))

function stallAngle(flap: number) {
  return A.stall - 0.035 * flap
}
// Linear lift up to the critical angle, a one-third lift break within 4° past it, then a flat plate.
export function liftCoefficient(alpha: number, flap = 0) {
  const base = A.lift + 0.6 * flap
  const top = stallAngle(flap),
    bottom = -0.2
  const edge = alpha > top ? top : alpha < bottom ? bottom : alpha
  const cl = (base + A.slope * edge) * (1 - 0.32 * smooth(0, 0.07, Math.abs(alpha - edge)))
  return blend(cl, 1.1 * Math.sin(2 * alpha), smooth(0.35, 0.9, Math.abs(alpha)))
}
function dragCoefficient(alpha: number, cl: number, flap: number, extra: number, ground: number) {
  const separated = smooth(stallAngle(flap) - 0.03, stallAngle(flap) + 0.25, Math.abs(alpha))
  const s = Math.sin(alpha)
  return A.parasite + extra + 0.05 * flap + A.induced * cl * cl * ground + 1.2 * s * s * separated
}

export class Plane {
  x = 0
  z = 0
  y = 0
  speed = 0 // airspeed, m/s
  vx = 0
  vy = 0
  vz = 0
  throttle = 0
  heading = 0 // where the nose points
  pitch = 0
  bank = 0
  rollRate = 0 // body rates, rad/s: right wing down, nose up, nose right
  pitchRate = 0
  yawRate = 0
  elevator = 0 // control surfaces follow the inputs at the speed of a hand or foot
  aileron = 0
  pedal = 0
  flaps = 0 // flap lever, 0 up to 1 full
  flap = 0 // flap position, follows the lever
  alpha = 0 // angle of attack
  slip = 0 // sideslip angle, positive with the relative wind from the right
  stalled = 0 // 0 attached flow to 1 fully stalled
  gearCompression = [0, 0, 0] // left main, right main, tailwheel, m
  rumble = 0 // 0 smooth to 1 violent: how hard the gear is working over the ground
  ground = true
  crash = ''
  touchdown = 0
  airborne = 0
  time = 0
  destination = 1
  wheels: Wheels = 'Tundra'
  trim = 0 // pitch trim, -1 nose down to 1 nose up
  input: Controls = { ...neutral } // the latest controls, for the cockpit to animate
  get gear() {
    return tires[this.wheels]
  }
  get clearance() {
    return Gear.clearance(this.gear)
  }
  get agl() {
    return this.y - this.clearance - Math.max(0, altitude(this.x, this.z))
  }
  get target() {
    return strips[this.destination]
  }
  get distance() {
    return Math.hypot(this.x - this.target.x, this.z - this.target.z)
  }
  // Strut compressions when parked, the drawn gear position: a wheel moves up by
  // gearCompression[i] - gearRest[i].
  get gearRest() {
    return Gear.gear(this.wheels).map((s) => s.rest)
  }
  get stallWarning() {
    return !this.ground && this.alpha > stallAngle(this.flap) - 0.07
  }
  constructor() {
    this.reset()
  }
  reset(from = 0, approach = false) {
    const s = strips[from]
    this.destination = 1 - from
    this.x = s.x
    this.z = s.z + (from ? -1 : 1) * (s.length / 2 - 46)
    this.y = s.y + this.clearance
    this.pitch = Gear.threePoint
    this.bank = 0
    this.heading = from ? Math.PI : 0
    this.vx = this.vy = this.vz = this.speed = 0
    this.rollRate = this.pitchRate = this.yawRate = 0
    this.elevator = this.aileron = this.pedal = 0
    this.flap = this.flaps
    this.throttle = this.airborne = this.time = this.touchdown = this.trim = 0
    this.alpha = this.slip = this.stalled = this.rumble = 0
    this.gearCompression = Gear.gear(this.wheels).map((s) => -s.at[1] - this.clearance)
    this.crash = ''
    this.ground = true
    if (approach) {
      // A stabilised approach: 54 kt on a 4° path toward the threshold, trimmed for approach speed.
      const out = 900
      const path = -4 * rad
      this.x = this.target.x
      this.z = this.target.z + (from ? -1 : 1) * out
      this.y = this.target.y + this.clearance + (out - this.target.length / 2) * Math.tan(-path)
      this.ground = false
      this.trim = 0.25
      this.alpha = trimAlpha(this.trim)
      this.speed = Math.sqrt((2 * weight * Math.cos(path)) / (1.225 * A.area * liftCoefficient(this.alpha)))
      this.vx = 0
      this.vz = (from ? 1 : -1) * this.speed * Math.cos(path)
      this.vy = this.speed * Math.sin(path)
      this.pitch = path + this.alpha
      this.throttle = 0.14
    }
  }
  // Set the plane down at rest on its wheels at a spot, pitched and banked with the ground, each
  // strut compressed by its share of the weight.
  place(x: number, z: number, heading: number) {
    Object.assign(this, { x, z, heading, pitch: Gear.threePoint, bank: 0, vx: 0, vy: 0, vz: 0 })
    this.rollRate = this.pitchRate = this.yawRate = 0
    this.y = Math.max(0, altitude(x, z)) + this.clearance
    const struts = Gear.gear(this.wheels)
    const error = (y: number, pitch: number, bank: number) => {
      const b = axes(heading, pitch, bank)
      return struts.map((s) => {
        const at = toWorld(b, s.at)
        return Math.max(0, altitude(x + at[0], z + at[2])) - (y + at[1]) - s.rest
      })
    }
    // A few Newton steps on height, pitch and bank.
    for (let i = 0; i < 6; i++) {
      const e = error(this.y, this.pitch, this.bank)
      const d = 1e-4
      const J = [
        error(this.y + d, this.pitch, this.bank),
        error(this.y, this.pitch + d, this.bank),
        error(this.y, this.pitch, this.bank + d),
      ].map((col) => col.map((v, k) => (v - e[k]) / d))
      const step = solve3(J, e)
      this.y -= step[0]
      this.pitch -= step[1]
      this.bank -= step[2]
    }
    this.ground = true
  }
  swap() {
    if (!this.ground || this.speed > 0.1) return
    const r = this.gear.radius
    this.wheels = this.wheels === 'Tundra' ? 'Standard' : 'Tundra'
    this.y += this.gear.radius - r
  }
  tick(c: Controls) {
    if (this.crash) return
    const dt = step
    this.input = c
    const brakes = [c.brakeLeft ?? Number(c.brake), c.brakeRight ?? Number(c.brake), 0].map((b) => clamp(b))
    // The brakes work the wheels only; power against one locked wheel pivots the plane around it.
    this.throttle = clamp(this.throttle + c.power * dt * 0.67)
    if (this.speed > 0.1 || !this.ground) this.time += dt
    this.elevator = toward(this.elevator, clamp(c.pitch, -1, 1), dt * 6)
    this.aileron = toward(this.aileron, clamp(c.roll, -1, 1), dt * 6)
    this.pedal = toward(this.pedal, clamp(c.rudder, -1, 1), dt * 2.5)
    this.flap = toward(this.flap, clamp(this.flaps), dt * 0.3)

    const [f, u, r] = axes(this.heading, this.pitch, this.bank)

    // Relative wind. There is no wind yet, so airspeed is ground speed.
    const v: V3 = [this.vx, this.vy, this.vz]
    const V = Math.hypot(v[0], v[1], v[2])
    const Vs = Math.max(V, 1)
    const along = dot(v, f),
      up = dot(v, u),
      side = dot(v, r)
    const alpha = V > 0.3 ? Math.atan2(-up, along) : 0
    const beta = V > 0.3 ? Math.asin(clamp(side / V, -1, 1)) : 0
    const density = 1.225 * (1 - 2.2558e-5 * Math.max(0, this.y)) ** 4.256
    const q = 0.5 * density * V * V
    const { roll: Ixx, pitch: Iyy, yaw: Izz } = A.inertia
    let p = this.rollRate,
      pq = this.pitchRate,
      yr = this.yawRate

    // Fixed-pitch propeller: thrust falls with airspeed, and at idle it windmills as drag.
    // The systems' power already includes idle thrust, so the lever's idle term goes with it.
    const power = c.engine ?? this.throttle
    const thrust =
      A.thrust *
      (power * (1 - (V / A.pitchSpeed) ** 2) + (c.engine === undefined ? 0.04 : 0) - 0.04 * (V / 25) ** 2)
    const wash = Math.max(0, thrust) / A.disc // slipstream pressure over the tail
    const qt = q + 0.35 * wash

    // Each wing half gets its own angle of attack from roll rate, sideslip (dihedral) and aileron,
    // and its own airspeed from yaw rate, so lift and drag differences roll and yaw the plane.
    // That gives roll damping, adverse yaw, and a wing drop when a slipping or skidding plane stalls.
    const reach = this.y - this.clearance - Math.max(0, altitude(this.x, this.z)) // height above the terrain
    const height = Math.max(0, reach)
    const h16 = (16 * height) / A.span
    const inGround = (h16 * h16) / (1 + h16 * h16)
    let lift = 0,
      drag = 0,
      rollMoment = 0,
      yawMoment = 0
    for (const s of [1, -1]) {
      const a = alpha + (s * p * panel) / Vs + s * 0.12 * beta - s * 0.06 * this.aileron
      const local = 1 - (s * yr * panel) / Vs
      const half = 0.5 * q * A.area * local * local
      const cl = liftCoefficient(a, this.flap) * (1.08 - 0.08 * inGround)
      const cd = dragCoefficient(a, cl, this.flap, this.gear.drag, inGround)
      lift += half * cl
      drag += half * cd
      rollMoment -= s * half * cl * panel
      yawMoment += s * half * cd * panel
    }
    drag += q * A.area * 0.3 * beta * beta
    this.alpha = alpha
    this.slip = beta
    this.stalled = smooth(stallAngle(this.flap) - 0.01, stallAngle(this.flap) + 0.06, alpha)

    const qSb = q * A.area * A.span,
      tSb = qt * A.area * A.span
    const tailRate = (yr * A.span) / (2 * Math.max(Math.sqrt((2 * qt) / density), 1))
    const pHat = (p * A.span) / (2 * Vs),
      rHat = (yr * A.span) / (2 * Vs),
      qHat = (pq * A.chord) / (2 * Vs)
    const spin = c.rpm !== undefined ? (c.rpm * Math.PI) / 30 : 100 + 170 * this.throttle // propeller rad/s
    const gyro = 2 * spin // propeller angular momentum
    rollMoment += -100 * (power - 0.6) // engine torque, rigged out at cruise power
    let pitchMoment =
      q * A.area * A.chord *
        (-0.9 * Math.sin(alpha - trimAlpha(this.trim)) - 15 * qHat - 0.08 * this.stalled - 0.04 * this.flap) +
      qt * A.area * A.chord * 0.24 * this.elevator -
      gyro * yr
    yawMoment +=
      qSb * (-0.03 * pHat - 0.004 * this.aileron) +
      // The fin and rudder sit in the slipstream, which also dilutes the sideslip they feel.
      tSb * (0.085 * Math.sin(beta) * Math.sqrt(q / Math.max(qt, 1)) - 0.1 * tailRate + 0.035 * this.pedal) +
      // Spiralling slipstream and P-factor swing the nose left under power; the gyroscope adds more
      // when the tail comes up.
      -Math.max(0, thrust) * (0.07 / (1 + (V / 12) ** 2) + 0.5 * clamp(alpha - 0.03, -0.2, 0.4)) +
      gyro * pq
    const sideForce = -q * A.area * 0.35 * Math.sin(beta) - qt * A.area * 0.08 * this.pedal

    // Forces in world space.
    const vHat: V3 = V > 0.3 ? scale(v, 1 / V) : f
    const liftDir = V > 0.3 ? unit(cross(r, vHat)) : u
    const sideDir = cross(vHat, liftDir)
    const F: V3 = [0, -weight, 0]
    for (let i = 0; i < 3; i++)
      F[i] += lift * liftDir[i] - drag * vHat[i] + sideForce * sideDir[i] + thrust * f[i]
    // Moments about the body axes: roll, pitch, yaw.
    const M: V3 = [rollMoment, pitchMoment, yawMoment]
    const torque = (at: V3, force: V3) => {
      const t = cross(at, force)
      M[0] += dot(t, f)
      M[1] += dot(t, r)
      M[2] -= dot(t, u)
    }
    const world = (b: V3) => toWorld([f, u, r], b)
    const spinning = (at: V3): V3 => {
      const w: V3 = [p * f[0] + pq * r[0] - yr * u[0], p * f[1] + pq * r[1] - yr * u[1], p * f[2] + pq * r[2] - yr * u[2]]
      const c = cross(w, at)
      return [this.vx + c[0], this.vy + c[1], this.vz + c[2]]
    }

    // Each wheel meets the terrain under it, plus the rocks and tussocks off the strips. The strut
    // pushes along the ground's normal; the tire grips along and across the way it rolls.
    const struts = Gear.gear(this.wheels)
    const contacts: { at: V3; load: number; n: V3; strut: Gear.Strut; wheel: number }[] = []
    let wet = false,
      working = 0,
      impact = 0 // how fast the wheels meet the ground
    if (reach < 4) {
      const points = struts.map((s) => world(s.at))
      const centre = world(Gear.cg)
      const heights = points.map((at) => altitude(this.x + at[0], this.z + at[2]))
      // The ground's slope across the three wheels, without the bumps.
      const a = sub([points[1][0], heights[1], points[1][2]], [points[0][0], heights[0], points[0][2]])
      const b = sub([points[2][0], heights[2], points[2][2]], [points[0][0], heights[0], points[0][2]])
      let n = unit(cross(a, b))
      if (n[1] < 0) n = scale(n, -1)
      if (!(n[1] > 0.3)) n = [0, 1, 0]
      for (let i = 0; i < 3; i++) {
        const s = struts[i],
          at = points[i],
          h = heights[i]
        const ground = Math.max(0, h) + (h > 0 ? Gear.bumps(this.x + at[0], this.z + at[2]) * this.gear.bumps : 0)
        const x = (ground - (this.y + at[1])) * n[1]
        this.gearCompression[i] = Math.max(0, x)
        if (x <= 0) continue
        if (h <= 0) wet = true
        const arm = sub(at, centre) // from the centre of gravity
        const rate = -dot(spinning(arm), n)
        working += Math.abs(rate)
        impact = Math.max(impact, rate)
        const load = Math.max(0, Gear.springForce(s, x) + s.damper * rate)
        const force = scale(n, load)
        for (let k = 0; k < 3; k++) F[k] += force[k]
        torque(arm, force)
        contacts.push({ at: arm, load, n, strut: s, wheel: i })
      }
    } else this.gearCompression.fill(0)

    // Integrate everything but tire friction, then let each tire take out as much of its own
    // sliding as its grip allows. Below that limit the tire holds, so a parked plane stays put.
    this.vx += (F[0] * dt) / A.mass
    this.vy += (F[1] * dt) / A.mass
    this.vz += (F[2] * dt) / A.mass
    p += ((M[0] - (Izz - Iyy) * pq * yr) / Ixx) * dt
    pq += ((M[1] - (Ixx - Izz) * p * yr) / Iyy) * dt
    yr += ((M[2] - (Iyy - Ixx) * p * pq) / Izz) * dt
    // Tire friction as impulses solved together over a few passes, so the wheels act on one rigid
    // airframe: braked mains hold the plane on a slope while the tailwheel rolls free.
    const rough = !runway(this.x, this.z)
    const rows: { at: V3; dir: V3; cap: number; mass: number; sum: number }[] = []
    const omega = (): V3 => [p * f[0] + pq * r[0] - yr * u[0], p * f[1] + pq * r[1] - yr * u[1], p * f[2] + pq * r[2] - yr * u[2]]
    const velocity = (at: V3): V3 => {
      const c = cross(omega(), at)
      return [this.vx + c[0], this.vy + c[1], this.vz + c[2]]
    }
    for (const { at, load, n, strut: s, wheel } of contacts) {
      if (!load) continue
      let along = unit(sub(f, scale(n, dot(f, n))))
      let across = cross(along, n)
      if (s.steer) {
        // The tailwheel steers with the pedals at taxi speeds.
        const angle = this.pedal * 0.45 * (1 - smooth(8, 16, V))
        const c = Math.cos(angle),
          sn = Math.sin(angle)
        ;[along, across] = [sub(scale(along, c), scale(across, sn)), [across[0] * c + along[0] * sn, across[1] * c + along[1] * sn, across[2] * c + along[2] * sn]]
      }
      const vc = velocity(at)
      const slip = Math.atan2(dot(vc, across), Math.abs(dot(vc, along)) + 0.1)
      const braking = brakes[wheel] * Math.min(0.6 * load, this.gear.brake)
      // A tailwheel forced far sideways breaks out of its steering and castors freely.
      const grip = s.grip * clamp(Math.abs(slip) / s.slip) * (s.swivel ? 1 - 0.95 * smooth(0.2, 0.4, Math.abs(slip)) : 1)
      const rolling = (rough ? this.gear.rough : this.gear.roll) * load + braking
      for (const [dir, limit] of [[along, rolling], [across, grip * load]] as const) {
        const arm = cross(at, dir)
        const k = 1 / A.mass + dot(arm, f) ** 2 / Ixx + dot(arm, r) ** 2 / Iyy + dot(arm, u) ** 2 / Izz
        rows.push({ at, dir, cap: limit * dt, mass: 1 / k, sum: 0 })
      }
    }
    for (let pass = 0; pass < 4; pass++)
      for (const row of rows) {
        const next = clamp(row.sum - dot(velocity(row.at), row.dir) * row.mass, -row.cap, row.cap)
        const j = next - row.sum
        row.sum = next
        this.vx += (row.dir[0] * j) / A.mass
        this.vy += (row.dir[1] * j) / A.mass
        this.vz += (row.dir[2] * j) / A.mass
        const t = cross(row.at, scale(row.dir, j))
        p += dot(t, f) / Ixx
        pq += dot(t, r) / Iyy
        yr -= dot(t, u) / Izz
      }
    // A plane resting on its wheels comes to rest exactly instead of creeping.
    const still =
      contacts.length === 3 &&
      rows.every((row) => Math.abs(row.sum) < row.cap * 0.999 && Math.abs(dot(velocity(row.at), row.dir)) < 0.005)
    if (still && Math.hypot(this.vx, this.vy, this.vz) < 0.02 && Math.abs(p) + Math.abs(pq) + Math.abs(yr) < 0.02) {
      this.vx = this.vy = this.vz = 0
      p = pq = yr = 0
    }

    // Rotate the body, with the inertia coupling that matters in a spin.
    const w: V3 = [p * f[0] + pq * r[0] - yr * u[0], p * f[1] + pq * r[1] - yr * u[1], p * f[2] + pq * r[2] - yr * u[2]]
    const df = cross(w, f),
      du = cross(w, u)
    const nf = unit([f[0] + df[0] * dt, f[1] + df[1] * dt, f[2] + df[2] * dt])
    let nu: V3 = [u[0] + du[0] * dt, u[1] + du[1] * dt, u[2] + du[2] * dt]
    nu = unit(sub(nu, scale(nf, dot(nu, nf))))
    const nr = cross(nf, nu)
    this.pitch = Math.asin(clamp(nf[1], -1, 1))
    if (Math.abs(nf[1]) < 0.999) {
      this.heading += wrap(Math.atan2(nf[0], -nf[2]) - this.heading)
      this.bank = Math.atan2(-nr[1], nu[1])
    }
    this.rollRate = p
    this.pitchRate = pq
    this.yawRate = yr
    // The velocity is the centre of gravity's; the position is the reference point's.
    const before = world(Gear.cg),
      after = toWorld([nf, nu, nr], Gear.cg)
    this.x += this.vx * dt + before[0] - after[0]
    this.y += this.vy * dt + before[1] - after[1]
    this.z += this.vz * dt + before[2] - after[2]
    this.speed = Math.hypot(this.vx, this.vy, this.vz)
    this.rumble += (clamp(working / 1.2) - this.rumble) * Math.min(1, dt * 12)

    const touching = contacts.length > 0
    if (touching && !this.ground) {
      this.touchdown = impact
      if (impact > this.gear.sink) this.crash = 'Hard landing'
    }
    if (wet) this.crash = 'In the river'
    // Wingtips and the propeller hit the ground when the plane leans or noses over too far.
    if (reach < 4 && !this.crash) {
      const low = (b: V3) => {
        const at = world(b)
        return this.y + at[1] < Math.max(0, altitude(this.x + at[0], this.z + at[2]))
      }
      const hub = Gear.propeller.hub
      const down = unit(sub([0, -1, 0], scale(nf, -nf[1])))
      const disc = world(hub)
      const tip: V3 = [disc[0] + down[0] * Gear.propeller.radius, disc[1] + down[1] * Gear.propeller.radius, disc[2] + down[2] * Gear.propeller.radius]
      if (Gear.wingtips.some(low)) this.crash = 'Wing strike'
      else if (this.y + tip[1] < Math.max(0, altitude(this.x + tip[0], this.z + tip[2]))) this.crash = 'Nose strike'
    }
    this.ground = touching
    if (!touching) this.airborne += dt
    const edge = worldBounds
    if (this.x < edge.minX || this.x > edge.maxX || this.z < edge.minZ || this.z > edge.maxZ)
      this.crash = 'Beyond the map'
  }
  get completed() {
    return (
      !this.crash &&
      this.ground &&
      this.speed < 0.1 &&
      this.airborne > 2 &&
      runway(this.x, this.z) === this.target
    )
  }
}
