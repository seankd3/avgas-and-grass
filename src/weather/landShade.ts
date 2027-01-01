import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import type { Painted } from '../env/fields.worker'
import { pourer } from '../render/pour'
import { landPainted } from '../roam'
import { coverWidth as size, heldSize, region } from '../worldsim'
import { landShadeHeights } from './landHeights'

// The shadow of the land on itself, one texel per 20 m.
//   R  height in metres below which the land blocks the sun or moon
//   G  light reaching the ground itself, with a soft edge
// Ground meshes drift from the survey with distance, so they read G. Trees,
// buildings and aircraft compare their own height with R.
// Redraw once the light has moved by a third of a degree.
const settled = Math.cos((0.33 * Math.PI) / 180), jumped = Math.cos((3 * Math.PI) / 180)
const cell = 20, span = size * cell
// No light is followed below this climb, and nothing stands higher than this above what it shades.
const lowest = 0.012, tallest = 6000

/** Passes that carry a crest's shadow as far as it can fall: each one doubles the reach of the last. */
export const sweeps = (climb: number) => Math.ceil(Math.log2(Math.min(span, tallest / climb) / cell)) + 1

// Every texel first asks its neighbour towards the light how high that stands above the beam. Each
// later pass asks a texel twice as far off for all that it has found, so after a dozen passes every
// texel knows the highest of all the ground between it and the light, with none stepped over.
//   R  height of the beam that clears all of it, here   G  how far off the highest of it stands
const beam = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D land, crests;
  uniform vec3 source;
  uniform float reach;
  uniform bool first;
  void main(){
    float across=max(1e-3,length(source.xz)), climb=max(${lowest},source.y/across);
    vec2 uv=vUv+source.xz/across*reach/${span}.;
    bool held=all(greaterThan(uv,vec2(0.)))&&all(lessThan(uv,vec2(1.)));
`
const sweepFragment = beam + /* glsl */ `
    if(first){
      gl_FragColor=vec4(held?textureLod(land,uv,0.).r-reach*climb:-4000.,reach,0.,1.);
      return;
    }
    vec2 near=textureLod(crests,vUv,0.).rg;
    vec2 far=held?textureLod(crests,uv,0.).rg+vec2(-reach*climb,reach):vec2(-4000.,0.);
    gl_FragColor=vec4(far.r>near.r?far:near,0.,1.);
  }
`
// The sun is half a degree across, so a crest's shadow has a softer edge the farther it falls.
const settleFragment = beam + /* glsl */ `
    vec2 crest=textureLod(crests,vUv,0.).rg;
    float clear=textureLod(land,vUv,0.).r-crest.r;
    gl_FragColor=vec4(crest.r,smoothstep(-3.-.012*crest.g,0.,clear),0.,1.);
  }
`

export const landShadeLib = /* glsl */ `
  uniform sampler2D wxLandShade;
  uniform vec2 wxLandMiddle;
  float wxLand(vec3 world){
    vec2 uv=(world.xz-wxLandMiddle+${size * 10}.)/${size * 20}.;
    vec2 edge=abs(uv-.5);
    float inside=1.-smoothstep(.488,.497,max(edge.x,edge.y));
    #ifdef WX_TERRAIN
      return mix(1.,textureGrad(wxLandShade,uv,dFdx(uv),dFdy(uv)).g,inside);
    #else
      float ceiling=textureLod(wxLandShade,uv,0.).r;
      return mix(1.,smoothstep(-7.,9.,world.y-ceiling),inside);
    #endif
  }
