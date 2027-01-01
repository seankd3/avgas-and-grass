import * as T from 'three'
import { closeLib, closeLift, closeUniforms } from '../env/close/seat'
import { groundRelief } from '../env/tundra'
import { surfaces } from '../render/post/surface'
import { mudLib } from '../weather/groundResponse'
import { mirrorLib, standing, standingLib } from './mirror'
import { shared } from './yard'

/** The colour of a bare bulb of power 1. */
export const bulb = 'vec3(1.05,.79,.52)'

const each = (line: (i: number) => string) => Array.from({ length: shared }, (_, i) => line(i)).join('\n')

/** Everything a yard lays on the ground is drawn with these: what lies there, and what lamps light after dark. */
export type Marks = { ground: T.Material; pools: T.Material }

// Marks ride the ground worked out nearby, and come toward the eye along its own line of sight. On a
// floor that is a hand's width. The ground is drawn in other triangles than they were laid on, so
// there they come as far as if they lay 5 cm higher, and a few metres more at 2 km, where it is coarse.
const ride = /* glsl */ `
  float away=length(mvPosition.xyz), above=dot(viewMatrix[1].xyz,-mvPosition.xyz);
  float nearer=onLand>.5 ? .05/max(above,.5) : .12/max(away,.01);
  gl_Position=projectionMatrix*vec4(mvPosition.xyz*(1.-min(.06,nearer+min(.003,away*.000001))),1.);`
const seated = /* glsl */ `
  if(onLand>.5){
    vec3 foot=(modelMatrix*vec4(transformed,1.)).xyz;
    transformed.y+=closeLift(foot.xz,distance(cameraPosition,foot));
  }`

// Water stands where the ground is low, in the same places under every mark. Its level falls as the
// soil dries. Metres or so of depth, below 0 on dry ground.
const water = /* glsl */ `
  float depthAt(vec2 p, float rained){
    vec2 bent=p+1.5*(vec2(mudSwell(p*.47),mudSwell(p*.47+17.))-.5), turned=vec2(.77*bent.x-.64*bent.y,.64*bent.x+.77*bent.y);
    return .5*mudSwell(bent*.21)+.3*mudSwell(turned*.37+3.1)+.2*mudSwell(bent.yx*.83+5.3)-mix(.75,.56,smoothstep(0.,.7,rained));
  }
`

