// The career and the live airplane's systems (src/systems) share one record of wear by cause. The
// flight wears the machine's copy in place; the career keeps the copy that is saved. These keep the
// two together: the career's follows the machine's, and what the career does to the airplane
// (fuel from a drum, Hank's work) is done to the machine as well. Without a machine the career's
// own record is the airplane's.
import { serviceTarget, type Work } from './economy'
import { cub } from './loadsheet'
import type { Career } from './model'
import { capacity } from '../systems/electrics'
import { TANK } from '../systems/fuel'
import { readWear, type ServiceJob, type ServiceTarget, type SystemsWear } from '../systems/maintenance'

export interface Machine {
  wear: SystemsWear
  electrics?: { charge: number }
  fuel?: { left?: number; right?: number; water: number }
  serviceSystem(target: ServiceTarget): ServiceJob[]
}

export const tankLimit = (longRange: boolean) => (longRange ? cub.longRangeFuelL / 2 : TANK)

const cleanWater = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(100, v) : 0)
const cleanTank = (v: unknown, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : undefined
export function readFuel(raw: unknown, longRange: boolean): [number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 2) return undefined
  const max = tankLimit(longRange)
  const left = cleanTank(raw[0], max)
  const right = cleanTank(raw[1], max)
  return left !== undefined && right !== undefined ? [left, right] : undefined
}
const cleanCharge = (v: unknown, wear: SystemsWear) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  const full = capacity(wear)
  return Math.min(full, Math.max(0, v))
}

/** The career's record takes the machine's wear, live line water, wing fuel and battery charge. */
export function pull(career: Career, machine?: Machine) {
  if (!machine) return
  const wear = readWear(machine.wear)
  const lineWater = machine.fuel ? cleanWater(machine.fuel.water) : cleanWater(career.state.plane.lineWater)
  const charge = machine.electrics ? cleanCharge(machine.electrics.charge, wear) : career.state.plane.charge
  const hasTanks = machine.fuel !== undefined && typeof machine.fuel.left === 'number' && typeof machine.fuel.right === 'number'
  const fuel = hasTanks
    ? readFuel([machine.fuel!.left, machine.fuel!.right], career.kit.longRange)
    : readFuel(career.state.plane.fuel, career.kit.longRange)
  const plane = { ...career.state.plane, wear }
  if (lineWater > 0) plane.lineWater = lineWater
  else delete plane.lineWater
  if (charge !== undefined && charge < capacity(wear) - 1e-6) plane.charge = charge
  else delete plane.charge
  if (fuel !== undefined) {
    plane.fuel = fuel
    if (hasTanks) career.state.fuelL = fuel[0] + fuel[1]
  } else delete plane.fuel
  career.state.plane = plane
}
/** The machine takes the career's wear, line water, wing fuel and battery charge: loaded, restored or reset. */
export function push(career: Career, machine?: Machine) {
  if (!machine) return
  const wear = readWear(career.state.plane.wear)
  machine.wear = wear
  if (machine.fuel) {
    machine.fuel.water = cleanWater(career.state.plane.lineWater)
    if (typeof machine.fuel.left === 'number' && typeof machine.fuel.right === 'number') {
      const saved = readFuel(career.state.plane.fuel, career.kit.longRange)
      if (saved) {
        machine.fuel.left = saved[0]
        machine.fuel.right = saved[1]
      } else if (Number.isFinite(career.state.fuelL)) {
        const half = Math.min(tankLimit(career.kit.longRange), Math.max(0, career.state.fuelL / 2))
        machine.fuel.left = half
        machine.fuel.right = half
      }
    }
  }
  if (machine.electrics) {
    const c = cleanCharge(career.state.plane.charge, wear)
    machine.electrics.charge = c ?? capacity(wear)
  }
}

/** Buys `liters` of avgas at `placeId`, its drum's water and dirt going into the machine's sumps. */
export function refuel(career: Career, liters: number, placeId: string, machine?: Machine) {
  pull(career, machine)
  const cost = career.refuel(liters, placeId)
  push(career, machine)
  pull(career, machine)
  return cost
}

/**
 * Has Hank do `work`. Systems work, and the 100-hour that services every worn system, is done to
 * the machine itself, so its battery is charged and the water in its line drained too.
 */
export function repair(career: Career, work: Work, machine?: Machine) {
  pull(career, machine)
  if (!career.repair(work)) return false
  const target = serviceTarget(work)
  if (target && machine) {
    machine.serviceSystem(target)
    pull(career, machine)
  }
  return true
}
