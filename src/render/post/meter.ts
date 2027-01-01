import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../upscale'
import { depth } from './occlusion'

// How bright the view is, as the log mean of a grid of points over it, in one texel. Land counts
// for most of it: a camera held on a white sky would leave everything under it black.
const columns = 24, rows = 14
const lowest = -12, highest = 4

const fragment = depth + /* glsl */ `
  uniform sampler2D frame, wxSceneCloud;
  uniform float wxHasSceneCloud;
  varying vec2 vUv;
  void main() {
    vec2 sum = vec2(0.);
    for (int j = 0; j < ${rows}; j++) for (int i = 0; i < ${columns}; i++) {
      // Every other row stands half a step aside, so a fence or a furrow cannot line up with the grid.
      vec2 uv = (vec2(float(i) + .25 + .5 * float(j & 1), float(j) + .5)) / vec2(${columns}., ${rows}.);
      vec3 c = textureLod(frame, uv, 0.).rgb;
      float sky = step(clipPlanes.y * .97, distanceAt(uv));
      if (wxHasSceneCloud > .5 && sky < .5) {
        vec4 cloud = textureLod(wxSceneCloud, uv, 0.);
        c = c * cloud.a + cloud.rgb;
      }
      vec2 off = uv - .5;
      float weight = mix(1., .25, sky) * (1. - 1.2 * dot(off, off));
      sum += vec2(log2(clamp(dot(c, vec3(.25,.625,.125)), .0003, 4.)), 1.) * weight;
    }
    float level = (sum.x / sum.y - ${lowest}.) / ${highest - lowest}. * 255.;
    gl_FragColor = vec4(floor(level) / 255., fract(level), 0., 1.);
  }`

// A view this bright, log mean, takes the plain exposure. The eye makes up half of any difference.
const key = 0.15, share = 0.5

/** How far the sun is up, for the eye. It opens less and less through the evening, so dusk is seen to fall. */
export const daytime = (solarElevation: number) => T.MathUtils.smoothstep(solarElevation, -.1, .35)

/** Exposure for a view of this mean level. By night the lamps and the panel hold the eye where it is. */
export function exposureFor(level: number, day: number) {
  const most = 1.12 + 0.88 * day
  return Math.min(most, Math.max(0.86, (key / Math.max(1e-5, level)) ** share))
}

/** Close quickly against glare, open slowly into the dark. */
export const adapted = (from: number, to: number, dt: number) =>
  from * (to / from) ** (1 - Math.exp(-dt / (to < from ? 0.45 : 1.4)))

// Preserve both bytes of the original RGBA8 meter. One occlusion query carries one bit.
const bits = 16
const ask = /* glsl */ `
  uniform sampler2D level;
  void main() {
    ivec2 at = ivec2(texelFetch(level, ivec2(0), 0).rg * 255. + .5);
    bool yes = (((at.r << 8 | at.g) >> gl_VertexID) & 1) == 1;
    gl_Position = yes ? vec4(0., 0., 0., 1.) : vec4(2., 2., 2., 1.);
    gl_PointSize = 1.;
  }`

/**
 * Reading back even a single pixel can stall the next frame in getBufferSubData.
 * Draw each bit of the metered brightness inside or outside a one-pixel target.
 * WebGL can return the visibility results without copying a buffer back to the CPU.
 */
export function eyes(renderer: T.WebGLRenderer, quad: FullScreenQuad, uniforms: Record<string, T.IUniform>) {
  const gl = renderer.getContext?.() as WebGL2RenderingContext
  // Without a way to hear from the card the eye stays where it is.
  if (!gl?.createQuery) return
  const answers: WebGLQuery[] = []
  for (let i = 0; i < bits; i++) {
    const query = gl.createQuery()
    if (!query) {
      for (const answer of answers) gl.deleteQuery(answer)
      return
    }
    answers.push(query)
  }
  const spot = () => new T.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter })
  const target = spot(), slate = spot()
  const material = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: fragment, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
  })
  const points = new T.Points(new T.BufferGeometry(), new T.ShaderMaterial({
    vertexShader: ask, fragmentShader: 'void main() { gl_FragColor = vec4(1.); }',
    uniforms: { level: { value: target.texture } }, depthTest: false, depthWrite: false, toneMapped: false,
  }))
  points.geometry.setAttribute('position', new T.BufferAttribute(new Float32Array(3 * bits), 3))
  points.frustumCulled = false
  // Three sets everything up and draws none of them. Each is then drawn and counted alone.
  points.geometry.setDrawRange(0, 0)
  points.onAfterRender = () => answers.forEach((answer, bit) => {
    gl.beginQuery(gl.ANY_SAMPLES_PASSED, answer)
    gl.drawArrays(gl.POINTS, bit, 1)
    gl.endQuery(gl.ANY_SAMPLES_PASSED)
  })
  const from = new T.Vector3(Infinity, 0, 0), camera = new T.Camera()
  // The scale now on the renderer's exposure, so whoever sets that still sets it.
  let scale = 1, set = NaN, level = NaN, asked = -Infinity, last = -Infinity
  let waiting = false, jumped = false, cut = true
  function hear() {
    if (!waiting) return
    for (let i = bits - 1; i >= 0; i--)
      if (!gl.getQueryParameter(answers[i], gl.QUERY_RESULT_AVAILABLE)) return
    const n = answers.reduce<number>((sum, answer, bit) => sum + (gl.getQueryParameter(answer, gl.QUERY_RESULT) ? 1 << bit : 0), 0)
    level = 2 ** (lowest + (highest - lowest) * ((n >> 8) + (n & 255) / 255) / 255)
    cut ||= jumped
    waiting = false
  }
  function update(eye: T.Camera, day: number) {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - last)
    last = now
    hear()
    if (Number.isFinite(level)) {
      const to = exposureFor(level, day)
      const next = cut ? to : adapted(scale, to, dt)
      cut = false
      const base = renderer.toneMappingExposure === set ? set / scale : renderer.toneMappingExposure
      renderer.toneMappingExposure = set = base * next
      scale = next
    }
    if (waiting || now - asked < 0.08) return
    asked = now
    jumped = from.distanceToSquared(eye.position) > 40000
    from.copy(eye.position)
    quad.material = material
    renderer.setRenderTarget(target)
    quad.render(renderer)
    renderer.setRenderTarget(slate)
    renderer.render(points, camera)
    waiting = true
  }
  function dispose() {
    if (renderer.toneMappingExposure === set) renderer.toneMappingExposure = set / scale
    for (const answer of answers) gl.deleteQuery(answer)
    for (const resource of [target, slate, material, points.geometry, points.material]) resource.dispose()
  }
  return { material, target, points, update, dispose }
}
