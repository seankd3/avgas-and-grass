import * as T from 'three'
import { random, strips } from '../land'
import { hangarBay, pendants } from './hangar'
import { finish as f } from './materials'

// One small periodic field. Broad damp patches, long grain / runs, fine chips.
// Unlike the panel atlas these layers stay at the same scale on different walls.
export function patina() {
  const n = 128,
    rng = random(6821)
  const data = new Uint8Array(n * n * 4)
  for (let channel = 0; channel < 4; channel++) {
    const field = new Float32Array(n * n)
    for (let pitch = 4; pitch <= n; pitch *= 2) {
      const w = channel === 1 ? Math.min(n, pitch * 4) : pitch
      const h = channel === 1 ? pitch / 4 : pitch
      const cells = Float32Array.from({ length: w * h }, rng)
      const at = (x: number, y: number) => cells[(x % w) + (y % h) * w] - 0.5
      const weight = (4 / pitch) ** (channel === 2 ? 0 : 0.59)
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const x = (i * w) / n,
            y = (j * h) / n,
            a = Math.floor(x),
            b = Math.floor(y)
          const u = x - a,
            v = y - b
          field[j * n + i] +=
            weight *
            ((1 - v) * ((1 - u) * at(a, b) + u * at(a + 1, b)) +
              v * ((1 - u) * at(a, b + 1) + u * at(a + 1, b + 1)))
        }
    }
    for (let i = 0; i < n * n; i++)
      data[4 * i + channel] = T.MathUtils.clamp(128 + field[i] * (channel === 2 ? 80 : 151), 0, 255)
  }
  const map = new T.DataTexture(data, n, n)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

// The office switches its porch lamp from the career clock. Reacquire it
// when a hot swap replaces the office but retains the landscape.
export function lighting(
  scene: T.Scene,
  material: T.MeshStandardMaterial,
  trim: T.MeshStandardMaterial,
  field: T.Texture,
) {
  const dark = { value: 0 }
  let porch: T.PointLight | undefined
  const base = strips[0]
  const origin = new T.Vector3(base.x + hangarBay.x, base.y, base.z + hangarBay.z)
  for (const m of [material, trim]) {
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        wear: { value: field },
        afterDark: dark,
        bayOrigin: { value: origin },
      })
      if (m === material) {
        shader.vertexShader =
          'attribute float finishId; varying float coating;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            '#include <begin_vertex>\n coating=finishId;',
          )
      }
      shader.fragmentShader =
        declarations +
        shader.fragmentShader
          .replace('#include <color_fragment>', '#include <color_fragment>\n' + weathering)
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
#ifdef USE_MAP
  if(coat>=${f.drum} && coat<=${f.lid}){
    roughnessFactor=clamp(roughnessFactor*(.76+.48*texture2D(wear,pos.xz*2.+pos.y).b),.2,.96);
  }
#endif`,
          )
          .replace('#include <opaque_fragment>', illumination + '\n#include <opaque_fragment>')
    }
  }
  function releaseField() {
    material.removeEventListener('dispose', releaseField)
    field.dispose()
  }
  material.addEventListener('dispose', releaseField)
  return () => {
    if (!porch?.parent?.parent) {
      const office = scene.children.find((c) => c.name === 'career-office')
      porch = office?.children.find((o): o is T.PointLight => o instanceof T.PointLight)
    }
    dark.value = porch && porch.intensity > 0 ? 1 : 0
  }
}

