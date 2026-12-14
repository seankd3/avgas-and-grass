// Two wing tanks feeding the carburettor by gravity through the selector valve
// (TCDS 1A2: 18 US gal each in the PA-18-150), after Vehicle Build Lab's
// `crates/sim/src/fuel.rs`: the engine draws from the tanks its line reaches, and
// the float bowl and line hold enough to run on for a little while after the
// supply stops. That is the starvation delay.

export const TANK = 68.1 // L, 18 US gal
export const UNUSABLE = 1.9 // L each left below the outlet in level flight
const BOWL = 0.15 // L in the float bowl, gascolator and line below the valve
const FEED = 0.05 // L/s gravity can push through the line with the valve open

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
 * One step: the line refills the bowl from the tanks the selector reaches (both in
 * proportion to their head on BOTH), then the carburettor asks for `demand` L/s.
 * Returns the share of the demand the bowl could give. Mutates `f`.
 */
export function draw(f: Fuel, selector: Selector, demand: number, dt: number) {
  const left = selector === 'L' || selector === 'BOTH' ? usable(f.left) : 0
  const right = selector === 'R' || selector === 'BOTH' ? usable(f.right) : 0
  const reach = left + right
  const inflow = Math.min(FEED * dt, BOWL - f.bowl + demand * dt, reach)
  if (inflow > 0) {
    f.left -= (inflow * left) / reach
    f.right -= (inflow * right) / reach
    f.bowl += inflow
  }
  const want = demand * dt
  const given = Math.min(want, f.bowl)
  f.bowl -= given
  return want > 0 ? given / want : 1
}

/** Takes `litres` for a primer stroke from the bowl. Returns the share it got. */
export function take(f: Fuel, litres: number) {
  const given = Math.min(litres, f.bowl)
  f.bowl -= given
  return litres > 0 ? given / litres : 0
}

export const total = (f: Fuel) => f.left + f.right + f.bowl
