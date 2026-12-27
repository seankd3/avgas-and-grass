import { altitude, clamp, noise, smooth } from '../land'
import { townGap } from '../clearings'
import { region } from '../worldsim'

// How the land sorts what falls on it. Wind strips the crests and the slopes that face it and
// drops the snow in hollows, behind crests and against buildings. Water runs off the slopes and
// stands in the low ground. The wheels, the boots and the picture all read this one shape.

/** Metres between the points where the shape of the land is worked out. */
export const pitch = 8
/** The climb along x and along z, rise over run, and how far the ground is a hollow, about -1 to 1. */
export type Lie = [climbX: number, climbZ: number, hollow: number]

/** The slopes and the curve of the ground, made into a lie. Patches of a stone's throw vary on their own. */
export const lieOf = (x: number, z: number, climbX: number, climbZ: number, curve: number): Lie => [climbX, climbZ,
  clamp(3 * curve, -0.8, 0.8) + 0.9 * (noise(x / 27, z / 27) - 0.5) + 0.5 * (1 - smooth(0, 12, townGap(x, z)))]

// What was last worked out for each point, in squares of a fixed size that wrap around, a kilometre
// across. A tile and its neighbours share most of their points, and a wheel stays among four.
const side = 128, spot = (i: number, j: number) => (i & side - 1) * side + (j & side - 1)
const named = (i: number, j: number) => (i + 0x200000) * 0x400000 + j + 0x200000
const heightFor = new Float64Array(side * side).fill(NaN), heights = new Float64Array(side * side)
const lieFor = new Float64Array(side * side).fill(NaN), kept = new Float64Array(3 * side * side)
let worked = region
/** Points beyond the detailed land were guessed from the chart, so nothing worked out before it came may stay. */
function fresh() {
  if (worked === region) return
  worked = region
  heightFor.fill(NaN)
  lieFor.fill(NaN)
}

/** The ground at one of the points. */
export function height(i: number, j: number) {
  fresh()
  const k = spot(i, j), name = named(i, j)
  if (heightFor[k] !== name) {
    heights[k] = altitude(i * pitch, j * pitch)
    heightFor[k] = name
  }
  return heights[k]
}
/** Where the lie of a point is kept, worked out if it has to be. */
function node(i: number, j: number) {
  const k = spot(i, j), name = named(i, j)
  if (lieFor[k] !== name) {
    const reach = 2 * pitch
    const e = height(i + 2, j), w = height(i - 2, j), s = height(i, j + 2), n = height(i, j - 2)
    kept.set(lieOf(i * pitch, j * pitch, (e - w) / (2 * reach), (s - n) / (2 * reach), (e + w + s + n - 4 * height(i, j)) / reach), 3 * k)
    lieFor[k] = name
  }
  return 3 * k
}

/** The lie of the land at a point, eased between the four worked-out points around it. */
export function lieAt(x: number, z: number, out: Lie = [0, 0, 0]) {
  fresh()
  const i = Math.floor(x / pitch), j = Math.floor(z / pitch), u = x / pitch - i, v = z / pitch - j
  const a = node(i, j)
  const b = u ? node(i + 1, j) : a, c = v ? node(i, j + 1) : a, d = u && v ? node(i + 1, j + 1) : u ? b : c
  for (let k = 0; k < 3; k++) out[k] = (1 - v) * ((1 - u) * kept[a + k] + u * kept[b + k]) + v * ((1 - u) * kept[c + k] + u * kept[d + k])
  return out
}

/**
 * The share of the snow that lies here, and how soaked the soil is. `blow` points where the wind has
 * carried the snow, no longer than 1, and `shelter` is how closed the trees are. Drawn by the same
 * sums in `layingLib` below.
 */
export function laying(lie: Lie, blowX: number, blowZ: number, shelter: number, soak: number) {
  const blown = Math.hypot(blowX, blowZ), open = 1 - 0.85 * shelter
  const share = clamp(1 + open * (1.5 * blown * lie[2] - 3 * (lie[0] * blowX + lie[1] * blowZ)), 0.1, 2.4)
  const low = clamp(0.4 + 0.8 * lie[2] - 2.5 * Math.hypot(lie[0], lie[1]))
  // High ground sheds its water first. The low ground stays wet for days.
  return { share, low, soak: soak > 0 ? Math.min(1, soak ** (1.7 - 1.3 * low)) : 0 }
}
/** The same sums for a shader: x the share of the snow, y how low the ground lies, z how soaked it is. */
export const layingLib = /* glsl */ `
  vec3 laying(vec3 lie, vec2 blow, float shelter, float soak){
    float share = clamp(1.+(1.-.85*shelter)*(1.5*length(blow)*lie.z-3.*dot(lie.xy,blow)),.1,2.4);
    float low = clamp(.4+.8*lie.z-2.5*length(lie.xy),0.,1.);
    return vec3(share,low,soak>0. ? min(1.,pow(soak,1.7-1.3*low)) : 0.);
  }
`
