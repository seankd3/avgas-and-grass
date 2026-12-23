import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { cloudCoverage } from './clouds'
import { landShadeLib } from './landShade'

const size = 256, span = 32000

// R is direct transmission. Keep dense cores in G even when an unbroken
// stratus sheet has removed all contrast from the direct beam.
const mapFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D wxField;
  uniform vec4 wxShadowOrigin;
  uniform vec2 wxDrift;
  uniform vec4 wxDeck;
  ${cloudCoverage}
  float wxTransmission(float coverage,float cover){
    float base=wxCloudBase(coverage,cover);
    float opacity=smoothstep(-.10,.24,base)*smoothstep(.001,.30,cover);
    return mix(1.-.78*opacity,.26,smoothstep(.66,.94,cover));
  }
  float wxCore(float coverage){ return smoothstep(.52,.68,coverage); }
  void main(){
    vec2 world=wxShadowOrigin.xy+(vUv-.5)*${span}.;
    // One 125 m texel spans roughly six texels of the 512² field.
    float coverage=wxCoverage(world-wxDrift,2.6,wxOrganization());
    gl_FragColor=vec4(wxTransmission(coverage,wxDeck.z),wxCore(coverage),0.,1.);
  }
`

export const shadowSampling = landShadeLib + /* glsl */ `
  uniform sampler2D wxCloudShadow;
  uniform vec4 wxShadowOrigin; // snapped grid centre, continuous fade centre
  float wxEdge(float radius){ return 1.-smoothstep(.38,.48,radius); }
  vec2 wxColumn(vec2 world){
    vec2 uv=(world-wxShadowOrigin.xy)/${span}.;
    vec2 edge=abs(world-wxShadowOrigin.zw)/${span}.;
    float weight=wxEdge(max(edge.x,edge.y));
    return mix(vec2(1.,0.),textureLod(wxCloudShadow,uv+.5,0.).rg,weight);
  }
  float wxRise(float height,float sunY){ return clamp(height/max(.18,sunY),0.,14000.); }
  // The light shafts march through open air, where only clouds matter.
  float wxThroughCloud(vec3 world){
    float height=wxDeck.x-world.y;
    vec2 projected=world.xz+wxSun.xz*wxRise(height,wxSun.y);
    float below=1.-smoothstep(0.,wxDeck.y,-height);
    return mix(1.,wxColumn(projected).r,below*smoothstep(0.,.06,wxSun.y));
  }
  // Direct light on a surface, clear of both the ridges and the clouds.
  float wxDirect(vec3 world){ return wxLand(world)*wxThroughCloud(world); }
`

export function cloudShadow(uniforms: Record<string, T.IUniform>, quad: FullScreenQuad) {
  const target = new T.WebGLRenderTarget(size, size, {
    format: T.RGFormat, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter,
  })
  const origin = uniforms.wxShadowOrigin.value as T.Vector4, drift = new T.Vector2()
  uniforms.wxCloudShadow.value = target.texture
  const material = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: mapFragment,
    uniforms: { wxField: uniforms.wxField, wxDrift: uniforms.wxDrift, wxDeck: uniforms.wxDeck,
      wxShadowOrigin: uniforms.wxShadowOrigin },
    depthTest: false, depthWrite: false, toneMapped: false,
  })
  let cover = -1, last = -Infinity
  function render(renderer: T.WebGLRenderer, camera: T.Camera) {
    // Shift by whole texels. Solar angle and cloud height are applied live
    // at lookup, so only drift, coverage and camera travel dirty the map.
    const { x, z } = camera.position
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
