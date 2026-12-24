import { core } from './erode'

/**
 * Two rings around the eye run the same simulation, one at 25 cm and one four
 * times larger, so gullies and ledges carry on past the fine ground. Three
 * squares each way always reach one whole square from the eye.
 */
export const across = 3
export type Ring = {
  scale: number
  /** Metres that the wrapping texture covers. */
  reach: number
  /** Full detail within the first distance, none beyond the second. */
  fade: readonly [number, number]
  /** Height above the ground at which it is no longer worth the work. */
  ceiling: number
}
export const rings: readonly Ring[] = [1, 4].map(scale => ({
  scale, reach: across * core * scale, fade: [58 * scale, 88 * scale] as const, ceiling: scale === 1 ? 110 : 700,
}))

