import { region, worldReady } from '../worldsim'
import { landShadeHeights } from '../weather/landHeights'
import { coverBytes } from './cover'
import { buildReliefBytes } from './relief'

/** Every map that colours or shades one piece of detailed land, and the corner it hangs from. */
export type Painted = { x: number; z: number; cover: Uint8Array; relief: Uint8Array; heights: Uint16Array }

async function paint() {
  await worldReady
  const land = region!
  const maps: Painted = { x: land.left, z: land.top, cover: coverBytes(land), relief: buildReliefBytes(land.head, land.water), heights: landShadeHeights(land) }
  self.postMessage(maps, { transfer: [maps.cover.buffer, maps.relief.buffer, maps.heights.buffer] })
}
void paint()
