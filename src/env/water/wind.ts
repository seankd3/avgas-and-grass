import * as T from 'three'
import type { Atmosphere } from '../../weather/atmosphere'

// Standard ten-metre wind, independent of the aircraft's height and airspeed.
// Interpolate a small neighbourhood in the vertex stage. Shorter gusts use
// the same advecting field as the cat's-paws on the surface.
export function waterWind() {
  const wind = Array.from({ length: 9 }, () => new T.Vector2())
  const sample = new T.Vector3(), offset = new T.Vector2()
  const axes = new T.Vector4(1, 0, 0, 1)
  const blend = { value: 0 }
  let last = 0
  function update(time: number, eye: T.Vector3, weather: Atmosphere, scale = 1, surface?: (x: number, z: number) => number) {
    const dt = Math.min(.25, Math.max(0, time - last))
    last = time
    for (let i = 0; i < 9; i++) {
      const x = eye.x + (i % 3 - 1) * 220
      const z = eye.z + (Math.floor(i / 3) - 1) * 220
      const y = (surface ? Math.max(0, surface(x, z)) : 0) + 10
      weather.windAt(x, y, z, weather.time, sample)
      wind[i].set(sample.x * scale, sample.z * scale)
    }
    offset.addScaledVector(wind[4], dt)
    // Crossfade two fixed wave trains instead of rotating kilometres of
    // texture around a pivot each time the wind veers.
    const { wx, wz } = weather.conditions
    const sector = Math.PI / 8
    const heading = Math.atan2(wz, wx) / sector
    const angle = Math.floor(heading) * sector
    axes.set(Math.cos(angle), Math.sin(angle), Math.cos(angle + sector), Math.sin(angle + sector))
    blend.value = heading - Math.floor(heading)
  }
  return {
    update, wind,
    uniforms: { winds: { value: wind }, windDrift: { value: offset }, axes: { value: axes }, sector: blend },
  }
}

export const localWind = /* glsl */ `
  uniform vec2 winds[9];
  vec2 windAt(vec2 p){
    vec2 uv = clamp((p-cameraPosition.xz)/220.+1.,0.,2.);
    ivec2 cell = ivec2(min(uv,1.));
    uv -= vec2(cell);
    int i = cell.x+3*cell.y;
    return mix(mix(winds[i],winds[i+1],uv.x),mix(winds[i+3],winds[i+4],uv.x),uv.y);
  }
`

export const windSea = /* glsl */ `
  uniform vec2 windDrift;
  uniform vec4 axes;
  uniform float sector;
  vec2 along(vec2 p,vec2 dir){
    return vec2(dot(p,vec2(dir.y,-dir.x)),dot(p,dir));
  }
  vec4 swellTrain(vec2 p, vec2 dir){
    vec4 h = textureLod(waves,along(p,dir)*vec2(.0047,.018),0.)-.5;
    h.rg = h.r*vec2(dir.y,-dir.x)*.54 + h.g*dir;
    return h;
  }
  vec4 breakers(vec2 p){
    vec2 q = p-windDrift*.24;
    // Refract the two periodic trains around longer, irregular swells.
    q += (textureLod(field,(p-windDrift*.08)*.0028,0.).gb-.5)*6.;
    if(sector<.01) return swellTrain(q,axes.xy);
    if(sector>.99) return swellTrain(q,axes.zw);
    return mix(swellTrain(q,axes.xy),swellTrain(q,axes.zw),sector);
  }
  float waterLod(vec2 dx, vec2 dy){
    return .5 * log2(max(1e-12, max(dot(dx, dx), dot(dy, dy)))) + 9.;
  }
  vec4 swellTrainGrad(vec2 p, vec2 dx, vec2 dy, vec2 dir){
    vec2 sc = vec2(.0047,.018);
    vec4 h = textureLod(waves,along(p,dir)*sc,waterLod(along(dx,dir)*sc,along(dy,dir)*sc))-.5;
    h.rg = h.r*vec2(dir.y,-dir.x)*.54 + h.g*dir;
    return h;
  }
  vec4 breakersGrad(vec2 p, vec2 dx, vec2 dy){
    vec2 q = p-windDrift*.24;
    // Refract the two periodic trains around longer, irregular swells.
    q += (textureLod(field,(p-windDrift*.08)*.0028,waterLod(dx*.0028,dy*.0028)).gb-.5)*6.;
    if(sector<.01) return swellTrainGrad(q,dx,dy,axes.xy);
    if(sector>.99) return swellTrainGrad(q,dx,dy,axes.zw);
    return mix(swellTrainGrad(q,dx,dy,axes.xy),swellTrainGrad(q,dx,dy,axes.zw),sector);
  }
`
