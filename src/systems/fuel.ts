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
  bowl: number // L below the valve
}

export function fuel(left = TANK, right = left): Fuel {
  return { left, right, bowl: BOWL }
}

const usable = (litres: number) => Math.max(0, litres - UNUSABLE)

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
 * One step: the line refills the bowl from the tanks the selector reaches (both in
 * proportion to their head on BOTH), then the carburettor asks for `demand` L/s. A
 * blocked screen slows the refill and water past the gascolator rides in with it.
 * Returns the share of the demand the bowl could give and the share of what reached
 * the carburettor that was water. Mutates `f` and `wear`.
 */
export function supply(f: Fuel, selector: Selector, demand: number, dt: number, wear?: FuelWear) {
  const left = selector === 'L' || selector === 'BOTH' ? usable(f.left) : 0
  const right = selector === 'R' || selector === 'BOTH' ? usable(f.right) : 0
  const reach = left + right
  const open = 1 - Math.min(1, Math.max(0, wear?.filter ?? 0))
  const inflow = Math.min(FEED * open * dt, BOWL - f.bowl + demand * dt, reach)
  let water = 0
  if (inflow > 0) {
    // What water there is past the trap comes down the line ahead of the fuel.
    const slug = wear && wear.water > TRAP ? Math.min(inflow, wear.water - TRAP) : 0
    if (wear) wear.water -= slug
    water = slug / inflow
    f.left -= ((inflow - slug) * left) / reach
    f.right -= ((inflow - slug) * right) / reach
    f.bowl += inflow
  }
  const want = demand * dt
  const given = Math.min(want, f.bowl)
  f.bowl -= given
  return { share: want > 0 ? given / want : 1, water }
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
