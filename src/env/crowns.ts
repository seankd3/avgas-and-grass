// Each atlas cell has a transparent eighth on every side. Stop before the
// coarser mip's bilinear footprint can cross that gutter. At this point the
// whole crown is only three texels wide. Fade coverage, never the RGB.
export const crownSampling = /* glsl */ `
  vec4 crown(sampler2D atlas, vec2 uv, float lastLevel) {
    vec2 footprint = fwidth(uv) * vec2(2048.,1152.);
    float lod = min(lastLevel, log2(max(1., 1.34 * max(footprint.x,footprint.y))));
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
