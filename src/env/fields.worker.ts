import { hold, layLand, region, worldReady, type Held, type Planes } from '../worldsim'
import { landShadeHeights } from '../weather/landHeights'
import { coverBytes } from './cover'
import { loadOf, type Load } from './alpine/flow'
import { buildReliefBytes } from './relief'

/** Land to lay out and paint. Without `from`, this worker loads its own copy. */
export type Order = { goal: [row: number, col: number]; from?: Held; home?: Uint8Array; planes?: Planes }
/** Every map that colours or shades one piece of detailed land, and the corner it hangs from. */
export type Painted = { x: number; z: number; cover: Uint8Array; relief: Uint8Array; heights: Uint16Array; load: Load }

self.onmessage = async ({ data: { goal, from, home, planes } }: MessageEvent<Order>) => {
  try {
    // Shared workers receive their starting land in `from` (which calls `hold(from)` and
    // settles `worldReady`); only non-shared workers await their own initial `loadRegion`.
    if (from && planes) await layLand(from, home!, ...goal, planes)
    else if (from) hold(from)
    else await worldReady
    self.postMessage('laid')
    const land = region!
    const cover = coverBytes(land)
    const maps: Painted = { x: land.left, z: land.top, cover, load: loadOf(cover, land.left, land.top), relief: buildReliefBytes(land.head, land.water), heights: landShadeHeights(land) }
    self.postMessage(maps, { transfer: [maps.cover.buffer, maps.relief.buffer, maps.heights.buffer, maps.load.bytes.buffer] })
  } catch (error) {
    // Reaches the page as an error of the worker, which a rejected promise would not.
    setTimeout(() => { throw error })
  }
}
