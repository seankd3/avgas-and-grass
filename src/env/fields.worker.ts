import { hold, layLand, region, worldReady, type Held, type Planes } from '../worldsim'
import { landShadeHeights } from '../weather/landHeights'
import { coverBytes } from './cover'
import { buildReliefBytes } from './relief'

/** Land to lay out and paint. Without `from`, this worker loads its own copy. */
export type Order = { goal: [row: number, col: number]; from?: Held; home?: Uint8Array; planes?: Planes }
/** Every map that colours or shades one piece of detailed land, and the corner it hangs from. */
export type Painted = { x: number; z: number; cover: Uint8Array; relief: Uint8Array; heights: Uint16Array }

self.onmessage = async ({ data: { goal, from, home, planes } }: MessageEvent<Order>) => {
  try {
    await worldReady
    if (from && planes) await layLand(from, home!, ...goal, planes)
    else if (from) hold(from)
    self.postMessage('laid')
    const land = region!
    const maps: Painted = { x: land.left, z: land.top, cover: coverBytes(land), relief: buildReliefBytes(land.head, land.water), heights: landShadeHeights(land) }
    self.postMessage(maps, { transfer: [maps.cover.buffer, maps.relief.buffer, maps.heights.buffer] })
  } catch (error) {
    // Reaches the page as an error of the worker, which a rejected promise would not.
    setTimeout(() => { throw error })
  }
}
