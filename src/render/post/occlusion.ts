import type { Camera } from 'three'

// The weather pass meters visibility per view. Limit the screen-space
// contact pass to the visible foreground so it cannot darken the air.
export const visibility = new WeakMap<Camera, number>()

// Positive axial distance in metres. Use the current world projection, never
// the cabin's short frustum or the river's oblique reflection projection.
export const depth = /* glsl */ `
  uniform sampler2D sceneDepth;
  uniform vec2 clipPlanes;
  uniform float contactRange;
  float distanceAt(vec2 uv) {
    float d = texture2D(sceneDepth, uv).r;
    return clipPlanes.x / mix(1., clipPlanes.x / clipPlanes.y, d);
  }`

export const occlusion = depth + /* glsl */ `
  uniform vec2 texel;
  uniform vec4 frustum;
  varying vec2 vUv;

  float distanceAtPx(ivec2 coord, ivec2 maxC) {
    float d = texelFetch(sceneDepth, clamp(coord, ivec2(0), maxC), 0).r;
    return clipPlanes.x / mix(1., clipPlanes.x / clipPlanes.y, d);
  }

  // Choose the nearer slope on either side of a silhouette. Reconstruct
  // differences directly to avoid subtracting distant world positions.
  vec3 slope(ivec2 centerPx, ivec2 stepPx, vec2 stepUV, ivec2 maxC, vec3 ray, float z) {
    float a = distanceAtPx(centerPx + stepPx, maxC), b = distanceAtPx(centerPx - stepPx, maxC);
    bool forward = abs(a - z) <= abs(b - z);
    float s = forward ? a : b;
    return vec3(stepUV * frustum.xy * s, 0.) + ray * (forward ? s - z : z - s);
  }

  void main() {
    ivec2 depthSize = textureSize(sceneDepth, 0);
    ivec2 maxC = depthSize - 1;
    vec2 sizeF = vec2(depthSize);
    ivec2 centerPx = clamp(ivec2(floor(vUv * sizeF)), ivec2(0), maxC);
    vec2 center = (vec2(centerPx) + .5) * texel;
    float z = distanceAtPx(centerPx, maxC);
    gl_FragColor = vec4(0., z, 0., 1.);
    if (z >= contactRange || z <= clipPlanes.x * 1.001) return;
    vec3 ray = vec3(center * frustum.xy + frustum.zw, -1.);
    vec3 normal = normalize(cross(slope(centerPx, ivec2(1, 0), vec2(texel.x, 0.), maxC, ray, z),
                                  slope(centerPx, ivec2(0, 1), vec2(0., texel.y), maxC, ray, z)));
    // Fixed golden-angle spiral. No per-frame jitter or temporal history.
    // Cap the footprint near the eye so fine contacts still get samples.
    float radius = min(1.65, 64. * texel.y * frustum.y * z);
    float invR2 = 1. / (radius * radius);
    vec2 stepScale = (radius / z) / frustum.xy;
    vec2 axis = vec2(.8,.6);
    float sum = 0.;
    float validTaps = 0.;
    for (int i = 0; i < TAPS; ++i) {
      float t = (float(i) + .5) / float(TAPS);
      vec2 delta = axis * (t * stepScale);
      // Snap the reconstructed ray to the actual depth texel.
      ivec2 samplePx = clamp(centerPx + ivec2(floor(delta * sizeF + .5)), ivec2(0), maxC);
      vec2 uv = (vec2(samplePx) + .5) * texel;
      float sampleZ = distanceAtPx(samplePx, maxC);
      if (sampleZ <= clipPlanes.x * 1.001) {
        axis = mat2(-.737369,.675490,-.675490,-.737369) * axis;
        continue;
      }
      validTaps += 1.;
      vec3 v = (sampleZ - z) * ray + vec3((uv - center) * frustum.xy * sampleZ, 0.);
      float d2 = dot(v, v);
      float cosine = (dot(v, normal) - .002) * inversesqrt(d2 + .00001);
      sum += max(0., cosine - .09) * max(0., 1. - d2 * invR2);
      axis = mat2(-.737369,.675490,-.675490,-.737369) * axis;
    }
    gl_FragColor.r = min(.42, sum * (2.35 / max(1., validTaps))) * (1. - smoothstep(.5*contactRange,contactRange,z));
  }`

// Interpolate only across compatible surfaces. A narrow foreground feature
// with no matching half-resolution tap should receive no occlusion.
export const bilateral = /* glsl */ `
  uniform sampler2D contact;
  vec2 weightAO(ivec2 coord, float z, float w) {
    vec2 sampleAO = texelFetch(contact, coord, 0).rg;
    float dz = (sampleAO.g - z) / (.035 + .012 * z);
    return vec2(sampleAO.r, 1.) * w / (1. + dz * dz);
  }
  float obscurance(vec2 uv, float z) {
    if (z >= contactRange) return 0.;
    ivec2 sizeI = textureSize(contact, 0);
    ivec2 maxC = sizeI - 1;
    vec2 pixel = uv * vec2(sizeI) - .5, f = fract(pixel);
    ivec2 base = ivec2(floor(pixel));
    ivec2 c00 = clamp(base, ivec2(0), maxC);
    ivec2 c10 = clamp(base + ivec2(1, 0), ivec2(0), maxC);
    ivec2 c01 = clamp(base + ivec2(0, 1), ivec2(0), maxC);
    ivec2 c11 = clamp(base + ivec2(1, 1), ivec2(0), maxC);
    vec2 totals = weightAO(c00, z, (1.-f.x)*(1.-f.y))
                + weightAO(c10, z, f.x*(1.-f.y))
                + weightAO(c01, z, (1.-f.x)*f.y)
                + weightAO(c11, z, f.x*f.y);
    return totals.x / max(.08, totals.y);
  }`
