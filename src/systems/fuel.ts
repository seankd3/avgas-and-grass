// Two wing tanks feeding the carburettor by gravity through the selector valve
// (TCDS 1A2: 18 US gal each in the PA-18-150), after Vehicle Build Lab's
// `crates/sim/src/fuel.rs`: the engine draws from the tanks its line reaches, and
// the float bowl and line hold enough to run on for a little while after the
// supply stops. That is the starvation delay.

export const TANK = 68.1 // L, 18 US gal
export const UNUSABLE = 1.9 // L each left below the outlet in level flight
const BOWL = 0.15 // L in the float bowl, gascolator and line below the valve
export const FEED = 0.05 // L/s gravity can push through the line with the valve open

export type Selector = 'L' | 'BOTH' | 'R' | 'OFF'
export type Fuel = {
  left: number // L
  right: number // L
  bowl: number // L of fuel below the valve
  water: number // L of water past the gascolator, in the line and float bowl: it reaches the jet first
}

export function fuel(left = TANK, right = left): Fuel {
  return { left, right, bowl: BOWL, water: 0 }
}

const usable = (litres: number) => Math.max(0, litres - UNUSABLE)
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))

/**
 * What is in the fuel that shouldn't be. `water`: litres of free water settled in the tank sumps
 * and the gascolator bowl, from condensation or a wet drum. `filter`: how far sediment has
 * blocked the gascolator screen, 0 clean .. 1 shut.
 */
export type FuelWear = { water: number; filter: number }

// The gascolator bowl holds about 0.1 L of water below its outlet. Water is denser than fuel, so
// it settles at each tank's outlet and runs down the line first; past the bowl's share it reaches
// the carburettor and the engine stops firing until it has passed.
export const TRAP = 0.1 // L

/**
 * One step, request and allocate: the line refills the bowl from the tanks the selector reaches
 * (both in proportion to their head on BOTH), then the carburettor asks for `demand` L/s. A
 * blocked screen slows the refill, and water past the gascolator comes down the line ahead of
 * the fuel and settles in the bowl, where the jet draws it first. Returns `share`, the share of
 * the demand that was fuel (with no demand, 1 if the bowl holds fuel), `water`, the share that
 * was water, and `litres` of fuel given. Mutates `f` and `wear`.
 */
export function supply(f: Fuel, selector: Selector, demand: number, dt: number, wear?: FuelWear) {
  if (!Number.isFinite(dt) || dt <= 0) return { share: f.bowl > 0 ? 1 : 0, water: 0, litres: 0 }
  const want = Number.isFinite(demand) ? Math.max(0, demand) * dt : 0
  const left = selector === 'L' || selector === 'BOTH' ? usable(f.left) : 0
  const right = selector === 'R' || selector === 'BOTH' ? usable(f.right) : 0
  const reach = left + right
  // Water past the trap waits at the outlets of the tanks the valve opens onto.
  const sump = selector !== 'OFF' && wear ? Math.max(0, wear.water - TRAP) : 0
  const open = 1 - clamp(wear?.filter ?? 0)
  const inflow = Math.max(0, Math.min(FEED * open * dt, BOWL - f.bowl - f.water + want, reach + sump))
  const slug = Math.min(inflow, sump)
  const gas = inflow - slug
  if (wear) wear.water -= slug
  if (gas > 0) {
    f.left -= (gas * left) / reach
    f.right -= (gas * right) / reach
  }
  f.water += slug
  f.bowl += gas
  const water = Math.min(want, f.water)
  f.water -= water
  const given = Math.min(want - water, f.bowl)
  f.bowl -= given
  return {
    share: want > 0 ? given / want : f.bowl > 0 ? 1 : 0,
    water: want > 0 ? water / want : 0,
    litres: given,
  }
}

/** `supply` without wear: returns the share of the demand the bowl could give. Mutates `f`. */
export function draw(f: Fuel, selector: Selector, demand: number, dt: number) {
  return supply(f, selector, demand, dt).share
}

/** Takes `litres` for a primer stroke from the bowl. Returns the share it got. */
export function take(f: Fuel, litres: number) {
  const given = Math.min(litres, f.bowl)
  f.bowl -= given
  return litres > 0 ? given / litres : 0
}

export const total = (f: Fuel) => f.left + f.right + f.bowl
