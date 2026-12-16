import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

export const fullscreen = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`

// Smooth along the edge tangent, then restore mid-frequency contrast without
// overshoot. The HDR path works in relative contrast so a specular highlight
// doesn't make every nearby pixel a strong edge.
export const reconstruct = /* glsl */ `
  uniform sampler2D frame;
  uniform vec2 texel;
  varying vec2 vUv;
  float luma(vec3 c) { return dot(c, vec3(.25,.625,.125)); }
  vec3 tap(vec2 offset) { return textureLod(frame, vUv + offset * texel, 0.).rgb; }
  vec3 resolveImage(float sharpness) {
    vec3 c = tap(vec2(0.));
    vec3 n = tap(vec2(0.,1.)), s = tap(vec2(0.,-1.));
    vec3 e = tap(vec2(1.,0.)), w = tap(vec2(-1.,0.));
    vec3 lo = min(min(n,s),min(e,w)), hi = max(max(n,s),max(e,w));
    vec2 edge = vec2(luma(n-s), luma(w-e));
    #ifdef CAMERA_HDR
      edge /= .15 + luma(hi);
    #endif
    float power = dot(edge,edge);
    vec3 detail = c - .25 * (n+s+e+w);
    vec3 result;
    if (power > .0025) {
      vec2 along = edge * (.64 * inversesqrt(power + .0004));
      vec3 line = .5 * (tap(along) + tap(-along));
      float strong = smoothstep(.0025,.045,power);
      result = mix(c,line,.55*strong) + detail * (sharpness-.30*strong);
    } else {
      result = c + detail * sharpness;
    }
    #ifdef CAMERA_HDR
      // Fractional radial red/blue displacement from the same four taps.
      vec2 p = vUv * 2. - 1.;
      float r2 = dot(p,p);
      if (r2 > .45) {
        vec3 gradient = (e-w)*p.x + (n-s)*p.y;
        result += gradient * vec3(.055,0.,-.055) * smoothstep(.45,1.8,r2);
      }
    #endif
    return clamp(result,min(c,lo),max(c,hi));
  }`

// Display-space fallback for low quality and devices without HDR targets.
export function reconstruction() {
  const texel = new T.Vector2()
  const material = new T.ShaderMaterial({
    uniforms: { frame: { value: null }, texel: { value: texel } },
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: fullscreen,
    fragmentShader: reconstruct + `
      void main() { gl_FragColor = vec4(resolveImage(.43),1.); }`,
  })
  const output = new FullScreenQuad(material)
  return {
    set(frame?: T.FramebufferTexture) {
      material.uniforms.frame.value = frame ?? null
      if (frame) texel.set(1 / frame.image.width, 1 / frame.image.height)
    },
    render(renderer: T.WebGLRenderer) { output.render(renderer) },
    dispose() { material.dispose(); output.dispose() },
  }
}
