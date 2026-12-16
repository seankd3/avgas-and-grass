// The career and the live airplane's systems (src/systems) share one record of wear by cause. The
// flight wears the machine's copy in place; the career keeps the copy that is saved. These keep the
// two together: the career's follows the machine's, and what the career does to the airplane
// (fuel from a drum, Hank's work) is done to the machine as well. Without a machine the career's
// own record is the airplane's.
import { serviceTarget, type Work } from './economy'
import type { Career } from './model'
import { readWear, type ServiceJob, type ServiceTarget, type SystemsWear } from '../systems/maintenance'

export interface Machine {
  wear: SystemsWear
  serviceSystem(target: ServiceTarget): ServiceJob[]
}

/** The career's record takes the machine's wear. */
export function pull(career: Career, machine?: Machine) {
  if (machine) career.state.plane = { ...career.state.plane, wear: readWear(machine.wear) }
}
/** The machine takes the career's wear: a career loaded, restored or started over. */
export function push(career: Career, machine?: Machine) {
  if (machine) machine.wear = readWear(career.state.plane.wear)
}

/** Buys `liters` of avgas at `placeId`, its drum's water and dirt going into the machine's sumps. */
export function refuel(career: Career, liters: number, placeId: string, machine?: Machine) {
  pull(career, machine)
  const cost = career.refuel(liters, placeId)
  push(career, machine)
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
