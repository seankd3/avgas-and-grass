import { strips } from '../land'
import { chart, homeRegion, region } from '../worldsim'
import { findFeatures } from './features'
import { groundOf } from './ground'
import { whereabouts } from './lookup'
import { nameLand, type Name } from './names'
export type { Name } from './names'

/** Read the names off the survey. A second or two of work, so the chart worker does it. */
export const nameSurvey = () => chart ? nameLand(findFeatures(groundOf(chart, homeRegion ?? region)), strips) : []

// The printed chart is where the names are first set down. Everyone else reads them from it.
let known: readonly Name[] = []
export function learnNames(names: readonly Name[]) {
  known = names
}
/** What a pilot would call this spot, once the chart is printed. */
export const whereIs = (x: number, z: number) => whereabouts(known, x, z)
