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

export const contactRadius = 64
export const occlusion = depth + /* glsl */ `
  uniform vec2 texel;
  uniform vec4 frustum;
  varying vec2 vUv;

  float linearAt(ivec2 tc, float zScale) {
    float d = texelFetch(sceneDepth, tc, 0).r;
    return clipPlanes.x / (1. + d * zScale);
  }

  // Choose the nearer slope on either side of a silhouette. Reconstruct
  // differences directly to avoid subtracting distant world positions.
  vec3 slope(ivec2 c, ivec2 stepPx, ivec2 maxCoord, vec2 stepUV, vec3 ray, float z, float zScale) {
    float a = linearAt(clamp(c + stepPx, ivec2(0), maxCoord), zScale);
    float b = linearAt(clamp(c - stepPx, ivec2(0), maxCoord), zScale);
    bool forward = abs(a - z) <= abs(b - z);
    float s = forward ? a : b;
    return vec3(stepUV * frustum.xy * s, 0.) + ray * (forward ? s - z : z - s);
  }

  void main() {
    ivec2 depthSize = textureSize(sceneDepth, 0);
    ivec2 maxCoord = depthSize - 1;
    ivec2 c = clamp(ivec2(floor(vUv / texel)), ivec2(0), maxCoord);
    float rawD = texelFetch(sceneDepth, c, 0).r;
    // Pixels pre-masked at depth 0 sit deep inside the opaque cockpit (>80 px
    // from any silhouette edge) and are never read by unmasked neighbours.
    if (rawD <= 0.) {
      gl_FragColor = vec4(0., 0., 0., 1.);
      return;
    }
    float zScale = clipPlanes.x / clipPlanes.y - 1.;
    float z = clipPlanes.x / (1. + rawD * zScale);
    gl_FragColor = vec4(0., z, 0., 1.);
    if (z >= contactRange) return;
    vec2 center = (vec2(c) + .5) * texel;
    vec3 ray = vec3(center * frustum.xy + frustum.zw, -1.);
    vec3 normal = normalize(cross(slope(c, ivec2(1, 0), maxCoord, vec2(texel.x, 0.), ray, z, zScale),
                                  slope(c, ivec2(0, 1), maxCoord, vec2(0., texel.y), ray, z, zScale)));
    // Fixed golden-angle spiral. No per-frame jitter or temporal history.
    // Cap the footprint near the eye so fine contacts still get samples.
    float radius = min(1.65, ${contactRadius}. * texel.y * frustum.y * z);
    float invR2 = 1. / (radius * radius);
    vec2 pixScale = ((radius / z) / frustum.xy) / texel;
    vec2 uvStep = texel * frustum.xy;
    vec2 axis = vec2(.8,.6);
    float sum = 0.;
    for (int i = 0; i < TAPS; ++i) {
      float t = (float(i) + .5) / float(TAPS);
      ivec2 off = ivec2(floor(axis * (t * pixScale) + .5));
      ivec2 tc = clamp(c + off, ivec2(0), maxCoord);
      float sampleZ = linearAt(tc, zScale);
      vec3 v = (sampleZ - z) * ray + vec3(vec2(tc - c) * uvStep * sampleZ, 0.);
      float d2 = dot(v, v);
      float cosine = (dot(v, normal) - .002) * inversesqrt(d2 + .00001);
      sum += max(0., cosine - .09) * max(0., 1. - d2 * invR2);
      axis = mat2(-.737369,.675490,-.675490,-.737369) * axis;
    }
    gl_FragColor.r = min(.42, sum * (2.35 / float(TAPS))) * (1. - smoothstep(.5*contactRange,contactRange,z));
  }`

// Interpolate only across compatible surfaces. A narrow foreground feature
// with no matching half-resolution tap should receive no occlusion.
export const bilateral = /* glsl */ `
  uniform sampler2D contact;
  vec2 weightAO(vec2 uv, float z, float w) {
    vec2 sampleAO = textureLod(contact, uv, 0.).rg;
    float dz = (sampleAO.g - z) / (.035 + .012 * z);
    return vec2(sampleAO.r, 1.) * w / (1. + dz * dz);
  }
  float obscurance(vec2 uv, float z) {
    if (z >= contactRange) return 0.;
    vec2 size = vec2(textureSize(contact, 0));
    vec2 pixel = uv * size - .5, f = fract(pixel);
    vec2 base = (floor(pixel) + .5) / size;
    vec2 totals = weightAO(base, z, (1.-f.x)*(1.-f.y))
                + weightAO(base + vec2(1.,0.)/size, z, f.x*(1.-f.y))
                + weightAO(base + vec2(0.,1.)/size, z, (1.-f.x)*f.y)
                + weightAO(base + 1./size, z, f.x*f.y);
    return totals.x / max(.08, totals.y);
  }`
