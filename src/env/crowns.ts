// Each atlas cell has a transparent eighth on every side. Stop before the
// coarser mip's bilinear footprint can cross that gutter. At this point the
// whole crown is only three texels wide. Fade coverage, never the RGB.
export const crownSampling = /* glsl */ `
  vec4 crown(sampler2D atlas, vec2 uv, float lastLevel) {
    vec2 footprint = fwidth(uv) * vec2(2048.,1152.);
    float lod = min(lastLevel, log2(max(1., max(footprint.x,footprint.y))));
    return textureLod(atlas, uv, lod);
  }
  vec4 foliage(vec4 texel, float visibility) {
    float coverage = smoothstep(.055,.82,texel.a) * visibility;
    if (coverage < .06) discard;
    return vec4(texel.rgb / max(.39,texel.a), coverage);
  }
`
