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

/** Eyes that settle to what they look at. The cabin is drawn over the view later and never read. */
export function eyes(renderer: T.WebGLRenderer, quad: FullScreenQuad, uniforms: Record<string, T.IUniform>) {
  // Without a way to read the card's answer the eye stays where it is.
  if (typeof renderer.readRenderTargetPixelsAsync !== 'function') return
  const target = new T.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: T.NearestFilter, magFilter: T.NearestFilter })
  const material = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: fragment, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
  })
  const bytes = new Uint8Array(4), from = new T.Vector3(Infinity, 0, 0)
  // The scale now on the renderer's exposure, so whoever sets that still sets it.
  let scale = 1, set = NaN, level = NaN, reading = false, cut = true, last = -Infinity, asked = -Infinity, gone = false
  async function read(jumped: boolean) {
    reading = true
    try {
      await renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1, bytes)
      level = 2 ** (lowest + (highest - lowest) * (bytes[0] + bytes[1] / 255) / 255)
      cut ||= jumped
    } catch {
      gone = true
    } finally {
      reading = false
    }
  }
  function update(camera: T.Camera, day: number) {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - last)
    last = now
    if (Number.isFinite(level)) {
      const to = exposureFor(level, day)
      const next = cut ? to : adapted(scale, to, dt)
      cut = false
      const base = renderer.toneMappingExposure === set ? set / scale : renderer.toneMappingExposure
      renderer.toneMappingExposure = set = base * next
      scale = next
    }
    if (gone || reading || now - asked < 0.08) return
    asked = now
    const jumped = from.distanceToSquared(camera.position) > 40000
    from.copy(camera.position)
    quad.material = material
    renderer.setRenderTarget(target)
    quad.render(renderer)
    void read(jumped)
  }
  function dispose() {
    gone = true
    if (renderer.toneMappingExposure === set) renderer.toneMappingExposure = set / scale
    target.dispose()
    material.dispose()
  }
  return { material, target, update, dispose }
}
