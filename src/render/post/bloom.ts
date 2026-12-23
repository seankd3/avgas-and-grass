// Each bilinear read averages a 2x2 footprint. A soft knee on scene-linear
// luminance keeps the cloud deck quiet while retaining brief specular glints.
export const bloom = /* glsl */ `
  uniform sampler2D source;
  varying vec2 vUv;
  vec3 light(vec2 uv) {
    vec3 c = texture2D(source, uv).rgb;
    #ifdef PREFILTER
      // One invalid sample survives min() below as full white and blooms into a
      // floating glow. Drop it here, whichever material produced it.
      if (any(isnan(c)) || any(isinf(c))) return vec3(0.);
      float y = dot(c, vec3(.2126,.7152,.0722));
      float soft = clamp(y - .65, 0., .7);
      c *= max(y - 1., soft * soft / 1.4) / max(.001, y);
      c = min(c, vec3(12.));
    #endif
    return c;
  }
  void main() {
    vec2 d = 1. / vec2(textureSize(source, 0));
    vec3 sum = light(vUv-d) + light(vUv+d)
             + light(vUv+vec2(-d.x,d.y)) + light(vUv+vec2(d.x,-d.y));
    #ifndef PREFILTER
      sum += 4. * light(vUv);
      sum *= .5;
    #endif
    gl_FragColor = vec4(.25 * sum, 1.);
  }`
