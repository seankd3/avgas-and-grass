import * as T from 'three'
import type { Stem } from './plant'

// Pack yaw into the unused fractional part of the species index. Eight
// exceeds a full turn, so rounding to Float32 cannot change the species.
export function crownColor(color: T.Color, { id, angle, tint }: Stem) {
  return color.setRGB(id + angle / 8, tint.r, tint.g)
}

// A central impostor and three branch projections in one instance. The
// normal stores the local bearing of each spray. Keep the unit plane bounds
// so changing the crown never changes the stand's culling or draw budget.
export function crownGeometry() {
  const geometry = new T.BufferGeometry()
  const positions: number[] = [],
    bearings: number[] = [],
    uvs: number[] = [],
    indices: number[] = []
  for (let i = 0; i < 4; i++) {
    const angle = i * (2 * Math.PI / 3)
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      positions.push(u - 0.5, v - 0.5, 0)
      if (i === 0) bearings.push(0, 1, 0)
      else bearings.push(Math.sin(angle), 0, Math.cos(angle))
      uvs.push(u, v)
    }
    const j = i * 4
    indices.push(j, j + 1, j + 2, j, j + 2, j + 3)
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(bearings, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2))
  return geometry.setIndex(indices)
}

/** The impostor alone, for stands too far away to show their sprays. */
export function plainCrown(crown: T.BufferGeometry) {
  const plain = new T.BufferGeometry()
  for (const name of ['position', 'normal', 'uv']) {
    const { array, itemSize } = crown.getAttribute(name) as T.BufferAttribute
    plain.setAttribute(name, new T.BufferAttribute(array.slice(0, 4 * itemSize), itemSize))
  }
  return plain.setIndex([0, 1, 2, 0, 2, 3])
}

// Four side views and a trunk-free branch layer. Both
// budgets share normalized UVs. Each cell starts on a block boundary at
// the coarsest allowed mip and keeps half a texel clear on all sides.
export const crownWidth = 96, crownHeight = 192, gutter = 8
export const stride = crownWidth + 2 * gutter, row = crownHeight + 2 * gutter
export const sprayRow = 4 * row
export const atlasWidth = 16 * stride, atlasHeight = sprayRow + row
export const crownUV = /* glsl */ `
  vec2 crownUV(float id, float y, vec2 uv, float height) {
    vec2 p=vec2(${stride}.*id,y)+${gutter}.+vec2(${crownWidth}.*uv.x,height*(1.-uv.y));
    return vec2(p.x/${atlasWidth}.,1.-p.y/${atlasHeight}.);
  }
`

export const crownSampling = /* glsl */ `
  vec4 crownLevel(sampler2D atlas, vec2 uv, float maxMip) {
    vec2 scale=vec2(textureSize(atlas,0));
    vec2 dx=dFdx(uv)*scale, dy=dFdy(uv)*scale;
    vec2 span2=dx*dx+dy*dy;
    float lod=clamp(.5*log2(max(1.,max(span2.x,span2.y))),0.,maxMip);
    return textureLod(atlas,uv,lod);
  }
  vec4 crown(sampler2D atlas, vec2 uv) {
    // The atlas doubles in each dimension on high quality. Measure the
    // uploaded image, including any hardware-imposed rescaling.
    float width=float(textureSize(atlas,0).x);
    return crownLevel(atlas,uv,width==${2 * atlasWidth}. ? 5. : width==${atlasWidth}. ? 4. : 3.);
  }
  vec4 foliage(vec4 texel, float visibility) {
    // Mips contain area averages. Preserve thin branches instead of
    // steepening them into a threshold as the sample footprint moves.
    float coverage = min(1.,texel.a * (1.35 - .35*texel.a)) * visibility;
    if (coverage < .03) discard;
    return vec4(texel.rgb / max(.23,texel.a), coverage);
  }
`

// Fresh wet snow on vegetation, staged for the weather pass to use in place
// of its luminance frost. Snow settles on the pale grey-green upper faces
// of conifer fans, which both crown atlases and the near boughs encode as
// value. Darker inner needles and drooping tips stay dark. Warm bark, autumn
// leaves and seed heads shed it, so trunks and birch crowns barely change.
// Linear input and output, before lighting. Coverage is never touched. A
// material that knows how its boughs lie says so in `snowSeat`.
export const foliageSnow = /* glsl */ `
  float snowSeat = -1.;
  vec3 foliageSnow(vec3 color, float snow) {
    if(snowSeat>=0.) return mix(color*(1.-.12*snow),vec3(.9,.92,.95),min(1.,snowSeat));
    float value = dot(color, vec3(.25,.65,.1));
    float warm = (color.r - color.b) / max(value, 1e-4);
    float shelf = smoothstep(.045, .085, value) * (1. - smoothstep(.35, .8, warm));
    return mix(color * (1. - .22*snow), vec3(.8,.85,.9), snow * shelf);
  }
`
