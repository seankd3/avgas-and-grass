import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { cloudField } from './cloudField'
import { landShadeLib } from './landShade'
import { regionField } from './weatherMap'

const size = 256, span = 32000
// Samples along the beam, and the light a cloud always lets through.
const shadowSteps = 5, shadowFloor = 0.22, lowSun = 0.05

// March the drawn cloud along the sunbeam, starting from the local cloud base.
const mapFragment = /* glsl */ `
  varying vec2 vUv;
  uniform vec4 wxShadowOrigin;
  uniform vec2 wxDrift;
  uniform vec4 wxDeck, wxHaze;
  uniform vec3 wxSun;
  ${regionField}
  ${cloudField}
  void main(){
    vec2 world=wxShadowOrigin.xy+(vUv-.5)*${span}.;
    vec4 here=wxHere(world);
    float depth=wxDepthOver(here.r), closed=wxSheetWeight(here.g);
    float rim=wxDeckRim(here.r,depth,wxHaze.y);
    float slope=max(.06,wxSun.y), tau=0.;
    for(int i=0;i<${shadowSteps};i++){
      float h=(float(i)+.5)/${shadowSteps}.;
      vec2 at=world+wxSun.xz*(h*depth/slope)-wxDrift;
      float rank=wxRank(at,1.);
      float a, b;
      if(closed<1.) tau+=(1.-closed)*wxCumulus(at.x,h*depth,at.y,h,rank,here.g,1.4,a,b)*wxCumulusExtinction(rank);
      if(closed>0.) tau+=closed*wxSheet(at.x,h*depth,at.y,depth,rim,rank,here.g,1.4,a,b)*wxSheetExtinction(wxHaze.y);
    }
    gl_FragColor=vec4(${shadowFloor}+${1 - shadowFloor}*exp(-tau*depth/(slope*${shadowSteps}.)),0.,0.,1.);
  }
`

export const shadowSampling = landShadeLib + /* glsl */ `
  uniform sampler2D wxCloudShadow;
  uniform vec4 wxShadowOrigin; // snapped grid centre, continuous fade centre
  float wxEdge(float radius){ return 1.-smoothstep(.38,.48,radius); }
  float wxColumn(vec2 world){
    vec2 uv=(world-wxShadowOrigin.xy)/${span}.;
    vec2 edge=abs(world-wxShadowOrigin.zw)/${span}.;
    float weight=wxEdge(max(edge.x,edge.y));
    return mix(1.,textureLod(wxCloudShadow,uv+.5,0.).r,weight);
  }
  // Distance along the sun's ground track, per unit of its horizontal, up to the cloud base. The
  // beam has faded out by the lowest elevation this follows.
  float wxRise(float height,float sunY){ return max(0.,height)/max(${lowSun},sunY); }
  // The light shafts march through open air, where only clouds matter.
  float wxThroughCloud(vec3 world){
    float height=wxDeck.x-world.y;
    vec2 projected=world.xz+wxSun.xz*wxRise(height,wxSun.y);
    float below=1.-smoothstep(0.,wxDeck.y,-height);
    return mix(1.,wxColumn(projected),below*smoothstep(0.,.06,wxSun.y));
  }
  // Direct light on a surface, clear of both the ridges and the clouds.
  float wxDirect(vec3 world){ return wxLand(world)*wxThroughCloud(world); }
`

export function cloudShadow(uniforms: Record<string, T.IUniform>, quad: FullScreenQuad) {
  const target = new T.WebGLRenderTarget(size, size, {
    format: T.RedFormat, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter,
  })
  const origin = uniforms.wxShadowOrigin.value as T.Vector4, drift = new T.Vector2()
  uniforms.wxCloudShadow.value = target.texture
  const material = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: mapFragment,
    uniforms: Object.fromEntries(['wxCells', 'wxVolume', 'wxDrift', 'wxDeck', 'wxHaze', 'wxSun', 'wxMap', 'wxMapFrame',
      'wxSpan', 'wxThick', 'wxShadowOrigin'].map(name => [name, uniforms[name]])),
    depthTest: false, depthWrite: false, toneMapped: false,
  })
  let cover = -1, last = -Infinity
  function render(renderer: T.WebGLRenderer, camera: T.Camera) {
    // Shift by whole texels. Solar angle and cloud height are applied live
    // at lookup, so only drift, coverage and camera travel dirty the map.
    // At low sun the cloud shading the ground here stands many kilometres
    // towards the light, so centre the map there.
    const light = uniforms.wxSun.value as T.Vector3
    const rise = Math.max(0, uniforms.wxDeck.value.x - camera.position.y) / Math.max(lowSun, light.y)
    const x = camera.position.x + light.x * rise, z = camera.position.z + light.z * rise
    // The outer 640 m are reserved for travel between snapped updates.
    origin.z = x
    origin.w = z
    const next = uniforms.wxDeck.value.z, wind = uniforms.wxDrift.value
    const time = uniforms.seconds.value
    if (Math.abs(origin.x - x) < 500 && Math.abs(origin.y - z) < 500 &&
        Math.abs(next - cover) < .005 && (next === 0) === (cover === 0) &&
        Math.abs(time - last) < .16 && drift.distanceToSquared(wind) < 9) return
    const snap = span / size
    origin.set(Math.round(x / snap) * snap, Math.round(z / snap) * snap, x, z)
    const previous = renderer.getRenderTarget(), clear = renderer.autoClear
    try {
      renderer.autoClear = false
      renderer.setRenderTarget(target)
      quad.material = material
      quad.render(renderer)
      drift.copy(wind)
      last = time
      cover = next
    } finally {
      renderer.setRenderTarget(previous)
      renderer.autoClear = clear
    }
  }
  function dispose() {
    target.dispose()
    material.dispose()
  }
  return { render, dispose }
}