/** The one material of all marks on the ground. */
export function groundMarks(field: T.Texture) {
  const mat = new T.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, closeUniforms, {
      wear: { value: field },
      // The land's own stones. Drawn once, when the first yard comes into sight.
      bed: { get value() { return groundRelief() } },
      standing,
    })
    shader.vertexShader =
      'attribute float onLand; varying vec2 dirtUV, spillUV;\n' + closeLib + closeLift +
      shader.vertexShader
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n dirtUV=position.xz; spillUV=uv-.5;\n${seated}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${ride}`)
    shader.fragmentShader =
      'varying vec2 dirtUV, spillUV; uniform sampler2D wear; uniform highp sampler2DArray bed;\n' + mudLib + standingLib + mirrorLib + water +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
      #include <color_fragment>
    // What shines of itself: the sky in a puddle. Then how the stones lie.
    vec3 shine=vec3(0.);
    vec2 lean=vec2(0.);
    vec2 dirtDx=dFdx(dirtUV), dirtDy=dFdy(dirtUV);
    float foot=max(length(dirtDx),length(dirtDy));
    float rained=0., frozen=0.;
    #ifdef WX_CLOUD_LIGHT
      rained=max(wxHaze.z,.85*wxLying.y);
      frozen=step(1e-4,wxLain.w);
    #endif
    if(diffuseColor.b>.4){
      // It holds on the crowns of the stones and has washed out from between them.
      vec4 broad=texture2D(wear,dirtUV*.31), close=texture2D(wear,vec2(.8*dirtUV.x-.6*dirtUV.y,.6*dirtUV.x+.8*dirtUV.y)*1.9);
      vec4 stone=texture2D(wear,dirtUV*3.7+.2*close.rg);
      float held=.36*broad.r+.24*broad.a+.24*close.b+.16*close.a+.34*(stone.b-.5);
      float laid=diffuseColor.a;
      diffuseColor.a=smoothstep(.36,.66,held+(laid-.74)*.62)*min(1.,laid*1.5)*.86;
      diffuseColor.rgb*=.72+.34*close.b+.3*(stone.a-.5);
      diffuseColor.rgb*=1.-.35*rained;
    }else if(spillUV.y < -1.){
      // Broken, offset tread blocks fade to their mean under minification.
      vec2 dirt=texture2D(wear,dirtUV*.38).rb;
      float flank=abs(spillUV.x+.09*(dirt.y-.5));
      float phase=spillUV.y*7.8+flank*1.3+.24*step(0.,spillUV.x);
      float print=cos(phase*6.283185)*(1.-smoothstep(.1,.56,fwidth(phase)));
      float cut=smoothstep(.14,.86,dirt.x+.54*dirt.y-.23);
      diffuseColor.a*=cut*(1.+.27*print)*(1.-smoothstep(.24,.49,flank));
      // No track shows on water.
      if(diffuseColor.a>.01) diffuseColor.a*=1.-smoothstep(-.02,.01,depthAt(dirtUV,rained));
    }else if(diffuseColor.r>0.){
      // Crushed stone in packed fines, the same as a runway's. Its edge is wherever stones still lie
      // close: each one stands whole, and they thin out into the grass over a few metres.
      // Mud fills up between them instead.
      vec4 dirt=texture2D(wear,dirtUV*.137+.31);
      vec4 fleck=texture2D(wear,vec2(.81*dirtUV.x-.59*dirtUV.y,.59*dirtUV.x+.81*dirtUV.y)*.61);
      float worn=diffuseColor.a, seen=1.-smoothstep(.02,.12,foot);
      // Far off no stone is larger than a pixel, and none is looked up.
      vec4 grit=vec4(.5), small=vec4(.5);
      if(seen>0.){
        grit=mix(grit,textureGrad(bed,vec3(dirtUV*.5,1.),dirtDx*.5,dirtDy*.5),seen);
        if(foot<.04) small=mix(small,textureGrad(bed,vec3(vec2(dirtUV.x*.83-dirtUV.y*.56,dirtUV.x*.56+dirtUV.y*.83)*1.27,1.),dirtDx*1.27,dirtDy*1.27),1.-smoothstep(.015,.04,foot));
      }
      float patchy=.45*(dirt.r-.5)+.3*(dirt.a-.5)+.3*(fleck.r-.5);
      // Mud has no edge of its own. It thins to a film over the stones it does not bury.
      float mud=1.-smoothstep(.1,.125,diffuseColor.r), blur=max(1.-seen,1.6*mud);
      diffuseColor.a=smoothstep(.36-.1*blur,.52+.1*blur,worn+patchy*(1.3-.7*worn)+seen*mix(1.1*(grit.b-.5),.8*(.5-grit.b),mud)*(1.-.6*worn))*smoothstep(0.,.12,worn);
      vec3 tone=diffuseColor.rgb*(1.+.42*(dirt.r-.5)+.3*(fleck.a-.5)+.22*(fleck.b-.5));
      // Wheels and boots press the stones into the fines, so they stand proud only here and there.
      float loose=smoothstep(.38,.66,.5+.9*(dirt.b-.5)*.5+.7*(fleck.r-.5)+.6*(dirt.r-.5)+.35*(.75-worn));
      float rise=mix(.34,.85,loose)*(grit.b-.5)+.55*(small.b-.5);
      tone*=1.+.16*(grit.a-.5)+1.15*rise;
      tone*=1.+vec3(.22,.07,-.12)*(grit.a-.5)*(.4+.6*loose);
      lean=(grit.rg-.5)*mix(.5,1.3,loose)+vec2(.83*(small.r-.5)+.56*(small.g-.5),.83*(small.g-.5)-.56*(small.r-.5))*.8;

      float depth=diffuseColor.a>0. ? depthAt(dirtUV,rained)+.02*(fleck.r-.5) : -1.;
      // It leaves a dark rim.
      float damp=smoothstep(-.15,-.015,depth+.05*(grit.b-.5));
      // Boots and wheels have pressed the hollows. Little worn ground, as under a roof, holds no water,
      // and there a mark gives way to whatever lies under it, so that no mark cuts the water of another.
      float soft=.006+.1*min(foot,.4), lie=depth+.035*(.5-grit.b)*seen;
      float puddle=smoothstep(-soft,soft,lie-.34*(1.-smoothstep(.3,.84,worn)));
      diffuseColor.a*=1.-smoothstep(-soft,soft,lie);
      tone*=mix(1.,mix(.68,.5,smoothstep(0.,.5,rained)),damp);
      lean*=1.-.45*damp;
      if(puddle>0.){
        // Stones show through the shallows, and silt hides them further out.
        tone=mix(tone,mix(tone*.62,vec3(.034,.028,.02),smoothstep(0.,.09,depth)),puddle);
        lean*=1.-puddle;
        vec3 look=vec3(0.,-1.,0.), at=vec3(0.);
        #ifdef WX_CLOUD_LIGHT
          at=wxRay;
          look=normalize(wxRay);
        #endif
        // A breath of wind barely moves so small a water.
        vec3 r=normalize(vec3(look.x+.006*(fleck.r-.5),max(-look.y,.004),look.z+.006*(fleck.a-.5)));
        float glance=1.-clamp(-look.y,0.,1.);
        float mirror=(.021+.979*glance*glance*glance*glance*glance)*(1.-.5*frozen)*puddle;
        vec3 above=mirrored(cameraPosition+at,r);
        if(foot<.25){
          // What stands about is known only as boxes. Looked for a little to each side, they lose their edges.
          vec3 side, sky=above;
          float grain=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));
          above=vec3(0.);
          for(int i=0;i<5;i++){
            float met=standingAlong(at,normalize(r+.035*(float(i)+grain-2.5)*vec3(-r.z,0.,r.x)),side);
            vec3 wall=vec3(.075,.07,.062);
            #ifdef WX_CLOUD_LIGHT
              wall=vec3(.18,.165,.145)*(wxLight*wxAirColor(0.)*.42+1.3*smoothstep(-.01,.12,wxSun.y)*max(0.,dot(side,wxSun))*(1.-wxHaze.w));
            #endif
            above+=.2*mix(wall,sky,smoothstep(30.,45.,met));
          }
        }
        #ifdef WX_CLOUD_LIGHT
          // It skins over grey and white-edged in frost.
          tone=mix(tone,vec3(.2,.235,.255)*(.7+.6*fleck.b),.8*frozen*puddle);
        #endif
        tone*=1.-mirror;
        shine=above*mirror;
        diffuseColor.a=mix(diffuseColor.a,1.,puddle);
      }
      diffuseColor.rgb=tone;
    }
    #ifdef WX_CLOUD_LIGHT
      // Snow buries marks as it buries the ground they lie on: between the stones while it falls, then all.
      float snowed=max(.62*wxSnow,smoothstep(.12,.62,10.*wxLying.x+.3*min(1.,40.*wxLying.x)));
      if(snowed>0.) diffuseColor.a*=1.-smoothstep(.34,.66,snowed+3.2*snowed*(1.-snowed)*.9*(texture2D(wear,dirtUV*.61).b-.4));
    #endif
    `,
      )
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal=normalize(normal+(viewMatrix*vec4(lean.x,0.,lean.y,0.)).xyz);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance+=shine;')
  }
  return mat
}

