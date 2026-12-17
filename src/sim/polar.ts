// A section's polar over the whole circle: lift, drag and quarter-chord moment at any angle, with
// a plain flap or control surface turned. Ported from Vehicle Build Lab's `crates/aero/src/polar.rs`
// and `flap.rs`, which cite every figure. Three flows, blended:
//
// - attached, forwards: a line of the measured slope through the zero-lift angle, rounding over to
//   the most lift; the drag a bucket about its least, the moment the measured one;
// - a flat plate all round: normal force C_D,max sin α, C_D,max = 1.11 + 0.018 A (Viterna and
//   Corrigan, NASA CP-2230, 1982), centre of pressure from the quarter chord at 0° to the half
//   chord at 90° (Hoerner, Fluid-Dynamic Lift, ch. 21);
// - attached, backwards near 180°: 0.7 of the forward slope (AirfoilPrep).
//
// Each attached flow fades past its stall as exp(−(Δα/spread)²), the plate taking what it leaves.

const DEG = Math.PI / 180

export type Section = {
  name: string
  zeroLift: number // rad, flap in line
  slope: number // per rad
  maxLift: number
  minLift: number
  rounding: number // how far below the most lift the curve leaves its line
  spread: number // rad: how fast the lift falls past the stall
  minDrag: number
  bucket: number // the lift the drag is least at
  rise: number // c_d = least + rise (c_l − bucket)²
  moment: number
  thickness: number
  reynolds: number // where it was measured
}

// USA 35B: NACA Report 352 (Jacobs and Anderson, 1931), figs. 68 and 69, R.N. 3,470,000, as Build Lab
// read it: slope 0.0905/°, lift 0.54 at 0°, most lift 1.374, profile drag 0.0095 at c_l 0.15 and
// 0.021 at 1.07, moment −0.065. The zero lift −5.97° follows from the slope and the 0.54 at 0°.
// The most lift here is 1.374 / 0.90 = 1.53: Report 352's models were aspect-ratio-6 wings and its
// correction to infinite aspect ratio moves only angle and drag, so its printed most lift is the
// model wing's, not the section's (Build Lab, devlog/2026-10-12/flight-handbook.md, "a finding for
// the air's owner").
export const usa35b: Section = {
  name: 'USA 35B',
  zeroLift: -5.97 * DEG,
  slope: 0.0905 / DEG,
  maxLift: 1.53,
  minLift: -0.9,
  rounding: 0.14,
  spread: 12 * DEG,
  minDrag: 0.0095,
  bucket: 0.15,
  rise: 0.0136,
  moment: -0.065,
  thickness: 0.117,
  reynolds: 3.47e6,
}

// Clark Y, NACA Report 352 fig. 75 (R.N. 3,610,000): the propeller blade's section (Build Lab's
// stand-in for the Sensenich 74DM's, after NACA Report 640's 5868-9 blade).
export const clarkY: Section = {
  name: 'Clark Y',
  zeroLift: -5.3 * DEG,
  slope: 0.093 / DEG,
  maxLift: 1.42,
  minLift: -0.9,
  rounding: 0.127,
  spread: 12 * DEG,
  minDrag: 0.0103,
  bucket: 0.25,
  rise: 0.0136,
  moment: -0.075,
  thickness: 0.117,
  reynolds: 3.61e6,
}

// The Cub's tail: welded tube and fabric, flat and thin, symmetrical (judgement: a 6 % section's
// slope a tenth under 2π, most lift ±1.0 with the quick stall of a thin section, a fabric surface's
// skin drag).
export const tailSection: Section = {
  name: 'tube-and-fabric tail',
  zeroLift: 0,
  slope: 0.9 * 2 * Math.PI,
  maxLift: 1.0,
  minLift: -1.0,
  rounding: 0.15,
  spread: 7 * DEG,
  minDrag: 0.009,
  bucket: 0,
  rise: 0.012,
  moment: 0,
  thickness: 0.06,
  reynolds: 2e6,
}

