import { cloudRank, showerShare } from './cloudField'
import { windShear } from './ridge'

// Still-air terminal speeds of the two populations, m/s.
export const rainSpeed = 9, snowSpeed = 1.4

// Source in the moving cloud's coordinates. During the fall the cloud
// travels at the wind halfway up the deck. The drops move with the slower
// air below it, so they trail their parent cloud. Approximate that column
// by its open-air midpoint. Near the observer particles use local gusts.
type Column = { base: number; depth: number; wx: number; wz: number }
export function fallLag(c: Column, y: number) {
  const distance = Math.max(0, c.base - y)
  const aloft = windShear(c.base + c.depth * .5, Infinity)
  const below = windShear(c.base - distance * .5, Infinity)
  return distance * (aloft - below)
}

export function fallingShare(c: Column, u: number, v: number, lag: number, speed: number) {
  const t = lag / speed
  return showerShare(cloudRank(u + c.wx * t, v + c.wz * t))
}

export const fallField = /* glsl */ `
  uniform sampler2D wxFront;
  const float wxRainSpeed=${rainSpeed.toFixed(1)}, wxSnowSpeed=${snowSpeed.toFixed(1)};
  float wxLag(float base,float depth,float y){
    float distanceM=max(0.,base-y);
    float aloft=smoothstep(100.,1400.,base+.5*depth);
    float below=smoothstep(100.,1400.,base-.5*distanceM);
    return distanceM*.27*(aloft-below);
  }
  // A manual preset fixes the rain/snow mix. A regional front can be
  // snowing over a pass while rain reaches the river beneath it.
  float wxFrozenShare(float temp,float y){
    return clamp((2.-temp+.0065*y)/3.,0.,1.);
  }
  vec3 wxColumn(vec3 p){
    if(wxMapFrame.w<.5) return vec3(wxFall.xy,wxThick.z);
    vec4 cell=textureLod(wxFront,(p.xz-wxMapFrame.xy)*wxMapFrame.z+.5,0.);
    return vec3(cell.xy,wxFrozenShare(cell.z,p.y));
  }
  vec2 wxSource(vec3 p,vec2 wind,float lag,float speed){
    float t=lag/speed;
    return vec2(p.x-wxDrift.x+wind.x*t,p.z-wxDrift.y+wind.y*t);
  }
`