`

function openSky() {
  const map = new T.DataTexture(new Float32Array([-4000, 1, 0, 1]), 1, 1, T.RGBAFormat, T.FloatType)
  map.needsUpdate = true
  return map
}

export function landShade(uniforms: Record<string, T.IUniform>, quad: FullScreenQuad, direction: () => T.Vector3) {
  const blank = openSky()
  uniforms.wxLandShade.value = blank
  if (!region) return { render() {}, dispose: () => blank.dispose() }
  const { left, top } = region
  const landMap = (heights: Uint16Array | null) => {
    const land = new T.DataTexture(heights as Uint16Array<ArrayBuffer>, size, size, T.RedFormat, T.HalfFloatType)
    land.minFilter = land.magFilter = T.LinearFilter
    land.needsUpdate = true
    return land
  }
  const shadeMap = () => {
    const target = new T.WebGLRenderTarget(size, size, {
      format: T.RGFormat, type: T.HalfFloatType, depthBuffer: false, generateMipmaps: true,
      minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter,
    })
    return target
  }
  const sweepMap = () => new T.WebGLRenderTarget(size, size, {
    format: T.RGFormat, type: T.HalfFloatType, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter,
  })
  let land = landMap(landShadeHeights(region)), target = shadeMap()
  let from = sweepMap(), to = sweepMap()
  const middle = new T.Vector2(left + heldSize / 2, top + heldSize / 2)
  uniforms.wxLandMiddle.value.copy(middle)
  // Other land gets a map of its own. The old one serves until it is drawn.
  let old: T.WebGLRenderTarget | undefined
  let sent: ReturnType<typeof pourer> | undefined, coming: Painted | undefined
  function repaint(maps: Painted) { coming = maps }
  function begin(next: T.DataTexture, { x, z }: Painted) {
    land.dispose()
    land = uniform.land.value = next
    old?.dispose()
    old = target
    target = shadeMap()
    middle.set(x + heldSize / 2, z + heldSize / 2)
    begun(direction())
  }
  landPainted.add(repaint)
  const drawn = new T.Vector3(), aim = new T.Vector3()
  const uniform = { land: { value: land }, crests: { value: null as T.Texture | null }, source: { value: aim }, reach: { value: 0 }, first: { value: true } }
  const [sweep, settle] = [sweepFragment, settleFragment].map(fragmentShader => new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader, uniforms: uniform, depthTest: false, depthWrite: false, toneMapped: false,
  }))
  // The pass to draw next, of `passes`. The last one settles the finished map.
  let next = 0, passes = 0
  function begun(light: T.Vector3) {
    aim.copy(light)
    next = 0
    passes = sweeps(Math.max(lowest, light.y / Math.max(1e-3, Math.hypot(light.x, light.z)))) + 1
  }
  function render(renderer: T.WebGLRenderer) {
    if (coming) {
      const maps = coming, texture = landMap(null)
      coming = undefined
      sent ??= pourer(renderer, 8)
      sent.pour({ maps: [{ texture, data: maps.heights }], done: () => begin(texture, maps) })
    }
    sent?.update()
    const light = direction()
    if (next === passes) {
      if (drawn.dot(light) > settled) return
      begun(light)
    }
    // The first frame and a jump in the clock need the whole map at once.
    const whole = drawn.dot(light) < jumped
    if (whole) begun(light)
    const previous = renderer.getRenderTarget(), clear = renderer.autoClear
    try {
      renderer.autoClear = false
      do {
        const last = ++next === passes
        uniform.first.value = next === 1
        uniform.reach.value = cell * 2 ** Math.max(0, next - 2)
        uniform.crests.value = from.texture
        renderer.setRenderTarget(last ? target : to)
        quad.material = last ? settle : sweep
        quad.render(renderer)
        if (!last) [from, to] = [to, from]
      } while (whole && next < passes)
      if (next === passes) {
        drawn.copy(aim)
        uniforms.wxLandShade.value = target.texture
        uniforms.wxLandMiddle.value.copy(middle)
        old?.dispose()
        old = undefined
      }
    } finally {
      renderer.setRenderTarget(previous)
      renderer.autoClear = clear
    }
  }
  function dispose() {
    landPainted.delete(repaint)
    old?.dispose()
    for (const item of [blank, land, target, from, to, sweep, settle]) item.dispose()
  }
  return { render, dispose }
}