const MARGIN = 0.3
const BACKWARDS = 0.7

// Straight lines between a curve's points, held at its ends.
function read(curve: readonly (readonly [number, number])[], x: number) {
  if (x <= curve[0][0]) return curve[0][1]
  for (let i = 1; i < curve.length; i++)
    if (x <= curve[i][0]) {
      const [x0, y0] = curve[i - 1],
        [x1, y1] = curve[i]
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  return curve[curve.length - 1][1]
}
// Olson fig. 3a (NASA 20150006019), sealed plain flaps: η_δ by deflection, one row a chord share.
const ETA_DEFLECTIONS = [0, 5, 10, 20, 30, 40, 50, 60]
const ETA: [number, number[]][] = [
  [0.1, [0.76, 0.76, 0.73, 0.57, 0.44, 0.38, 0.36, 0.35]],
  [0.2, [0.85, 0.86, 0.83, 0.62, 0.47, 0.42, 0.39, 0.36]],
  [0.3, [0.9, 0.91, 0.88, 0.64, 0.5, 0.43, 0.4, 0.36]],
  [0.4, [0.92, 0.92, 0.88, 0.65, 0.5, 0.44, 0.4, 0.37]],
]
// DATCOM 6.1.1.3 as Scholz reprints it: base Δc_l,max by thickness (%), k₁ by flap chord (%), k₂ by
// deflection (°). Olson fig. 5: k_d by deflection.
const BASE = [[0, 1], [2, 1], [4, 0.99], [6, 0.95], [8, 0.85], [9, 0.8], [10, 0.81], [12, 0.88], [14, 1], [16, 1.2], [18, 1.48], [20, 1.6]] as const
const K1 = [[0, 0], [4, 0.33], [8, 0.58], [12, 0.72], [16, 0.84], [20, 0.92], [24, 0.99], [28, 1.03], [30, 1.05]] as const
const K2 = [[0, 0], [10, 0.24], [20, 0.46], [30, 0.64], [40, 0.79], [50, 0.91], [60, 1]] as const
const KD = [[10, 0.253], [20, 0.245], [30, 0.237], [40, 0.229], [50, 0.223], [60, 0.219], [70, 0.217]] as const

function eta(share: number, degrees: number) {
  // Each row read at the deflection, then between the rows at the chord share (no allocation: this
  // runs for every control strip every step).
  const d = ETA_DEFLECTIONS
  let k = 1
  while (k < d.length - 1 && degrees > d[k]) k++
  const t = Math.max(0, Math.min(1, (degrees - d[k - 1]) / (d[k] - d[k - 1])))
  const at = (row: number[]) => row[k - 1] + (row[k] - row[k - 1]) * t
  if (share <= ETA[0][0]) return at(ETA[0][1])
  for (let i = 1; i < ETA.length; i++)
    if (share <= ETA[i][0]) {
      const u = (share - ETA[i - 1][0]) / (ETA[i][0] - ETA[i - 1][0])
      return at(ETA[i - 1][1]) + (at(ETA[i][1]) - at(ETA[i - 1][1])) * u
    }
  return at(ETA[ETA.length - 1][1])
}

export type Coefficients = { lift: number; drag: number; moment: number; margin?: number }

const wrap = (a: number) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI))

// The section's coefficients at angle of attack `alpha` (any angle, rad), with a flap of chord share
// `share` turned `deflection` rad (trailing edge down positive). `ice` from 0 clean to 1 badly iced
// takes a third of the most lift and doubles the skin drag (judgement, of the order NASA's icing
// tunnel reports for rime on a general-aviation section). `out` is filled and returned.
// What a turned flap does to the section: kept per caller, so a control strip whose surface hasn't
// moved since its last step doesn't read the tables again.
export type FlapShift = { section?: Section; share: number; deflection: number; lift: number; max: number; min: number; drag: number; moment: number }
export const flapCache = (): FlapShift => ({ share: -1, deflection: NaN, lift: 0, max: 0, min: 0, drag: 0, moment: 0 })