/**
 * Lamplight on whatever lies under it. The picture already holds that ground in the last light of the
 * sky, so it is only made brighter by as much as the lamp outshines what sky and moon still reach it:
 * every plank, stone and blade keeps its own colour. What stands in the way throws its shadow outward.
 */
export function lampPools(afterDark: T.IUniform<number>) {
  const mat = new T.ShaderMaterial({
    lights: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
    blending: T.CustomBlending,
    blendSrc: T.DstColorFactor,
    blendDst: T.OneFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    // Nothing is lit by day, so nothing is drawn.
    visible: false,
    uniforms: Object.assign(T.UniformsUtils.clone(T.UniformsLib.lights), closeUniforms, { afterDark, standing }),
    vertexShader: closeLib + closeLift + /* glsl */ `
      #include <common>
      #include <shadowmap_pars_vertex>
      attribute float onLand;
      ${each(i => `attribute vec4 lamp${i}, aim${i};`)}
      varying vec3 here;
      flat varying vec4 at[${shared}], aim[${shared}];
      void main(){
        vec3 transformed=position;
        ${each(i => `at[${i}]=vec4((modelMatrix*vec4(lamp${i}.xyz,1.)).xyz-cameraPosition,lamp${i}.w);
        aim[${i}]=vec4(mat3(modelMatrix)*aim${i}.xyz,aim${i}.w);`)}
        ${seated}
        vec4 worldPosition=modelMatrix*vec4(transformed,1.);
        here=worldPosition.xyz-cameraPosition;
        vec4 mvPosition=modelViewMatrix*vec4(transformed,1.);
        vec3 transformedNormal=viewMatrix[1].xyz;
        #include <shadowmap_vertex>
        ${ride}
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <packing>
      #include <lights_pars_begin>
      #include <shadowmap_pars_fragment>
      #include <shadowmask_pars_fragment>
      uniform float afterDark;
      varying vec3 here;
      flat varying vec4 at[${shared}], aim[${shared}];
      ${standingLib}
      // What one lamp throws on level ground here. \`glow\` in yard.ts reckons it alike.
      float glow(vec4 at,vec4 aim){
        vec3 way=at.xyz-here;
        float gap=dot(way,way), up=way.y*inversesqrt(gap);
        // A shaded bulb throws its light down. A window or an open door is a wide light that faces out.
        float lit=max(0.,up)*(dot(aim.xyz,aim.xyz)>.01 ? max(0.,-dot(way,normalize(aim.xyz)))*inversesqrt(gap) : smoothstep(-.18,.12,up));
        return lit*aim.w/(.16+gap)*(1.-smoothstep(.45,1.,length(way.xz)/max(at.w,.01)));
      }
      void main(){
        float lit[${shared}], sum=0.;
        for(int i=0;i<${shared};i++){ lit[i]=aim[i].w>0. ? glow(at[i],aim[i]) : 0.; sum+=lit[i]; }
        if(sum<=.0002) discard;
        float grain=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))))-.5, reached=0.;
        vec3 side;
        for(int i=0;i<${shared};i++) if(lit[i]>.03*sum){
          vec3 way=at[i].xyz-here;
          float far=length(way), open=0.;
          // The edge of a shadow softens with the size of the light: a hand for a bulb, a yard for a window.
          vec3 across=normalize(vec3(way.z,.001,-way.x))*(dot(aim[i].xyz,aim[i].xyz)>.01 ? .45 : .12);
          for(int k=-2;k<=2;k++) open+=.2*step(far,standingAlong(here,normalize(way+across*(float(k)+grain)*.4),side));
          reached+=lit[i]*(.12+.88*open);
        }
        vec3 sky=vec3(1e-4);
        #if NUM_HEMI_LIGHTS > 0
          sky+=hemisphereLights[0].skyColor;
        #endif
        #if NUM_DIR_LIGHTS > 0
          vec3 moon=directionalLights[0].color*max(0.,(vec4(directionalLights[0].direction,0.)*viewMatrix).y)*getShadowMask();
          #ifdef WX_CLOUD_LIGHT
            moon*=wxDirect(cameraPosition+here);
          #endif
          sky+=moon;
        #endif
        gl_FragColor=vec4(afterDark*${bulb}*4.5*PI*reached/sky,0.);
      }`,
  })
  // It moves nothing, so the ground keeps its own word on that.
  surfaces.set(mat, { reactive: 0 })
  return mat
}

