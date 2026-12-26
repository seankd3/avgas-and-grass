import { altitude, clamp, noise, smooth } from '../land'
import { townGap } from '../clearings'

// How the land sorts what falls on it. Wind strips the crests and the slopes that face it and
// drops the snow in hollows, behind crests and against buildings. Water runs off the slopes and
// stands in the low ground. The wheels, the boots and the picture all read this one shape.

/** Metres between the points where the shape of the land is worked out. */
export const pitch = 8
/** The climb along x and along z, rise over run, and how far the ground is a hollow, about -1 to 1. */
export type Lie = [climbX: number, climbZ: number, hollow: number]
const kept = new Map<number, Lie>()

/** The slopes and the curve of the ground, made into a lie. Patches of a stone's throw vary on their own. */
export const lieOf = (x: number, z: number, climbX: number, climbZ: number, curve: number): Lie => [climbX, climbZ,
  clamp(3 * curve, -0.8, 0.8) + 0.9 * (noise(x / 27, z / 27) - 0.5) + 0.5 * (1 - smooth(0, 12, townGap(x, z)))]

function node(i: number, j: number) {
  const key = (i + 0x200000) * 0x400000 + j + 0x200000
  let lie = kept.get(key)
  if (!lie) {
    const x = i * pitch, z = j * pitch, reach = 2 * pitch
    const e = altitude(x + reach, z), w = altitude(x - reach, z), s = altitude(x, z + reach), n = altitude(x, z - reach)
    lie = lieOf(x, z, (e - w) / (2 * reach), (s - n) / (2 * reach), (e + w + s + n - 4 * altitude(x, z)) / reach)
    if (kept.size > 20000) kept.clear()
    kept.set(key, lie)
  }
  return lie
}

/** The lie of the land at a point, eased between the four worked-out points around it. */
export function lieAt(x: number, z: number, out: Lie = [0, 0, 0]) {
  const i = Math.floor(x / pitch), j = Math.floor(z / pitch), u = x / pitch - i, v = z / pitch - j
  const a = node(i, j)
  if (!u && !v) return Object.assign(out, a)
  const b = node(i + 1, j), c = node(i, j + 1), d = node(i + 1, j + 1)
  for (let k = 0; k < 3; k++) out[k] = (1 - v) * ((1 - u) * a[k] + u * b[k]) + v * ((1 - u) * c[k] + u * d[k])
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
