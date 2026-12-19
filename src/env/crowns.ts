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

// Four azimuths, one overhead view and one trunk-free foliage layer.
export const crownHeight = 4 * 256 + 2 * 128
export const sideUV = /* glsl */ `
  vec2 sideUV(float id, float face, vec2 uv) {
    vec2 p=vec2(128.*id+16.+96.*uv.x,256.*face+32.+192.*(1.-uv.y));
    return vec2(p.x/2048.,1.-p.y/${crownHeight}.);
  }
`

// Each atlas cell has a transparent eighth on every side. Stop before the
// coarser mip's bilinear footprint can cross that gutter. At this point the
// whole crown is only three texels wide. Fade coverage, never the RGB.
export const crownSampling = /* glsl */ `
  ${sideUV}
  vec4 crown(sampler2D atlas, vec2 uv) {
    // Measure each atlas axis in texels per screen pixel. The sum of
    // absolute derivatives blurred the foliage by another half mip when
    // the pilot banked 45 degrees, even with a fixed distance to the tree.
    vec2 scale = vec2(2048.,${crownHeight}.);
    vec2 dx = dFdx(uv) * scale, dy = dFdy(uv) * scale;
    vec2 span2 = dx * dx + dy * dy;
    float lod = min(5., .5 * log2(max(1., 1.12 * max(span2.x,span2.y))));
    return textureLod(atlas, uv, lod);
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
// Linear input and output, before lighting. Coverage is never touched.
export const foliageSnow = /* glsl */ `
  vec3 foliageSnow(vec3 color, float snow) {
    float value = dot(color, vec3(.25,.65,.1));
    float warm = (color.r - color.b) / max(value, 1e-4);
    float shelf = smoothstep(.045, .085, value) * (1. - smoothstep(.35, .8, warm));
    return mix(color * (1. - .22*snow), vec3(.8,.85,.9), snow * shelf);
  }
`
