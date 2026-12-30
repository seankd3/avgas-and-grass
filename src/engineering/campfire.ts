// An open wood fire: nine heaps of a small pile, each with its wood, how wet that is and how hot it
// burns. Dry wood catches from a match and lights its neighbours; damp wood has to be driven dry
// first, so it smoulders, smokes and may go out; rain cools and soaks it; wind feeds it and carries
// it downwind. Pure and stepped at a fixed rate, so it burns alike at any frame rate.
//
// Heat: air-dry softwood gives about 18 MJ/kg less the water it has to boil off, four fifths of it
// in an open fire, and roughly a quarter leaves as radiation (Fire Protection Handbook figures for
// wood cribs; the rates of catching, spreading and cooling are judgement, set against how long an
// armful lasts, about an hour and a half).

export type Heap = { kg: number; wet: number; heat: number }
export type Campfire = { heaps: Heap[]; match: number } // match: seconds the tinder still burns
export type Weather = { rain: number; windX: number; windZ: number }
export type Burning = {
  fuelKg: number
  wet: number // of the wood left, 0 dry to 1 soaked
  lit: boolean
  heatW: number // everything it gives off
  radiantW: number // the share that warms what faces it
  flame: number // 0 none, through a smoulder, to 1 a full blaze
  smoke: number // 0 clean to 1 a thick white column
}

export const side = 3
export const tick = 0.1
const full = 8 // kg: an armful, what a full blaze feeds on
const burn = 0.0017 // kg/s from a full blaze
const out = 0.02 // kg: only ash left

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
/** How hot a heap must be to burn, and how freely it does, by how wet it is. */
export const ignition = (wet: number) => 0.18 + 0.48 * wet
export const dryness = (wet: number) => clamp(1 - 0.88 * wet, 0.12, 1)
const lit = (h: Heap) => h.kg > 0 && h.heat >= ignition(h.wet)

export const lay = (kg: number, wet: number): Campfire => ({
  heaps: Array.from({ length: side * side }, () => ({ kg: kg / (side * side), wet: clamp(wet), heat: 0 })),
  match: 0,
})

/** More wood on top. A lot of it at once chokes the fire until it catches. */
export function feed(fire: Campfire, kg: number, wet: number) {
  for (const h of fire.heaps) {
    const more = kg / fire.heaps.length
    const all = h.kg + more
    if (all <= 0) continue
    h.wet = (h.wet * h.kg + clamp(wet) * more) / all
    h.heat *= 0.5 + (0.5 * h.kg) / all
    h.kg = all
  }
}

/** A match to the tinder in the middle: it burns a few seconds, long enough for wood that will catch. */
export function light(fire: Campfire) {
  fire.match = 9
}

const before = new Float64Array(side * side)
export function stepCampfire(fire: Campfire, w: Weather) {
  const wind = Math.hypot(w.windX, w.windZ),
    rain = clamp(w.rain)
  const blow = Math.min(wind, 12)
  const draught = 1 + 0.06 * blow
  fire.heaps.forEach((h, i) => (before[i] = lit(h) ? h.heat : 0))
  for (let i = 0; i < fire.heaps.length; i++) {
    const h = fire.heaps[i]
    if (h.kg <= 0) {
      h.heat = 0
      continue
    }
    const x = i % side,
      z = (i - x) / side
    // What burns beside it, mostly from upwind.
    let near = 0
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx,
          nz = z + dz
        if ((!dx && !dz) || nx < 0 || nz < 0 || nx >= side || nz >= side) continue
        const reach = Math.hypot(dx, dz)
        const lean = wind > 0 ? 1 - (0.08 * blow * (dx * w.windX + dz * w.windZ)) / (wind * reach) : 1
        near += (before[nz * side + nx] * Math.max(0.1, lean)) / reach
      }
    const dry = dryness(h.wet)
    const own = before[i] ? 0.42 * dry * draught * Math.min(1, (h.kg / full) * side * side * 4) : 0
    const tinder = fire.match > 0 && i === (side * side - 1) / 2 ? 0.35 : 0
    const cooling = 0.3 + 0.58 * h.wet + 1.1 * rain
    // Wood takes a minute or so to come up to its neighbours' heat; once alight it answers quickly.
    const pace = before[i] || tinder ? 1 : 0.06
    h.heat = clamp(h.heat + (own + tinder + 0.13 * near - cooling * h.heat) * pace * tick)
    // Heat drives the water off, rain puts it back.
    h.wet = clamp(h.wet + (0.006 * rain * (1 - 0.6 * h.heat) - 0.004 * h.heat * Math.min(1, 0.3 + h.wet)) * tick)
    h.kg -= Math.min(h.kg, spend(h, draught) * tick)
    if (h.kg * side * side < out) h.kg = h.heat = 0
  }
  fire.match = Math.max(0, fire.match - tick)
}
const spend = (h: Heap, draught: number) => (lit(h) ? (burn / (side * side)) * h.heat * dryness(h.wet) * draught * Math.sqrt((h.kg * side * side) / full) : 0)

export function burning(fire: Campfire, wind = 0): Burning {
  const draught = 1 + 0.06 * Math.min(wind, 12)
  let fuelKg = 0,
    water = 0,
    rate = 0,
    heatW = 0,
    blaze = 0,
    fumes = 0,
    any = false
  for (const h of fire.heaps) {
    fuelKg += h.kg
    water += h.kg * h.wet
    if (!lit(h)) continue
    any = true
    const kgS = spend(h, draught)
    rate += kgS
    heatW += kgS * 18e6 * (1 - 0.45 * h.wet) * 0.8
    blaze += (clamp((h.heat - 0.35) / 0.5) * Math.sqrt(Math.min(1, (h.kg * 18) / full))) / fire.heaps.length
    // Steam and unburnt tar: from wet wood, and from any too cool to flame.
    fumes += clamp(0.02 + 1.3 * h.wet + 0.6 * (1 - h.heat) ** 2) * Math.sqrt(Math.min(1, (h.kg * 9) / full)) / fire.heaps.length
  }
  return { fuelKg, wet: fuelKg ? water / fuelKg : 0, lit: any, heatW, radiantW: 0.25 * heatW, flame: clamp(blaze), smoke: clamp(fumes) ** 0.7 }
}

/** A saved fire, or undefined if it is not one. */
export function readCampfire(v: unknown): Campfire | undefined {
  const heaps = (v as Campfire | undefined)?.heaps
  if (!Array.isArray(heaps) || heaps.length !== side * side) return
  const ok = (n: unknown, hi: number) => typeof n === 'number' && n >= 0 && n <= hi
  if (!heaps.every((h) => h && ok(h.kg, 100) && ok(h.wet, 1) && ok(h.heat, 1))) return
  return { heaps: heaps.map(({ kg, wet, heat }) => ({ kg, wet, heat })), match: 0 }
}
