import { noise, smooth } from '../land'
import { freshwaterKind } from '../worldsim'
import { laying, layingLib, type Lie } from './lie'

// What lies on a frozen lake. The ice is flat, so the wind sorts its snow by itself into drifts and
// swept patches. Heavy new snow bends the ice down, and near the shore and the creek mouths water
// comes up through the cracks and stands in the bottom of the snow. Bush pilots call it overflow.
// The wheels, the boots and the picture all read these sums.

/** The old snow of the high country lies thinner on open ice, and a winter of wind has sorted it. */
const thin = 0.5, sorted = 0.8
/** New snow that starts to push the ice under, and the depth that floods every weak place, m. */
const heavy = [0.12, 0.28] as const
/** Beyond this depth of water a creek mouth weakens nothing, m. */
export const deepWater = 6

const flat: Lie = [0, 0, 0]
const share = (hollow: number, blowX: number, blowZ: number) => {
  flat[2] = hollow
  return Math.max(0, laying(flat, blowX, blowZ, 0, 0).share - 0.3 * Math.hypot(blowX, blowZ))
}

/** Snow on lake ice: `fresh` and `old` in metres, and `flood`, how far water stands in the bottom of it, 0 to 1. */
export function iceSnow(x: number, z: number, depth: number, inlet: number, fresh: number, old: number, blowX: number, blowZ: number) {
  if (fresh <= 0 && old <= 0) return { fresh: 0, old: 0, flood: 0 }
  const hollow = 3.5 * (noise(x / 31, z / 31) - 0.5) + 1.5 * (noise(x / 9 + 40, z / 9 - 70) - 0.5)
  // The ice is grounded at the very edge, weak just off the shore and thick over deep water.
  const near = smooth(0.05, 0.4, depth) * (1 - smooth(2, deepWater, depth))
  const flood = smooth(heavy[0], heavy[1], fresh) * near * smooth(0.58, 0.72, noise(x / 47 - 90, z / 47 + 20) + 0.3 * inlet)
  const lies = share(hollow, blowX, blowZ)
  // Wet snow stays where it is.
  return { fresh: fresh * (lies + (Math.max(lies, 0.8) - lies) * flood), old: old && thin * old * share(hollow, sorted, 0), flood }
}

/** The same sums for a shader: x the new snow, y the old, m, and z how flooded they are. */
export const iceSnowLib = /* glsl */ `
  ${layingLib}
  float iceHash(float i, float j){
    uint n = uint(int(i))*374761393u+uint(int(j))*668265263u;
    n = (n^(n>>13u))*1274126177u;
    return float(n^(n>>16u))/4294967295.;
  }
  float iceNoise(float x, float z){
    float i = floor(x), j = floor(z), a = smoothstep(0.,1.,x-i), b = smoothstep(0.,1.,z-j);
    return mix(mix(iceHash(i,j),iceHash(i+1.,j),a),mix(iceHash(i,j+1.),iceHash(i+1.,j+1.),a),b);
  }
  float iceShare(float hollow, vec2 blow){
    return max(0.,laying(vec3(0.,0.,hollow),blow,0.,0.).x-.3*length(blow));
  }
  vec3 iceSnow(vec2 p, float depth, float inlet, float fresh, float old, vec2 blow){
    float hollow = 3.5*(iceNoise(p.x/31.,p.y/31.)-.5)+1.5*(iceNoise(p.x/9.+40.,p.y/9.-70.)-.5);
    float near = smoothstep(.05,.4,depth)*(1.-smoothstep(2.,${deepWater}.,depth));
    float flood = smoothstep(${heavy[0]},${heavy[1]},fresh)*near*smoothstep(.58,.72,iceNoise(p.x/47.-90.,p.y/47.+20.)+.3*inlet);
    float lies = iceShare(hollow,blow);
    return vec3(fresh*mix(lies,max(lies,.8),flood),${thin}*old*iceShare(hollow,vec2(${sorted},0.)),flood);
  }
`

const pitch = 8, reaches = [14, 30, 48], kept = new Map<number, number>()
function node(i: number, j: number) {
  const key = (i + 0x200000) * 0x400000 + j + 0x200000
  let near = kept.get(key)
  if (near === undefined) {
    near = 0
    for (const r of reaches) {
      for (let k = 0; k < 8 && !near; k++) {
        const a = k * Math.PI / 4
        if (freshwaterKind(i * pitch + r * Math.cos(a), j * pitch + r * Math.sin(a)) === 'stream') near = 1 - (r - reaches[0]) / 50
      }
      if (near) break
    }
    if (kept.size > 20000) kept.clear()
    kept.set(key, near)
  }
  return near
}
/** How near a creek runs in or out of the lake, 0 to 1. The water mesh carries the same number (src/env/water/channel.ts). */
export function inletAt(x: number, z: number) {
  const i = Math.floor(x / pitch), j = Math.floor(z / pitch), u = x / pitch - i, v = z / pitch - j
  if (!u && !v) return node(i, j)
  return (1 - v) * ((1 - u) * node(i, j) + u * node(i + 1, j)) + v * ((1 - u) * node(i, j + 1) + u * node(i + 1, j + 1))
}
