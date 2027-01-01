import { clamp, smooth } from '../land'

// Recent wet intervals only. The track store owns lasting changes in the
// soil. This water closes over the tread in seconds, even on firm gravel.
export type Sweep = {
  wheel: number; x: number; z: number; dx: number; dz: number
  age: number; duration: number; width: number; strength: number
}
export const maxSweeps = 24
const lifetime = 1.8

export function settleWater(rows: Sweep[], dt: number) {
  for (let i = rows.length - 1; i >= 0; i--) {
    rows[i].age += dt
    if (rows[i].age >= lifetime - 1e-9) rows.splice(i, 1)
  }
}

// Join consecutive loaded steps into short straights. Split at a skip,
// a change in load or a turn before the chord cuts across the tyre path.
export function sweepWater(rows: Sweep[], wheel: number, patch: { x: number; z: number; vx: number; vz: number },
  load: number, width: number, dt: number) {
  const { x, z, vx, vz } = patch
  const speed = Math.hypot(vx, vz)
  const strength = .98 * smooth(.45, 5, speed) * Math.sqrt(clamp(load / (wheel === 2 ? 230 : 1400)))
  if (strength < .02) return
  const dx = vx * dt, dz = vz * dt
  let oldest = 0
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    if (r.age > rows[oldest].age) oldest = i
    if (r.wheel !== wheel || r.age !== dt || r.duration >= .24 || r.width !== width ||
        Math.abs(r.strength - strength) > .18) continue
    const ux = x - r.x, uz = z - r.z
    if (Math.hypot(ux - dx - r.dx, uz - dz - r.dz) > .025 || ux * vx + uz * vz <= 0 ||
        Math.abs(ux * vz - uz * vx) > .045 * speed) continue
    r.dx = ux
    r.dz = uz
    r.duration += dt
    r.age = 0
    return
  }
  if (rows.length === maxSweeps) rows.splice(oldest, 1)
  rows.push({ wheel, x: x - dx, z: z - dz, dx, dz, age: 0, duration: dt, width, strength })
}

// Estimate the return time from half the tread width and shallow-water
// wave speed. A low ridge travels out on either side. At crossings take
// the strongest disturbance once, including at a join between segments.
export function remainingWater(rows: readonly Sweep[], x: number, z: number, mm: number) {
  if (!rows.length || mm <= 0) return mm
  const speed = Math.sqrt(.00981 * mm)
  let change = 0
  for (const r of rows) {
    const u = x - r.x, v = z - r.z
    const t = (u * r.dx + v * r.dz) / (r.dx * r.dx + r.dz * r.dz)
    if (t < 0 || t > 1) continue
    const radius = .5 * r.width, age = r.age + (1 - t) * r.duration
    const close = Math.min(lifetime, .26 + radius / speed)
    if (age >= close) continue
    const d = Math.hypot(u - t * r.dx, v - t * r.dz)
    const band = .55 * radius + .025
    const q = (d - 1.19 * radius - speed * age) / band
    const crest = Math.max(0, 1 - q * q)
    const cut = 1 - smooth(.65, 1.1, d / radius)
    const delta = r.strength * (1 - smooth(0, close, age)) * (cut - .48 * crest * crest)
    if (Math.abs(delta) > Math.abs(change)) change = delta
  }
  return mm * (1 - change)
}

// x is the fraction swept clear, yz the tilt of the spreading ridge.
// Keep this function paired with remainingWater above.
export const sweepLib = /* glsl */ `
  vec3 sweepAt(vec2 p, float mm, vec4 line, vec4 state){
    vec2 local = p-line.xy;
    float t = dot(local,line.zw)/dot(line.zw,line.zw);
    if(t<0. || t>1.) return vec3(0.);
    float speed = sqrt(.00981*mm);
    float radius = .5*state.z, age = state.x+(1.-t)*state.y;
    float refill = min(${lifetime},.26+radius/speed);
    if(age>=refill) return vec3(0.);
    vec2 across = local-t*line.zw;
    float d = length(across), band = .55*radius+.025;
    float q = (d-1.19*radius-speed*age)/band;
    float crest = max(0.,1.-q*q);
    float cut = 1.-smoothstep(.65,1.1,d/radius);
    float force = state.w*(1.-smoothstep(0.,refill,age));
    float tilt = .00192*mm*q*crest/(band*max(.001,d));
    return force*vec3(cut-.48*crest*crest,across*tilt);
  }
`

export const tyreWakeLib = /* glsl */ `
  uniform int sweepCount;
  uniform vec4 sweepLine[${maxSweeps}], sweepState[${maxSweeps}];
  ${sweepLib}
  vec3 tyreWake(vec2 p, float mm){
    vec3 best = vec3(0.);
    for(int i=0;i<sweepCount;i++){
      vec3 hit = sweepAt(p,mm,sweepLine[i],sweepState[i]);
      if(abs(hit.x)>abs(best.x)) best = hit;
    }
    return best;
  }
`