/** Glass to look through: a parked truck's cab. It mirrors the sky more the flatter it is seen, over a slight tint and road film. */
export function clearPanes(field: T.Texture) {
  const mat = new T.MeshBasicMaterial({ transparent: true, depthWrite: false, side: T.DoubleSide })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.wear = { value: field }
    shader.vertexShader = 'varying vec2 paneAt; varying vec3 paneFace;\n' + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n paneAt=uv; paneFace=mat3(modelMatrix)*normal;')
    shader.fragmentShader = 'varying vec2 paneAt; varying vec3 paneFace; uniform sampler2D wear;\n' + mirrorLib + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 look=vec3(0.,0.,-1.), at=vec3(0.), even=vec3(.8);
      #ifdef WX_CLOUD_LIGHT
        at=wxRay;
        look=normalize(wxRay);
        even=wxLight*wxAirColor(0.);
      #endif
      vec3 n=normalize(paneFace);
      if(dot(n,look)>0.) n=-n;
      // Pressed glass bows a little.
      n=normalize(n+vec3(0.,.05,0.)*(fract(paneAt.y)-.5));
      float edge=1.-clamp(-dot(n,look),0.,1.), once=.042+.958*edge*edge*edge*edge*edge, twice=2.*once/(1.+once);
      vec3 r=reflect(look,n);
      vec3 sky=mirrored(cameraPosition+at,r);
      #ifdef WX_CLOUD_LIGHT
        sky+=vec3(1.,.93,.8)*14.*smoothstep(-.01,.12,wxSun.y)*(1.-wxHaze.w)*pow(max(0.,dot(r,wxSun)),900.);
      #endif
      // Dust dries on in runs and gathers along the foot. A windscreen keeps two arcs swept clean.
      vec2 pane=fract(paneAt);
      vec4 grime=texture2D(wear,paneAt*vec2(1.7,.6)), speck=texture2D(wear,paneAt*vec2(7.1,3.3));
      vec2 rim=min(pane,1.-pane);
      float film=.05+.12*smoothstep(.4,.7,.6*grime.r+.4*speck.b)+.5*(1.-smoothstep(0.,.3,pane.y+.25*(speck.a-.5)))*(.4+.6*speck.b)+.35*(1.-smoothstep(0.,.05,min(rim.x,rim.y)));
      if(paneAt.x>=2.){
        vec2 blade=vec2(min(abs(pane.x-.29),abs(pane.x-.71))*1.77,pane.y*.67+.05);
        film=mix(.03,film+.12,smoothstep(.555,.585,length(blade)+.02*(speck.r-.5)));
      }
      film=clamp(film,0.,.6);
      vec3 dust=vec3(.21,.185,.145)*even;
      float clear=(1.-twice)*(1.-film)*.88;
      diffuseColor=vec4((sky*twice+(1.-twice)*film*dust)/(1.-clear),1.-clear);
    `)
  }
  return mat
}