const declarations = /*glsl*/ `
uniform sampler2D wear;
uniform float afterDark;
uniform vec3 bayOrigin;
#ifdef USE_MAP
  varying float coating;
#endif
// Intersect the finite camera-to-surface segment with a sheared aperture.
// The near and far bounds clip dust at solid objects and when walking through it.
float shaft(vec3 start, vec3 end,vec3 extent,float distanceM){
  vec3 d=end-start;
  vec3 inv=1./mix(d,vec3(.000001),lessThan(abs(d),vec3(.000001)));
  vec3 a=(-extent-start)*inv,b=(extent-start)*inv;
  vec3 lo=min(a,b),hi=max(a,b);
  return distanceM*max(0.,min(1.,min(hi.x,min(hi.y,hi.z)))-max(0.,max(lo.x,max(lo.y,lo.z))));
}
// Soft dust beneath a reflector. Sample at the closest approach to its
// axis on the visible segment, fading both the rim and the foot of the cone.
float pendantGlow(vec3 eye,vec3 sight,vec2 lampXZ){
  vec3 start=eye-vec3(lampXZ.x,${pendants.height},lampXZ.y);
  float t=clamp(-dot(start.xz,sight.xz)/max(.0001,dot(sight.xz,sight.xz)),0.,1.);
  vec3 p=start+t*sight;
  float drop=-p.y;
  float radius=.32+.34*max(drop,0.);
  float beam=1.-smoothstep(.18,1.,length(p.xz)/radius);
  return beam*smoothstep(-.08,.14,drop)*(1.-smoothstep(0.,5.5,drop));
}
vec3 doorRay(vec3 p){
  return vec3(p.x-4.75,p.y-3.16-(p.x-9.5)*.54,p.z-(p.x-9.5)*.23);
}
vec3 roofRay(vec3 p){
  return vec3(p.x+.59*(p.y-8.43),p.y-4.215,p.z+.25*(p.y-8.43));
}
`

const weathering = /*glsl*/ `
vec3 sight=(vec4(-vViewPosition,0.)*viewMatrix).xyz;
vec3 pos=sight+cameraPosition;
vec3 face=normalize((vec4(vNormal,0.)*viewMatrix).xyz);
#ifdef USE_MAP
  int coat=int(coating+.5);
  bool wood=coat==${f.ply} || coat==${f.logs} || coat==${f.boards} || coat==${f.bark};
  bool tin=coat==${f.roof} || coat==${f.tin} || coat==${f.rust} || coat==${f.paint};
  if(coat==${f.rubber}){
    vec2 st=fract(vMapUv*vec2(6.,4.));
    float tread=step(.17,st.y)*step(st.y,.428);
    float cleat=fract(34.*st.x+abs(st.y-.3)*6.);
    diffuseColor.rgb*=1.-.67*tread*smoothstep(.72,.85,cleat);
    diffuseColor.rgb*=.68+.58*texture2D(wear,pos.xz*2.+pos.y).r;
  }
  if(wood || tin){
    vec2 st=abs(face.y)>.7 ? pos.xz : vec2(pos.x+pos.z,pos.y);
    if(coat==${f.bark}) {
      st=vec2(pos.y*2.9,pos.x+pos.z);
      diffuseColor.rgb*=.48+.55*(1.-abs(face.y));
    }
    vec4 grit=texture2D(wear,st*.35);
    vec4 chips=texture2D(wear,st*1.53);
    float v=fract(vMapUv.y*4.);
    float damp=coat==${f.bark}?0.:(1.-smoothstep(.03,.31,v))*.35+.28*smoothstep(.84,1.,v);
    float stain=.43*grit.r+.32*grit.g+.25*chips.b+damp*.48;
    diffuseColor.rgb*=clamp(1.38-.81*stain-.48*damp+.32*(chips.g-.5),.4,1.35);
    if(wood){
      vec3 silver=vec3(.34,.32,.275)*(.54+chips.g*.7);
      diffuseColor.rgb=mix(diffuseColor.rgb,silver,smoothstep(.52,.85,grit.g*.48+grit.a*.24+chips.b*.28)*.61);
      float moss=smoothstep(.53,.82,stain+.14*(grit.a-.5))*max(0.,-face.z);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.066,.081,.023)*(.4+chips.b),moss*.88);
    }else{
      float corrosion=smoothstep(.61,.81,stain+.13*(chips.g-.5));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.23,.064,.017)*(.31+chips.b),corrosion*.87);
    }
  }
#else
  // Grain across the butt ends, split paint and water-darkened trim.
  vec2 st=abs(face.y)>.7 ? pos.xz : vec2(pos.x+pos.z,pos.y);
  vec4 grain=texture2D(wear,st*1.1);
  diffuseColor.rgb*=.65+.49*grain.g+.24*(grain.b-.5);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.118,.078,.047),smoothstep(.72,.87,grain.a*.54+grain.b*.46)*.62);
#endif
`

