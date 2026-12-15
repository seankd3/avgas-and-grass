import * as T from 'three'
import { cells, row } from '../patch'

// Cache the root lattice, including its shared border. The visible roots plus
// the longest light ray span less than one period, even across the origin.
const side = 256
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

// The coarse mip averages surrounding slopes for diffuse sky visibility.
// Compare the steepest intervening ridge to the current light elevation.
// Use the same world grid at every LOD, independent of camera and tile origin.
export const ridgeLighting = /* glsl */ `
  vec2 uvRidge = (position.xz / ${step}. + .5) / ${side}.;
  float heightScale = ${metres * 255}.;
  float basin = textureLod(ridges,uvRidge,3.).r*heightScale - position.y;
  lightResponse.x = 1.-.50*smoothstep(4.,310.,basin)-.24*clamp(grove.z,0.,1.);
  float azimuthLength = max(.001,length(sunDir.xz));
  vec2 march = sunDir.xz/(azimuthLength*${side * step}.);
  float lip = textureLod(ridges,uvRidge+march*240.,0.).r*heightScale;
  float nearHill = textureLod(ridges,uvRidge+march*512.,0.).r*heightScale;
  float ridge = textureLod(ridges,uvRidge+march*1280.,0.).r*heightScale;
  float summit = textureLod(ridges,uvRidge+march*3072.,1.).r*heightScale;
  float massif = textureLod(ridges,uvRidge+march*5800.,2.).r*heightScale;
  float rise = max((lip-position.y)/240.,
               max((nearHill-position.y)/512.,
               max((ridge-position.y)/1280.,
               max((summit-position.y)/3072.,(massif-position.y)/5800.))));
  species.w = smoothstep(-.038,.062,rise-sunDir.y/azimuthLength);
  // Keep the broad wet-stone lobe off the high-frequency normal map.
  float facing = dot(normal,sunDir);
  lightResponse.y = .75*pow(max(0.,dot(normal,normalize(sunDir-ray))),16.);
  // Snow scatters blue skylight through the terminator.
  lightResponse.z = smoothstep(-.45,.21,facing)*(1.-smoothstep(.02,.60,facing))*(1.-species.w);
`
