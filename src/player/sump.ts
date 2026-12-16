// The gascolator's quick drain under the cowl, worked on foot before a flight: push the valve up
// with the sampler cup until the fuel runs clear. What it drains is the systems' own water
// (src/systems/maintenance's `fuel-sump` job), so the engine and Hank's squawk sheet see it gone.
import type { ServiceJob, ServiceTarget, SystemsWear } from '../systems/maintenance'

export type Sumped = {
  wear: SystemsWear
  fuel: { water: number } // L of water already past the gascolator, in the line
  serviceSystem(target: ServiceTarget): ServiceJob[]
}

/** Drains the sumps and the gascolator; returns the one line the pilot reads off the cup. */
export function drainSump(machine: Sumped) {
  const water = machine.wear.water + machine.fuel.water
  machine.serviceSystem('fuel-sump')
  return water > 0 ? `Drained ${Math.max(1, Math.round(water * 1000))} cc of water from the sump. Runs clear now` : 'Fuel ran clear'
}
