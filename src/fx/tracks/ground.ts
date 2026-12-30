import type { Ground } from '../../sim/soft'
import type { Species } from '../../wildlife/behavior'

/**
 * How each surface shows a mark. `rim` is the share of the depth pushed up
 * beside it, `tone` how much darker the packed ground is, and `wear` how
 * quickly rain and wind take it away.
 */
export const looks: Record<Ground, { rim: number; tone: number; wear: number }> = {
  snow: { rim: 0.22, tone: 0, wear: 0 },
  dusting: { rim: 0.1, tone: 0.32, wear: 0 },
  gravel: { rim: 0.28, tone: 0.2, wear: 0.7 },
  sand: { rim: 0.34, tone: 0.2, wear: 2 },
  grass: { rim: 0.05, tone: 0.26, wear: 0.6 },
  soil: { rim: 0.3, tone: 0.38, wear: 0.8 },
  slush: { rim: 0.1, tone: 0.7, wear: 0 },
}

// Print length and width, m, and the whole animal's weight, kg. Two feet share it.
type Foot = { length: number; width: number; kg: number; boot?: boolean }
const feet = {
  // 75 kg of pilot in winter clothes and boots.
  pilot: { length: 0.3, width: 0.11, kg: 84, boot: true },
  dog: { length: 0.075, width: 0.06, kg: 28 },
  bear: { length: 0.24, width: 0.15, kg: 250 },
  moose: { length: 0.15, width: 0.12, kg: 450 },
  caribou: { length: 0.1, width: 0.11, kg: 130 },
  sheep: { length: 0.08, width: 0.06, kg: 80 },
  fox: { length: 0.05, width: 0.04, kg: 5 },
} satisfies Record<Exclude<Species, 'eagle' | 'raven'> | 'pilot' | 'dog', Foot>
export type Walker = keyof typeof feet
export const foot = (who: Walker): Foot => feet[who]
