import * as T from 'three'
import type { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { fullscreen } from '../render/upscale'
import { cloudField } from './cloudField'
import { landShadeLib } from './landShade'
import { regionField } from './weatherMap'

const size = 256, span = 32000
// The light a cloud always lets through. A low beam runs far inside the layer. Sample it no
// farther apart than a small cloud is wide, or slopes facing the sun show each sample as a stripe.
const shadowFloor = 0.22, lowSun = 0.05, fewest = 5, most = 40, stride = 260
// Follow no beam through the layer at less than this slope. A lower one meets some cloud along its
// miles wherever it goes, and no evening sun would find the gaps and turn a hillside gold.
const flattest = 0.25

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
    float slope=max(${flattest},wxSun.y), tau=0.;
    int steps=clamp(int(depth/(slope*${stride}.)),${fewest},${most});
    for(int i=0;i<steps;i++){
      float h=(float(i)+.5)/float(steps);
      vec2 at=world+wxSun.xz*(h*depth/slope)-wxDrift;
      float rank=wxRank(at,1.);
      float a, b, c, e;
      if(closed<1.) tau+=(1.-closed)*wxCumulus(at.x,h*depth,at.y,h,rank,here.g,.8,a,b,c,e)*wxCumulusExtinction(rank);
      if(closed>0.) tau+=closed*wxSheet(at.x,h*depth,at.y,depth,rim,rank,here.g,1.4,a,b)*wxSheetExtinction(wxHaze.y);
    }
    gl_FragColor=vec4(${shadowFloor}+${1 - shadowFloor}*exp(-tau*depth/(slope*float(steps))),0.,0.,1.);
  }
`

// The map is read where a beam meets one flat cloud base, and a low beam moves miles along that for
// every hundred metres a slope climbs. Real bases are uneven by about as much. Spread the shade along
// the beam by that height, or a hillside facing a low sun wears each cloud as a thin level stripe.
const uneven = 190
const spreadFragment = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D marched;
  uniform vec3 wxSun;
  void main(){
    vec2 along=wxSun.xz*(${uneven}.*(1.-smoothstep(.16,.5,wxSun.y))/max(${lowSun},wxSun.y)/${span}.);
    float sum=0., weights=0.;
    for(int i=-6;i<=6;i++){
      float t=float(i)/6., w=1.02-t*t;
      sum+=w*textureLod(marched,vUv+along*t,0.).r;
      weights+=w;
    }
    gl_FragColor=vec4(sum/weights,0.,0.,1.);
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
  const [marched, target] = [0, 1].map(() => new T.WebGLRenderTarget(size, size, {
    format: T.RedFormat, depthBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter,
  }))
  const origin = uniforms.wxShadowOrigin.value as T.Vector4, drift = new T.Vector2()
  uniforms.wxCloudShadow.value = target.texture
  const material = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: mapFragment,
    uniforms: Object.fromEntries(['wxCells', 'wxVolume', 'wxDrift', 'wxDeck', 'wxHaze', 'wxSun', 'wxMap', 'wxMapFrame',
      'wxSpan', 'wxThick', 'wxShadowOrigin'].map(name => [name, uniforms[name]])),
    depthTest: false, depthWrite: false, toneMapped: false,
  })
  const spread = new T.ShaderMaterial({
    vertexShader: fullscreen, fragmentShader: spreadFragment,
    uniforms: { marched: { value: marched.texture }, wxSun: uniforms.wxSun }, depthTest: false, depthWrite: false, toneMapped: false,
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
      renderer.setRenderTarget(marched)
      quad.material = material
      quad.render(renderer)
      renderer.setRenderTarget(target)
      quad.material = spread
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
    for (const item of [marched, target, material, spread]) item.dispose()
  }
  return { render, dispose }
}
