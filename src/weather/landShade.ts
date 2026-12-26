import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { coverWidth as size, region, surveyWidth } from '../worldsim'

// The shadow of the land on itself, one texel per 20 m.
//   R  height in metres below which the land blocks the sun or moon
//   G  light reaching the ground itself, with a soft edge
// Ground meshes drift from the survey with distance, so they read G. Trees,
// buildings and aircraft compare their own height with R.
const strips = 16
// Redraw once the light has moved by a third of a degree.
const settled = Math.cos((0.33 * Math.PI) / 180), jumped = Math.cos((3 * Math.PI) / 180)

const shadeFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D land;
  uniform vec3 source;
  const float span=${size * 20}.;
  void main(){
    float here=texture2D(land,vUv).r;
    vec2 flat2=normalize(source.xz+vec2(1e-5,0.));
    float climb=max(.012,source.y/max(1e-3,length(source.xz)));
    float ceiling=-4000., open=1., reach=26.;
    for(int k=0;k<30;k++){
      // Steps lengthen with distance. The mip follows, so a far summit is
      // found between samples instead of flickering in and out.
      vec2 uv=vUv+flat2*reach/span;
      if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.) break;
      float h=textureLod(land,uv,max(0.,log2(reach*.21/20.))).r-reach*climb;
      ceiling=max(ceiling,h);
      open=min(open,smoothstep(-.035,.03,(here-h)/reach));
      reach*=1.215;
    }
    gl_FragColor=vec4(ceiling,open,0.,1.);
  }
`

export const landShadeLib = /* glsl */ `
  uniform sampler2D wxLandShade;
  float wxLand(vec3 world){
    vec2 uv=(world.xz+${size * 10}.)/${size * 20}.;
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
  const { head } = region
  const heights = new Uint16Array(size * size)
  // Half floats keep half a metre up to 1,024 m and one metre above that.
  for (let z = 0, i = 0; z < size; z++)
    for (let x = 0; x < size; x++, i++) heights[i] = T.DataUtils.toHalfFloat(head[2 * (z * surveyWidth + x)] * 0.1)
  const land = new T.DataTexture(heights, size, size, T.RedFormat, T.HalfFloatType)
  land.generateMipmaps = true
  land.minFilter = T.LinearMipmapLinearFilter
  land.magFilter = T.LinearFilter
  land.needsUpdate = true
  const target = new T.WebGLRenderTarget(size, size, {
    format: T.RGFormat, type: T.HalfFloatType, depthBuffer: false, generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter,
  })
  target.scissorTest = true
  const drawn = new T.Vector3(), aim = new T.Vector3()
  const material = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: shadeFragment,
    uniforms: { land: { value: land }, source: { value: aim } },
    depthTest: false, depthWrite: false, toneMapped: false,
  })
  let strip = strips
  function render(renderer: T.WebGLRenderer) {
    const light = direction()
    if (strip === strips) {
      if (drawn.dot(light) > settled) return
      aim.copy(light)
      strip = 0
    }
    // The first frame and a jump in the clock need the whole map at once.
    const batch = drawn.dot(light) < jumped ? strips : 1
    if (batch > 1) {
      aim.copy(light)
      strip = 0
    }
    const previous = renderer.getRenderTarget(), clear = renderer.autoClear
    try {
      renderer.autoClear = false
      const from = Math.floor((strip * size) / strips)
      strip += batch
      const to = Math.floor((strip * size) / strips)
      target.scissor.set(0, from, size, to - from)
      // One mip chain per finished map.
      target.texture.mipmapsAutoUpdate = strip === strips
      renderer.setRenderTarget(target)
      quad.material = material
      quad.render(renderer)
      if (strip === strips) {
        drawn.copy(aim)
        uniforms.wxLandShade.value = target.texture
      }
    } finally {
      renderer.setRenderTarget(previous)
      renderer.autoClear = clear
    }
  }
  function dispose() {
    for (const item of [blank, land, target, material]) item.dispose()
  }
  return { render, dispose }
}
