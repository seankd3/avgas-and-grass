import { core } from './erode'

/**
 * Rings around the eye run the same simulation, the first at 25 cm and each one
 * after it four times larger, so gullies and ledges carry on into the distance.
 * Three squares each way always reach one whole square from the eye.
 */
export const across = 3
export type Ring = {
  scale: number
  /** How strongly it shapes the ground. The survey already holds the largest forms. */
  gain: number
  /** Metres that the wrapping texture covers. */
  reach: number
  /** Full detail within the first distance, none beyond the second. */
  fade: readonly [number, number]
  /** Height above the ground at which it is no longer worth the work. */
  ceiling: number
}
export const rings: readonly Ring[] = [1, 4, 16].map(scale => ({
  scale, gain: scale === 16 ? 0.45 : 1, reach: across * core * scale, fade: [58 * scale, 88 * scale] as const, ceiling: [110, 700, 2400][Math.log2(scale) / 2],
}))

