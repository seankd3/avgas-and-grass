import * as T from 'three'
import { cells, row } from '../patch'

// Cache the root lattice, including its shared border. The visible roots plus
// the longest light ray span less than one period, even across the origin.
const side = 512
export const rootSize = 4096
const step = rootSize / cells
const metres = 16
export function ridgeMap() {
  const bytes = new Uint8Array(side * side)
  const map = new T.DataTexture(bytes, side, side, T.RedFormat)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  function record(geometry: T.BufferGeometry) {
    const p = geometry.getAttribute('position')
    let dirty = false
    for (let k = 0; k < row * row; ++k) {
      const x = (p.getX(k) / step) & (side - 1)
      const z = (p.getZ(k) / step) & (side - 1)
      const height = Math.min(255, Math.max(0, Math.round(p.getY(k) / metres)))
      const i = z * side + x
      if (bytes[i] === height) continue
      bytes[i] = height
      dirty = true
    }
    if (dirty) map.needsUpdate = true
  }
  return { map, record }
}

// Steepest rise along a horizontal bearing. The sun and reflected
// view reuse the same survey and its filtered distant peaks.
export const ridgeProfile = /* glsl */ `
  float ridgeRise(vec2 uvRidge,vec2 bearing,float level){
    float heightScale = ${metres * 255}.;
    vec2 march = bearing/${side * step}.;
    float lip = textureLod(ridges,uvRidge+march*240.,0.).r*heightScale;
    float nearHill = textureLod(ridges,uvRidge+march*512.,0.).r*heightScale;
    float ridge = textureLod(ridges,uvRidge+march*1280.,0.).r*heightScale;
    float summit = textureLod(ridges,uvRidge+march*3072.,1.).r*heightScale;
    float massif = textureLod(ridges,uvRidge+march*5800.,2.).r*heightScale;
    return max((lip-level)/240.,
                 max((nearHill-level)/512.,
                 max((ridge-level)/1280.,
                 max((summit-level)/3072.,(massif-level)/5800.))));
  }
`

// The coarse mip averages surrounding slopes for diffuse sky visibility.
// Compare the steepest intervening ridge to the current light elevation.
// Use the same world grid at every LOD, independent of camera and tile origin.
export const ridgeLighting = /* glsl */ `
  vec2 uvRidge = (position.xz / ${step}. + .5) / ${side}.;
  float heightScale = ${metres * 255}.;
  float basin = textureLod(ridges,uvRidge,3.).r*heightScale - position.y;
  lightResponse.x = 1.-.50*smoothstep(4.,310.,basin)-.24*clamp(grove.z,0.,1.);
  float azimuthLength = max(.001,length(sunDir.xz));
  float rise = ridgeRise(uvRidge,sunDir.xz/azimuthLength,position.y);
  species.w = smoothstep(-.038,.062,rise-sunDir.y/azimuthLength);
  // At a shallow angle the reflection in level water looks on past
  // the pool. Estimate that skyline per vertex, leaving fragment
  // texture units free for the terrain and weather.
  mirrorRise = 0.;
  if(range<1500. && abs(toEye.y)<.65*range){
    vec2 away = -toEye.xz/max(.001,length(toEye.xz));
    float horizon = ridgeRise(uvRidge,away,position.y);
    float farPeak = textureLod(ridges,uvRidge+away*(10240./${side * step}.),2.).r*heightScale;
    mirrorRise = clamp(max(horizon,(farPeak-position.y)/10240.),0.,.55)*(1.-smoothstep(800.,1500.,range));
  }
  float facing = dot(normal,sunDir);
  // Snow scatters blue skylight through the terminator.
  lightResponse.y = smoothstep(-.45,.21,facing)*(1.-smoothstep(.02,.60,facing))*(1.-species.w);
`
