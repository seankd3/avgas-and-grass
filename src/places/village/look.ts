import { random } from '../../land'
import { finish as f } from '../materials'

/** What the weather of a place does to its houses, and what its people build with. */
export type Climate = 'coast' | 'interior' | 'arctic' | 'mine'
export type Look = {
  wall: number
  roof: number
  trim: number
  door: number
  siding: number
  roofing: number
  /** Kept up, with straight eaves and whole paint. */
  kept: boolean
  /** False where the one painted board there is names another place. */
  sign?: boolean
}
type House = { kind: string; seed: number }

export const climateOf = ({ kind, z }: { kind: string; z: number }): Climate =>
  kind === 'mine' ? 'mine' : kind === 'port' ? 'coast' : kind === 'Arctic village' || z < -170000 ? 'arctic' : 'interior'

// Paint comes by barge in a few strong colours. People choose them to be found by in fog and snow.
const walls: Record<Climate, number[]> = {
  coast: [0xeeebe0, 0xb23a2c, 0x5d93bd, 0xe0a83c, 0x4f9580, 0xefd98e, 0x93bfd0, 0xbdb5a4, 0xcb6a34, 0xe9e4d6],
  interior: [0xb48d62, 0x8f4433, 0xe8e0cb, 0x557a55, 0xcf9d55, 0x9fa9a2, 0xa9704a, 0x6d8ea0, 0xe6cf8d],
  arctic: [0x3fa3a8, 0xe8b93e, 0x64a7d6, 0xcf4632, 0xf0eee6, 0x86b063, 0xe07a34, 0xc9cfd0, 0x6892c8],
  mine: [0xe5dfcf, 0xc6cbc8, 0xd29a3e, 0xe5dfcf, 0x9db0b4, 0xa6573a],
}
const tins = [0xc9d1d1, 0xb1b9b9, 0xc2caca, 0xb04334, 0x4b8068, 0x4f7ca3, 0xa8adaa, 0x9a5a3b]
const trims = [0xf4efe2, 0xf4efe2, 0xf4efe2, 0xe6d9bb, 0x35505c, 0x8f2f25]
const doors = [0x385449, 0xa8352a, 0x2f6187, 0xd89a33, 0x5c3d29, 0xe9e3d3]
/** Bare new tin beside a painted wall. */
const bright = 0xc9d1d1

const shared: Record<string, Partial<Look>> = {
  store: { wall: 0xc64a33, roof: bright, siding: f.batten },
  school: { wall: 0xe5ad3f, roof: 0x4f7ca3, siding: f.lap, sign: false },
  church: { wall: 0xf5f1e6, roof: 0x3f6f58, trim: 0xf5f1e6, siding: f.lap },
  clinic: { wall: 0xf0ede3, roof: 0xb04334, door: 0xad4229, siding: f.lap },
  shed: { wall: 0xa9b3b4, roof: 0xb8bfbf, siding: f.clad, roofing: f.roof },
}

/** Salt and low sun take a third of the colour out of paint. */
function faded(color: number) {
  const [r, g, b] = [color >> 16, (color >> 8) & 255, color & 255], grey = 0.3 * r + 0.59 * g + 0.11 * b
  return [r, g, b].reduce((all, c) => all * 256 + Math.round(c + (grey - c) * 0.34), 0)
}

/** One seeded look for a house, by its trade, its age and its weather. */
export function lookOf({ kind, seed }: House, climate: Climate): Look {
  const rng = random((seed ^ 0x51ab3) >>> 0), pick = <V>(list: readonly V[]) => list[Math.floor(rng() * list.length)]
  const log = kind === 'log', kept = rng() < (climate === 'mine' ? 0.35 : 0.55)
  const lapped = rng() < (climate === 'interior' ? 0.4 : 0.7), tinned = climate === 'mine' ? 0.5 : climate === 'arctic' ? 0.12 : 0.06
  const siding = rng() < tinned ? f.clad : lapped ? (kept ? f.lap : f.lapOld) : kept ? f.batten : f.battenOld
  const shakes = rng() < (climate === 'coast' ? 0.34 : climate === 'interior' ? 0.26 : 0)
  const look: Look = {
    wall: log ? pick([0xb98d5f, 0xa67a50, 0x8f6845, 0xc29b6b]) : pick(walls[climate]),
    roof: shakes ? pick([0x8d8171, 0x7b6f60, 0x9a8c78]) : pick(tins),
    trim: pick(trims),
    door: pick(doors),
    siding,
    roofing: shakes ? f.shake : f.roof,
    kept,
  }
  const own = shared[kind]
  const all = own ? { ...look, trim: trims[0], roofing: f.roof, kept: true, ...own } : look
  return { ...all, wall: faded(all.wall), roof: faded(all.roof), door: faded(all.door) }
}
