import * as T from 'three'
import { trackLib, trackUniforms } from '../../fx/tracks/shader'
import { iceSnowLib } from '../../sim/ice'
import { snowfieldLib } from '../../sim/soft'

/**
 * Over a half where winter closes the water. Only a reach that mostly runs stays
 * open. It goes by the share of running water, which varies smoothly, because the
 * kind of water changes from node to node and would cut the ice into teeth.
 */
export const iceShare = /* glsl */ `
  float iceShare(float lane, float bank){
    return bank>=0. && lane>=999.5 ? clamp(1.5-1.25*(lane-1000.),0.,1.) : 0.;
  }
`

/**
 * The snow and slush on frozen lakes. The water draws its own bare ice (shader.ts), and this lies
 * over it in frozen seasons only, on the same mesh. It is a separate material because the water
 * already reads every texture that a graphics card promises.
 */
export function lakeSnow(water: T.ShaderMaterial) {
  const { field, sun, direct } = water.uniforms
  const material = new T.ShaderMaterial({
    name: 'Lake snow',
    uniforms: { field, sun, direct, snowline: { value: 0 }, ...trackUniforms },
    vertexShader: /* glsl */ `
      attribute vec4 flow;
      // The second number tells how far inside its bank the water lies.
      attribute vec2 response, lane;
      ${iceShare}
      varying vec3 world;
      varying float frozen, inlet, depth, inside;
      void main(){
        inside = response.y;
        frozen = iceShare(lane.x,flow.w);
        inlet = max(0.,-1.-response.x);
        depth = flow.z;
        world = position;
        gl_Position = projectionMatrix*(modelViewMatrix*vec4(position,1.));
      }
    `,
    fragmentShader,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetUnits: -2,
  })
  // Blended like the water, so the picture keeps its own alpha.
  material.blending = T.CustomBlending
  return material
}

export const fragmentShader = /* glsl */ `
  uniform sampler2D field;
  uniform vec3 sun;
  uniform float direct, snowline;
  varying vec3 world;
  varying float frozen, inlet, depth, inside;
  ${snowfieldLib}
  ${iceSnowLib}
  ${trackLib}
  void main(){
    vec2 p = world.xz, pDx = dFdx(p), pDy = dFdy(p);
    vec4 grain = textureGrad(field,p*.13,pDx*.13,pDy*.13), broad = textureGrad(field,p*.021,pDx*.021,pDy*.021);
    float fresh = 0., damp = 0., glaze = 0.;
    vec2 blow = vec2(0.);
    #ifdef WX_CLOUD_LIGHT
      fresh = wxLying.x;
      blow = wxLying.zw;
      damp = wxLain.y;
      glaze = wxLain.z;
    #endif
    vec3 here = iceSnow(p,depth,inlet,fresh,snowfield(world.y,snowline),blow);
    float deep = max(here.x,here.y), flood = here.z;
    // Slopes before anything is thrown away, so neighbouring pixels agree.
    float sunken = deep-.12*flood;
    float hx = dFdx(sunken), hy = dFdy(sunken), turn = pDx.x*pDy.y-pDx.y*pDy.x;
    // The thin edge of a drift is ragged.
    float cover = smoothstep(.004,.034,deep+.03*(grain.b-.5)+.02*(broad.b-.5));
    if(frozen<.5 || cover<=0.) discard;
    float dist = length(cameraPosition-world);
    vec2 slope = abs(turn)>1e-9 ? vec2(hx*pDy.y-hy*pDx.y,hy*pDx.x-hx*pDy.x)/turn : vec2(0.);
    slope = clamp(slope,-.3,.3)*(1.-smoothstep(400.,1600.,dist));
    // Wind ripples. Where water stands under it the snow has settled smooth.
    slope += (.10+.16*min(1.,length(blow)))*(grain.rg-.5)*(1.-.85*flood);

    vec4 part = vec4(trackShare(trackRing[0],p),trackShare(trackRing[1],p),trackShare(trackRing[2],p),trackShare(trackRing[3],p));
    part.y *= 1.-part.x;
    part.z *= 1.-part.x-part.y;
    part.w *= 1.-part.x-part.y-part.z;
    vec4 track = vec4(0.);
    vec3 shape = vec3(0.);
    trackRead(0.,trackRing[0],part.x,p,pDx,pDy,track,shape);
    trackRead(1.,trackRing[1],part.y,p,pDx,pDy,track,shape);
    trackRead(2.,trackRing[2],part.z,p,pDx,pDy,track,shape);
    trackRead(3.,trackRing[3],part.w,p,pDx,pDy,track,shape);
    slope += shape.xy;
    float sunk = max(0.,-shape.z), packed = clamp(track.b,0.,1.);

    float beam = direct;
    #ifdef WX_CLOUD_LIGHT
      beam *= wxDirect(world);
    #endif
    vec3 axis = normalize(vec3(-slope.x,1.,-slope.y));
    // The same powder as on the land (src/weather/groundResponse.ts).
    vec3 snow = vec3(.67,.74,.82)*(1.-.2*damp)*mix(vec3(1.),vec3(.84,.93,1.02),.7*glaze);
    // The sign that gives overflow away: a shade darker and greyer than the snow around it.
    snow *= mix(vec3(1.),vec3(.74,.79,.83),flood);
    snow *= mix(vec3(1.),vec3(.80,.86,.93)*(1.-.3*smoothstep(0.,.07,sunk)),packed);
    vec3 color = snow*(.47+.53*beam*clamp(1.+1.6*(dot(axis,sun)-sun.y),.35,1.5));
    // A track through overflow fills with dark water. A track through a dusting shows the ice.
    float wet = clamp(track.a*1.45,0.,1.)*smoothstep(.1,.35,flood);
    if(wet>0.){
      vec3 view = normalize(cameraPosition-world);
      float shine = .03+.6*pow(1.-clamp(view.y,0.,1.),5.);
      vec3 water = mix(vec3(.045,.065,.075)*(.5+.5*beam),vec3(.42,.50,.58),shine);
      color = mix(color,water,wet);
    }
    cover *= 1.-.7*(1.-wet)*clamp(track.a*2.5,0.,1.);
    gl_FragColor = vec4(color,cover*smoothstep(0.,.03+fwidth(inside),inside));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`
