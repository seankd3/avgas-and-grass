import * as T from 'three'
import { random, smooth, strips } from '../land'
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

// Use the sky dome's solar elevation. The directional light switches to
// the moon at night, and cloud cover alone must never switch on a lamp.
export function lighting(
  scene: T.Scene,
  material: T.MeshStandardMaterial,
  trim: T.MeshStandardMaterial,
  field: T.Texture,
) {
  const dark = { value: 0 }
  const sky = scene.children.find((o): o is T.Mesh<T.BufferGeometry, T.ShaderMaterial> =>
    o instanceof T.Mesh && o.material instanceof T.ShaderMaterial && o.material.defines.WX_SKY === 1,
  )
  const solar = sky?.material.uniforms.wxSun
  let porch: T.PointLight | undefined
  const bulbs: T.Mesh<T.SphereGeometry, T.MeshStandardMaterial>[] = []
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
  if(coat==${f.tin}) roughnessFactor=mix(roughnessFactor,.91,oxide);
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
  function update() {
    // The office can be hot-swapped independently of the landscape.
    if (!porch?.parent?.parent) {
      const office = scene.children.find((c) => c.name === 'career-office')
      porch = office?.children.find((o): o is T.PointLight => o instanceof T.PointLight)
      bulbs.length = 0
      for (const o of office?.children ?? [])
        if (o instanceof T.Mesh && o.geometry instanceof T.SphereGeometry &&
            o.material instanceof T.MeshStandardMaterial && o.material.emissive.getHex() !== 0)
          bulbs.push(o)
    }
    // Without a sky clock, follow the career switch. Otherwise fade the
    // existing porch light and both physical bulbs along with the village.
    dark.value = solar ? smooth(0.14, -0.075, solar.value.y) : smooth(0, 7, porch?.intensity ?? 0)
    if (solar && porch) {
      porch.intensity = 7 * dark.value
      porch.visible = dark.value > 0
      for (const bulb of bulbs)
        bulb.material.emissiveIntensity = (bulb.position.equals(porch.position) ? 3 : 2) * dark.value
    }
  }
  return Object.assign(update, { afterDark: dark })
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
  float oxide=0.;
  bool wood=coat==${f.ply} || coat==${f.logs} || coat==${f.boards} || coat==${f.porch} || coat==${f.bark};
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
    if(coat==${f.tin}) damp*=1.-abs(face.y);
    // Fine vertical tracks run farther down from leaking seams. Wet
    // timber darkens and greens where splashback reaches the bottom course.
    float run=smoothstep(.55,.81,grit.g+.13*(chips.g-.5));
    float drip=run*smoothstep(.54,.98,v)*max(0.,1.-abs(face.y));
    float foot=(1.-smoothstep(.04,.22,v)) * smoothstep(.37,.76,grit.a);
    float stain=.43*grit.r+.32*grit.g+.25*chips.b+damp*.48;
    if(coat!=${f.bark}) stain+=.24*drip+.11*foot;
    diffuseColor.rgb*=clamp(1.38-.81*stain-.48*damp+.32*(chips.g-.5),.4,1.35);
    if(wood){
      vec3 silver=vec3(.34,.32,.275)*(.54+chips.g*.7);
      diffuseColor.rgb=mix(diffuseColor.rgb,silver,smoothstep(.52,.85,grit.g*.48+grit.a*.24+chips.b*.28)*.61);
      float moss=smoothstep(.53,.82,stain+.14*(grit.a-.5))*max(0.,-face.z);
      if(coat!=${f.bark}) moss=max(moss,.52*foot);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.066,.081,.023)*(.4+chips.b),moss*.88);
    }else{
      float corrosion=smoothstep(.61,.81,stain+.13*(chips.g-.5));
      if(coat==${f.tin} || coat==${f.paint}){
        // Decades of sun chalk the enamel in long, uneven drifts.
        float chalk=smoothstep(.34,.74,.6*grit.b+.4*grit.r)*(1.-damp);
        float lum=dot(diffuseColor.rgb,vec3(.3,.59,.11));
        diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(lum),diffuseColor.rgb,.72)*1.42+.012,chalk*.85);
      }
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.23,.064,.017)*(.31+chips.b),corrosion*.87);
      if(coat==${f.tin} && abs(face.y)<.3){
        // Washer centres in the baked 512px sheet: (24,24), repeated
        // every two ribs and six times down the wall. Rust runs below a
        // few bad seals, thinning and breaking up as it drains.
        vec2 sheet=vec2(fract(vMapUv.x*6.),1.-v);
        vec2 fastener=(sheet-24./512.)*vec2(16.,6.);
        float down=fract(fastener.y);
        float offset=abs(fract(fastener.x+.5)-.5);
        float bleed=(1.-smoothstep(.012,.105,offset))*smoothstep(.012,.074,down)
                     *(1.-smoothstep(.08,.83,down));
        float gritMask=smoothstep(.39,.68,.67*grit.g+.33*chips.b);
        float splash=(1.-smoothstep(.04,.23,v))*smoothstep(.34,.68,grit.a+.26*(chips.b-.5));
        oxide=clamp(.55*corrosion+.88*bleed*gritMask+.7*splash,0.,1.);
        oxide*=1.-smoothstep(14.,42.,length(sight));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.131,.042,.016)*(.42+chips.b),oxide);
      }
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
float night=afterDark;
#ifdef USE_MAP
  if(coat==${f.glass} || coat==${f.curtain} || coat==${f.bayGlass}){
    vec3 ray=normalize(sight), r=reflect(ray,face);
    // Hand-set panes never sit quite flat. Each one tips its reflection.
    vec2 lay=texture2D(wear,vec2(pos.x+pos.z,pos.y)*.23).rg-.5;
    r=normalize(r+vec3(lay.x,lay.y*.6,-lay.x)*.13);
    float fresnel=pow(1.-abs(dot(ray,face)),4.);
    float h=max(0.,r.y);
    vec3 sky=mix(skyTint*.52,skyTint*vec3(.046,.106,.21),1.-exp(-4.*h));
    vec2 uv=r.xz/(.23+h)*.38;
    sky+=skyTint*.18*smoothstep(.44,.67,texture2D(wear,uv).r);
    #ifdef WX_SKY_TABLE
      // Mirror the sky that is actually overhead, at its real brightness.
      sky=skyScatter(normalize(vec3(r.x,max(r.y,.015),r.z)))*gain;
      sky=mix(sky,skyTint*.62,(.25+.5*wxDeck.z)*smoothstep(.40,.62,texture2D(wear,uv*.6).r));
    #endif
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
    // Project the sightline along the actual pane tangent. Opposite
    // elevations have opposite parallax, even on rotated strips.
    vec2 view=vec2(dot(ray.xz,vec2(face.z,-face.x)),ray.y);
    vec2 back=pane+.21*view;
    if(coat==${f.bayGlass}){
      float truss=step(.455,abs(fract(back.x*2.+back.y)-.5));
      float reflector=1.-smoothstep(.04,.43,length((back-vec2(.48,.61))*vec2(1.,1.6)));
      room+=(day*vec3(.09,.086,.074)*smoothstep(.28,.92,back.y)
            +night*vec3(.62,.32,.12)*(.26+.74*reflector))*(1.-.76*truss);
    }
    if(coat==${f.curtain}){
      float shelf=step(.24,back.y)*step(back.y,.263);
      float books=step(.265,back.y)*step(back.y,.31+.12*fract(floor(back.x*21.)*.381));
      room+=day*vec3(.032,.021,.013)*(shelf+books*.8);
      // A different draw of the curtains and lamp position in each room.
      float shift=0.;
      #ifdef USE_COLOR
        shift=.5-vColor.r;
      #endif
      float edge=abs(pane.x-.5+.055*view.x+.19*shift);
      float fold=.65+.25*cos(edge*110.)+.1*sin(edge*188.);
      float cloth=smoothstep(.27,.28,edge+.066*cos(pane.y*6.));
      // Backlight the book silhouettes and let the curtain folds dim the lamp.
      vec2 offset=back-vec2(.5+.54*shift,.66);
      float bulb=.54+.76*exp(-12.*dot(offset,offset));
      float stile=min(abs(back.x-.5),abs(back.y-.68));
      float shade=(1.-.68*shelf-.49*books)*(.61+.39*smoothstep(.008,.041,stile));
      room+=vec3(.106,.073,.046)*fold*cloth*day;
      room+=vec3(1.,.49,.16)*night*mix(bulb*shade,fold*.38,cloth)*(.54+.69*pane.y)*(.92+shift);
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
  if(coat==${f.lamp}) outgoingLight+=vec3(3.1,1.83,.82)*night;
  if(coat==${f.porch}){
    float across=abs(fract(vMapUv.y*4.)-.5);
    outgoingLight+=night*vec3(1.17,.56,.18)*diffuseColor.rgb*(.42+.58*max(0.,face.y))
                  *(1.-smoothstep(.12,.5,across));
  }
#endif
vec3 bay=pos-bayOrigin;
if(abs(face.y)<.5 && bay.y>-.2 && bay.y<12. && all(lessThan(abs(bay.xz),vec2(16.,20.)))){
  // Sunlit gravel throws warm light up the walls outside. The last hand's
  // width above the ground and the strip under the eaves stay dark.
  bool outside=any(greaterThan(abs(bay.xz),vec2(9.3,11.2)));
  float foot=1.-.55*exp(-max(0.,bay.y)*3.2);
  if(outside){
    outgoingLight+=diffuseColor.rgb*skyTint*day*vec3(.62,.50,.36)*exp(-max(0.,bay.y)*.42);
    foot*=1.-.42*smoothstep(4.9,6.3,bay.y)*step(9.3,abs(bay.z))*step(abs(bay.x),9.6);
  }
  outgoingLight*=foot;
}
if(all(lessThan(abs(bay-vec3(0.,4.6,0.)),vec3(9.46,4.61,11.4)))){
  vec3 eye=cameraPosition-bayOrigin;
  float len=length(sight);
  vec3 top=roofRay(bay), from=roofRay(eye);
  vec3 gate=doorRay(bay);
  // Cool indirect skylight gives way to a low amber beam at sunset.
  float golden=4.*night*(1.-night);
  vec3 sunlight=mix(vec3(.79,.86,.92),vec3(1.,.58,.24),golden)*day*(1.-night);
  float dust=shaft(doorRay(eye),gate,vec3(4.75,3.14,2.27),len)*.006;
  float pool=(1.-smoothstep(1.87,2.8,abs(gate.z)))*smoothstep(-1.,7.,bay.x);
  for(int i=-1;i<=1;i+=2){
    vec3 offset=vec3(4.155*float(i),0.,-3.3);
    // A soft penumbra around the two panes, split by the centre rail.
    dust+=shaft(from-offset,top-offset,vec3(1.08,4.215,1.45),len)*.005;
    dust+=shaft(from-offset,top-offset,vec3(.88,4.215,1.23),len)*.012;
    dust-=shaft(from-offset,top-offset,vec3(.045,4.215,1.31),len)*.009;
    vec2 d=abs((top-offset).xz);
    pool+=(.45+.55*smoothstep(.02,.12,d.x))*(1.-smoothstep(.82,1.25,d.x))*(1.-smoothstep(1.13,1.61,d.y));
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
    outgoingLight+=night*vec3(.094,.051,.018)*min(haze,1.15)*smoothstep(0.,1.,len);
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
  outgoingLight+=diffuseColor.rgb*(vec3(.95,.61,.29)*spill*night+sunlight*pool);
  outgoingLight+=sunlight*clamp(dust*(1.+golden*.45),0.,.15);
}
`