const illumination = /*glsl*/ `
float day=1.;
vec3 skyTint=vec3(.48,.65,.86);
#if NUM_HEMI_LIGHTS > 0
  skyTint=hemisphereLights[0].skyColor;
  day=smoothstep(.03,.73,max(skyTint.b,skyTint.r));
#endif
float night=max(afterDark,1.-day);
#ifdef USE_MAP
  if(coat==${f.glass} || coat==${f.curtain} || coat==${f.bayGlass}){
    vec3 ray=normalize(sight), r=reflect(ray,face);
    float fresnel=pow(1.-abs(dot(ray,face)),4.);
    float h=max(0.,r.y);
    vec3 sky=mix(skyTint*.52,skyTint*vec3(.046,.106,.21),1.-exp(-4.*h));
    vec2 uv=r.xz/(.23+h)*.38;
    sky+=skyTint*.18*smoothstep(.44,.67,texture2D(wear,uv).r);
    #if NUM_DIR_LIGHTS > 0
      vec3 sun=(vec4(directionalLights[0].direction,0.)*viewMatrix).xyz;
      sky+=directionalLights[0].color*.46*pow(max(0.,dot(r,sun)),64.);
    #endif
    float ridge=.019+.084*texture2D(wear,r.xz*2.).g+.018*texture2D(wear,r.xz*11.).b;
    sky=mix(vec3(.012,.017,.015)*day,sky,smoothstep(ridge-.011,ridge+.011,r.y));
    vec2 pane=(fract(vMapUv*vec2(6.,4.))-.02)/.96;
    vec2 d=min(pane,1.-pane);
    vec4 film=texture2D(wear,vec2(pos.x+pos.z,pos.y)*1.8);
    float dirty=(1.-smoothstep(.0,.095,min(d.x,d.y)))*(.35+.6*film.g);
    dirty+=.27*smoothstep(.54,.86,film.g*.8+film.a*.2);
    vec3 room=vec3(.009,.012,.014);
    vec2 back=pane+.19*ray.xy+.19*vec2(ray.z,0.);
    if(coat==${f.bayGlass}){
      float truss=step(.455,abs(fract(back.x*2.+back.y)-.5));
      room+=day*vec3(.09,.086,.074)*smoothstep(.28,.92,back.y)*(1.-.76*truss);
    }
    if(coat==${f.curtain}){
      float shelf=step(.24,back.y)*step(back.y,.263);
      float books=step(.265,back.y)*step(back.y,.31+.12*fract(floor(back.x*21.)*.381));
      room+=day*vec3(.032,.021,.013)*(shelf+books*.8);
      float edge=abs(pane.x-.5+.049*(r.x+r.z)+.04*sin(pos.x+pos.z));
      float fold=.65+.25*cos(edge*110.)+.1*sin(edge*188.);
      float cloth=smoothstep(.27,.28,edge+.066*cos(pane.y*6.));
      // Backlight the book silhouettes and let the curtain folds dim the lamp.
      vec2 offset=back-vec2(.61,.66);
      float bulb=.54+.76*exp(-12.*dot(offset,offset));
      float shade=1.-.68*shelf-.49*books;
      room+=vec3(.106,.073,.046)*fold*cloth*day;
      room+=vec3(1.,.51,.19)*night*mix(bulb*shade,fold*.36,cloth)*(.46+.73*pane.y);
    }
    outgoingLight=(room*(1.-fresnel)+sky*(.19+.68*fresnel))*(.84+.24*texture2D(wear,vec2(pos.x+pos.z,pos.y)).g);
    outgoingLight=mix(outgoingLight,vec3(.125,.108,.082)*day,dirty*.72);
    outgoingLight*=.43+.57*smoothstep(0.,.042,min(d.x,d.y));
  }
  if(coat==${f.chrome} || coat==${f.lens}) {
    vec3 r=reflect(normalize(sight),face);
    float shine=smoothstep(-.08,.07,r.y);
    vec3 reflection=mix(vec3(.042,.037,.028)*day,skyTint*.52,shine);
    if(coat==${f.lens}){
      vec2 cell=fract(vMapUv*vec2(6.,4.))-.5;
      reflection+=skyTint*(.13+.52*max(0.,1.-2.3*length(cell)))*(.72+.28*cos(cell.x*82.));
    }
    outgoingLight=.39*outgoingLight+reflection*(.6+.37*texture2D(wear,pos.xy*2.).b);
  }
  if(coat==${f.diffuser}) outgoingLight=skyTint*1.6;
  if(coat==${f.lamp}) outgoingLight=mix(vec3(1.32,1.16,.92),vec3(4.3,2.73,1.29),night);
#endif
vec3 bay=pos-bayOrigin;
if(all(lessThan(abs(bay-vec3(0.,4.6,0.)),vec3(9.46,4.61,11.4)))){
  vec3 eye=cameraPosition-bayOrigin;
  float len=length(sight);
  vec3 top=roofRay(bay), from=roofRay(eye);
  vec3 gate=doorRay(bay);
  float dust=shaft(doorRay(eye),gate,vec3(4.75,3.14,2.27),len)*.006;
  float pool=(1.-smoothstep(1.87,2.8,abs(gate.z)))*smoothstep(-1.,7.,bay.x);
  for(int i=-1;i<=1;i+=2){
    vec3 offset=vec3(4.155*float(i),0.,-3.3);
    dust+=shaft(from-offset,top-offset,vec3(.96,4.215,1.34),len)*.012;
    vec2 d=abs((top-offset).xz);
    pool+=(1.-smoothstep(.82,1.25,d.x))*(1.-smoothstep(1.13,1.61,d.y));
  }
  // The nearest pendant lights the surface. Any of the six can lie
  // between it and the camera, including when looking across the bay.
  const float pitch=${pendants.pitch}, row=${pendants.row};
  vec2 delta=vec2(bay.x-pitch*clamp(round(bay.x/pitch),-1.,1.),abs(bay.z)-row);
  if(night>.001){
    float haze=0.;
    for(int i=-1;i<=1;i++){
      haze+=pendantGlow(eye,sight,vec2(pitch*float(i),row));
      haze+=pendantGlow(eye,sight,vec2(pitch*float(i),-row));
    }
    outgoingLight+=night*vec3(.074,.044,.019)*haze*smoothstep(0.,1.,len);
    // Warm bounce reaches the wall stations beyond the direct pools.
    outgoingLight+=night*vec3(.46,.29,.15)*diffuseColor.rgb*(1.-smoothstep(1.8,5.6,bay.y));
  }
  float lamp=max(0.,1.-dot(delta,delta)*.073);
  float spill=(1.-smoothstep(5.,6.,bay.y))*lamp*lamp;
  if(bay.y<.1){
    // Wheel grime, pooled oil and worn concrete around the work stations.
    vec4 oil=texture2D(wear,bay.xz*.27);
    vec4 grit=texture2D(wear,bay.xz*1.83);
    float tire=1.-smoothstep(.055,.22,abs(abs(bay.z-.22*sin(bay.x*.51))-.85));
    float scuff=.49*smoothstep(.57,.79,.53*oil.a+.21*grit.b+.26*oil.r)+tire*.39*grit.g;
    diffuseColor.rgb*=.71+.52*grit.b-scuff;
    outgoingLight*=1.-scuff;
  }
  outgoingLight+=diffuseColor.rgb*(vec3(.95,.61,.29)*spill+vec3(.78,.89,1.)*pool*day);
  outgoingLight+=vec3(.79,.86,.92)*dust*day;
}
`
