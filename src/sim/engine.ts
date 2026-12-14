// The flight model's own O-320, used when the systems (src/systems) don't supply the engine: a
// mean-value engine with the same constants. The throttle's flow against the engine's demand sets
// the charge; the charge, the air's density and temperature at the intake, the mixture and
// carburettor heat set the indicated torque; friction and pumping take their share.

import { P0, R, T0, type Air } from './air'
import type { Craft } from './parts/compile'

export type EngineOutput = { torque: number; power: number; charge: number; fuelFlow: number }

// The throttle valve's flow, as charge at rated speed: the stop's fixed flow plus a butterfly's
// opening (judgement: about quadratic, enough wide open that the engine fills at any speed).
const flow = (craft: Craft, throttle: number) => craft.engine.idleFlow + 2 * throttle * throttle

// The brake torque (N m) at crank speed `omega` (rad/s), throttle 0 to 1, mixture 1 full rich to 0
// cut-off.
export function engineTorque(
  craft: Craft,
  omega: number,
  throttle: number,
  air: Air,
  mixture = 1,
  carbHeat = false,
  out: EngineOutput = { torque: 0, power: 0, charge: 0, fuelFlow: 0 },
) {
  const e = craft.engine
  const speed = Math.max(omega, 1) / e.ratedSpeed
  // A smooth minimum of a full cylinder and what the throttle lets through.
  const ratio = flow(craft, Math.max(0, Math.min(1, throttle))) / speed
  const charge = ratio / (1 + ratio ** 8) ** (1 / 8)
  const intake = air.temperature + (carbHeat ? e.carbHeatRise : 0)
  // Air mass per stroke goes as pressure over the square root of temperature (the usual altitude
  // correction for a normally aspirated engine).
  const breathing = (air.pressure / P0) * Math.sqrt(T0 / intake)
  // The carburettor meters fuel by the venturi's pressure drop, so its fuel-air ratio rises as the
  // square root of the air's thinning; the mixture lever leans it.
  const sigma = air.pressure / (R * intake) / 1.225
  const far = (e.fullRich * Math.max(0, Math.min(1, mixture))) / Math.sqrt(sigma)
  const shape = (f: number) =>
    f >= e.bestPower ? 1 - ((f - e.bestPower) / 0.05) ** 2 : 1 - ((e.bestPower - f) / (e.bestPower - e.leanLimit)) ** 2
  const burning = Math.max(0, shape(far)) / shape(e.fullRich)
  const indicated = e.indicated * charge * breathing * burning
  out.charge = charge
  out.torque = indicated - e.friction - e.frictionSlope * Math.max(0, omega) - e.pumping * (1 - charge)
  out.power = out.torque * omega
  out.fuelFlow = e.airFlow * charge * speed * breathing * far
  return out
}
