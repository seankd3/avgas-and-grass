import * as T from 'three'
import { smooth } from '../../land'
import type { HullContact } from '../../sim/floats'

// Half-angle of a point source's wake. Deep water keeps Kelvin's 19.5°
// cusp, which opens toward a broad bow wave near the shallow-water wave
// speed; beyond it only the Mach-like asin(1/Fr) wedge remains, so a tyre
// planing over a bar leaves a narrow V and the same pass over a pool a wide one.
const kelvin = Math.asin(1 / 3)
export function wakeAngle(speed: number, depth: number) {
  const froude = Math.max(0, speed) / Math.sqrt(9.81 * Math.max(0.02, depth))
  if (!(froude < 1.05)) return Number.isFinite(froude) ? Math.asin(1 / froude) : 0
  return kelvin + (Math.asin(1 / 1.05) - kelvin) * smooth(0.6, 1.05, froude)
}

// The surface already uses the full WebGL 2 fragment sampler budget. Carry
// four seconds of water-relative travel in two short polylines instead.
// Each has a live end plus samples at 1/4 second intervals, newest first.
const count = 18, interval = 0.25
const knot = () => ({ x: 0, z: 0, vx: 0, vz: 0, run: 0, strength: 0, born: -Infinity })
export function hullWake() {
  const history = [Array.from({ length: count }, knot), Array.from({ length: count }, knot)]
  const path = Array.from({ length: 2 * count }, () => new T.Vector4(0, 0, 0, 0))
  const bounds = new T.Vector4()
  const next = [0, 0]
  const uniforms = { keelPath: { value: path }, keelBounds: { value: bounds } }
  function reset() {
    bounds.set(1, 1, -1, -1)
    for (const p of path) p.set(0, 0, 0, 0)
    next.fill(0)
    for (const side of history) for (const k of side) {
      k.born = -Infinity
      k.strength = 0
    }
  }
  reset()
  function update(time: number, contacts?: readonly HullContact[]) {
    if (!contacts?.some(c => c.beam > 0) && bounds.x > bounds.z) return
    bounds.set(Infinity, Infinity, -Infinity, -Infinity)
    for (let i = 0; i < 2; i++) {
      const side = history[i], head = side[0], c = contacts?.[i]
      const speed = c && c.beam > 0 ? Math.hypot(c.run, c.slide) : 0
      const wet = !!c && speed > .35
      // Save the last wet end and a break on leaving the water. A skipping
      // float must not draw a chord across its airborne path on re-entry.
      const transition = wet !== (head.strength > 0)
      if (transition || (wet && head.born >= next[i] - 1e-6)) {
        // Keep the cadence independent of frame rounding at 30/60/120 Hz.
        next[i] = transition ? time : Math.max(next[i] + interval, time)
        const oldest = side.pop()!
        Object.assign(oldest, head)
        side.splice(1, 0, oldest)
      }
      head.born = time
      head.strength = 0
      if (wet) {
        head.x = c.x
        head.z = c.z
        head.vx = c.flowX
        head.vz = c.flowZ
        head.run = Math.min(6, speed * Math.tan(wakeAngle(speed, c.depth)))
        head.strength = smooth(.35, 3, speed) * smooth(0, .15, c.beam) * (.32 + .68 * smooth(2, 16, speed))
      }
      for (let j = 0; j < count; j++) {
        const k = side[j], out = path[i * count + j]
        const age = time - k.born
        const strength = k.strength * (1 - smooth(.12, 4, age))
        if (!(strength > 0)) {
          out.set(0, 0, 0, 0)
          continue
        }
        const x = k.x + k.vx * age, z = k.z + k.vz * age
        const spread = k.run * (1 - Math.exp(-.62 * age)) / .62
        out.set(x, z, spread, strength)
        const r = spread + 2
        bounds.x = Math.min(bounds.x, x - r)
        bounds.y = Math.min(bounds.y, z - r)
        bounds.z = Math.max(bounds.z, x + r)
        bounds.w = Math.max(bounds.w, z + r)
      }
    }
    if (!Number.isFinite(bounds.x)) bounds.set(1, 1, -1, -1)
  }
  return { uniforms, reset, update }
}

export type HullWake = ReturnType<typeof hullWake>

// Sample in the water fragment itself so the foam follows displaced waves,
// masks reflections, and stops at the waterline. xy = slope, z = aeration.
export const keelShader = /* glsl */ `
  uniform vec4 keelBounds, keelPath[${count * 2}];
  vec3 hullDisturbance(vec2 p, vec2 dx, vec2 dy) {
    if (any(lessThan(p,keelBounds.xy)) || any(greaterThan(p,keelBounds.zw))) return vec3(0.);
    vec2 breakup = textureGrad(field,p*.21,dx*.21,dy*.21).gb-.5;
    vec3 result = vec3(0.);
    for(int hull=0; hull<2; hull++){
      float nearest = 144.;
      vec2 normal = vec2(0.), wake = vec2(0.);
      float lateral = 0.;
      int base = hull*${count};
      vec4 a = keelPath[base];
      for(int j=1; j<${count}; j++){
        vec4 b = keelPath[base+j];
        if(a.w*b.w>0.){
          vec2 track = a.xy-b.xy;
          float len2 = dot(track,track);
          float along = clamp(dot(p-b.xy,track)/max(.00001,len2),0.,1.);
          vec2 gap = p-b.xy-along*track;
          float d2 = dot(gap,gap);
          if(len2>.00001 && d2<nearest){
            nearest = d2;
            normal = vec2(-track.y,track.x)*inversesqrt(len2)*(hull==0?-1.:1.);
            lateral = dot(gap,normal);
            wake = mix(b.zw,a.zw,along);
          }
        }
        a = b;
      }
      if(wake.y<=0.) continue;
      // Limit the far and near caps, including the gap left at liftoff.
      float cap = 1.-smoothstep(.01,.55,nearest-lateral*lateral);
      float width = .35+.095*wake.x;
      float edge = (lateral-wake.x-.39*breakup.x)/width;
      float arm = 1.-smoothstep(.12,1.45,abs(edge));
      float core = 1.-smoothstep(.08,width+.29,abs(lateral+.34*breakup.x));
      float wash = wake.y*cap;
      float inside = smoothstep(-.4,.25,lateral)*(1.-smoothstep(-.2,.45,edge));
      float waves = sin(6.*edge+2.6*breakup.x)*inside/(1.+abs(edge));
      result.xy += normal*wash*(.35*edge*arm+.19*waves+.46*breakup.y*core);
      result.z += wash*(.95*core+.62*arm+.12*inside);
    }
    return result;
  }
`