function shift(s: Section, share: number, deflection: number, out: FlapShift) {
  out.section = s
  out.share = share
  out.deflection = deflection
  out.lift = out.max = out.min = out.drag = out.moment = 0
  if (!(share > 0 && deflection !== 0)) return out
  const degrees = Math.abs(deflection) / DEG
  const theta = Math.acos(2 * share - 1)
  const effectiveness = 1 - (theta - Math.sin(theta)) / Math.PI
  const e = eta(share, degrees)
  const dLift = e * effectiveness * s.slope * deflection
  const most = Math.min(read(BASE, 100 * s.thickness) * read(K1, 100 * share) * read(K2, degrees), Math.abs(dLift))
  out.lift = dLift
  if (deflection > 0) (out.max = most), (out.min = dLift)
  else (out.max = dLift), (out.min = -most)
  out.drag = read(KD, degrees) * s.slope * effectiveness * share * deflection * Math.sin(deflection)
  out.moment = -e * 0.5 * deflection * Math.sin(theta) * (1 - Math.cos(theta))
  return out
}
const scratch = flapCache()

export function coefficients(
  s: Section,
  alpha: number,
  share = 0,
  deflection = 0,
  ice = 0,
  out: Coefficients = { lift: 0, drag: 0, moment: 0 },
  plate = 1.11 + 0.018 * 7,
  cache: FlapShift = scratch,
  vgs = false,
) {
  if (cache.section !== s || cache.share !== share || cache.deflection !== deflection) shift(s, share, deflection, cache)
  const dLift = cache.lift,
    dMax = cache.max,
    dMin = cache.min,
    dDrag = cache.drag,
    dMoment = cache.moment
  const a = s.slope
  const max = Math.max(s.maxLift * (vgs ? 1.14 : 1) * (1 - 0.33 * ice) + dMax, MARGIN)
  const min = Math.min(s.minLift * (1 - 0.33 * ice) + dMin, -MARGIN)
  const minDrag = s.minDrag * (1 + ice)
  const over = Math.min(s.rounding, 0.5 * max),
    under = Math.min(s.rounding, 0.5 * -min)
  const w = (2 * over) / a,
    wUnder = (2 * under) / a
  const leave = (max - over) / a,
    leaveUnder = (min + under) / a
  const stall = leave + w,
    stallUnder = leaveUnder - wUnder
  const zero = s.zeroLift - dLift / a
  const fade = (past: number) => Math.exp(-((past / s.spread) ** 2))

  const al = wrap(alpha)
  const x = wrap(al - zero)
  let lift: number
  if (x >= stall) lift = max
  else if (x > leave) lift = max - (a / (2 * w)) * (stall - x) ** 2
  else if (x >= leaveUnder) lift = a * x
  else if (x > stallUnder) lift = min + (a / (2 * wUnder)) * (x - stallUnder) ** 2
  else lift = min
  const aheadDrag = minDrag + dDrag + s.rise * (lift - s.bucket - dLift) ** 2
  const aheadMoment = s.moment + dMoment
  const gAhead = x > stall ? fade(x - stall) : x < stallUnder ? fade(stallUnder - x) : 1

  const y = wrap(al - Math.PI)
  const backLift = BACKWARDS * a * Math.max(-stall, Math.min(stall, y))
  const gBehind = Math.abs(y) > stall ? fade(Math.abs(y) - stall) : 1

  const sin = Math.sin(al),
    cos = Math.cos(al)
  const normal = plate * sin
  const gPlate = Math.max(0, 1 - gAhead - gBehind)
  out.lift = lift * gAhead + backLift * gBehind + normal * cos * gPlate
  out.drag = aheadDrag * gAhead + (2 * minDrag + s.rise * backLift * backLift) * gBehind + (normal * sin + minDrag) * gPlate
  out.moment = aheadMoment * gAhead + 0.5 * backLift * gBehind - normal * (0.25 - 0.25 * cos) * gPlate
  out.margin = x - stall
  return out
}
