import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Reconstruct from the resolved MSAA image, in display space. Four bilinear
// reads along the local gradient estimate the edge normal. Smooth along the
// tangent, then restore mid-frequency contrast without light/dark overshoot.
// No history buffer to drag across the windscreen on a fast head turn.
export function reconstruction() {
  const texel = new T.Vector2()
  const material = new T.ShaderMaterial({
    uniforms: { frame: { value: null }, texel: { value: texel } },
    depthTest: false, depthWrite: false, toneMapped: false,
    vertexShader: `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `
      uniform sampler2D frame;
      uniform vec2 texel;
      varying vec2 vUv;
      float luma(vec3 c) { return dot(c, vec3(.25,.625,.125)); }
      vec3 tap(vec2 offset) { return texture2D(frame, vUv + offset * texel).rgb; }
      void main() {
        vec3 c = tap(vec2(0.));
        vec3 n = tap(vec2(0.,1.)), s = tap(vec2(0.,-1.));
        vec3 e = tap(vec2(1.,0.)), w = tap(vec2(-1.,0.));
        vec3 lo = min(min(n,s),min(e,w)), hi = max(max(n,s),max(e,w));
        vec2 edge = vec2(luma(n-s), luma(w-e));
        float power = dot(edge,edge);
        vec2 along = edge * (.64 * inversesqrt(power + .0004));
        vec3 line = .5 * (tap(along) + tap(-along));
        float strong = smoothstep(.0025,.045,power);
        vec3 detail = c - .25 * (n+s+e+w);
        vec3 result = mix(c,line,.55*strong) + detail * (.43-.30*strong);
        gl_FragColor = vec4(clamp(result,min(c,lo),max(c,hi)),1.);
      }`,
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
