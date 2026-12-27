import { clamp, smooth } from '../land'
import type { Surface } from '../surface'
import { skis } from './parts/n72ak'
import { IN } from './parts/units'
import type { Snow } from './soft'

// How skis slide, grip and freeze down. How far they sink is the snow's business (./soft), from the
// flat contact in the parts list. Every force here is a share of the load on the ski.

// Judgement, from ski and sledge runners on snow: about 0.05 on cold dry snow, two to three times
// that once meltwater holds on to the bottom, a little less than either on ice, and steel runners
// grinding on stones. Turf and moss are slick, wet more so.
const cold = 0.05, wet = 0.13, ice = 0.03
const bare = { gravel: 0.38, rock: 0.45, sand: 0.45, grass: 0.28, tundra: 0.32, ice } as const

/** What holds a ski back as it slides, and the most its edges hold sideways. Soaked snow drags at any temperature, and glazed snow is nearly ice. */
export function glide(on: Pick<Surface, 'kind' | 'moisture'>, under: Snow, celsius: number, speed: number) {
  const lying = on.kind === 'ice' && !(under.fresh || under.old) ? 0 : smooth(0.005, 0.04, Math.max(under.fresh, under.old))
  const damp = Math.max(clamp(under.damp ?? 0), smooth(-4, 1, celsius)), glaze = clamp(under.glaze ?? 0)
  const snow = cold + (wet - cold) * damp, ground = bare[on.kind] * (1 - 0.25 * clamp(on.moisture))
  // Standing still it settles in and takes a shove to start.
  const still = 0.05 * (1 - smooth(0.1, 1, speed))
  // The runners cut a groove only once the ski is moving along it.
  const groove = 0.08 + 0.17 * smooth(1, 8, speed)
  const mix = (a: number, b: number, t: number) => a + (b - a) * t
  return {
    drag: mix(ground, mix(snow, ice, glaze) + still, lying),
    edge: mix(on.kind === 'ice' ? 0.04 : ground, mix(groove, 0.05, glaze) + still, lying),
  }
}

/**
 * How far ahead of the axle a ski carries its load, m. It swings freely until the airplane noses down
 * past what the check cable at its heel gives, then the toe props the airplane up. `nose` is the sine
 * of the nose's angle over the ground.
 */
export const toe = (nose: number) => (skis.ahead - (skis.length - skis.flat)) * IN * smooth(0.08, -0.08, nose)

// Skis stopped warm melt what is under them, and it freezes to the bottoms.
const sets = 5, solid = 30 // game minutes standing
/** Share of the load that skis frozen solid hold beyond their friction: more than the propeller pulls. */
const grip = 0.7
/** Minutes of freezing that one kick from the pilot on foot breaks. */
export const kick = 10
/** How hard skis that have stood this long are frozen down, 0 loose to 1 solid. */
export const frozen = (minutes: number, celsius: number) => smooth(sets, solid, minutes) * smooth(-1, -8, celsius)
export const holds = (share: number) => grip * share
/** Working them loose: the minute they would have stopped at to be this much less frozen. */
export const loosened = (since: number, now: number, minutes: number) => now - Math.max(0, Math.min(solid, now - since) - minutes)
/**
 * Minutes of freezing broken by moving the tail: the travel of the stick and pedals (1 from centre
 * to stop) in the blast of a propeller pulling `pull` of the airplane's weight. Two or three full
 * swings at high power free it, and at idle nothing moves.
 */
export const wag = (travel: number, pull: number) => 6 * travel * smooth(0.08, 0.28, pull)
