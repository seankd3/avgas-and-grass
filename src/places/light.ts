import * as T from 'three'
import { random, smooth, strips } from '../land'
import { hangarBay, pendants } from './hangar'
import { bulb, clearPanes, groundMarks, lampPools, type Marks } from './marks'
import { finish as f } from './materials'
import { mirrorLib } from './mirror'
import { lampSpan } from './yard'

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
  const marks: Marks = { ground: groundMarks(field), pools: lampPools(dark) }
  material.userData.panes = clearPanes(field)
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
      // Far from home a float steps by most of a centimetre. Grain is laid out from
      // the middle of its own mesh, so it neither blurs nor swims.
      shader.vertexShader = (m === material ? 'attribute float finishId; attribute vec4 lamp; varying float coating; varying vec4 lampAt;\n' : '') + 'varying vec3 laidAt, laidUp, along;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
 ${m === material ? 'coating=finishId; lampAt=lamp;' : ''}
 laidAt=transformed; laidUp=normal; along=vec3(transformed.xy,0.);
 #ifdef USE_INSTANCING
   // Grain runs the long way of each stick, and each is cut from another log.
   vec3 size=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz)), on=transformed*size;
   vec3 dealt=fract(instanceMatrix[3].xyz*vec3(.37,.71,.53)+instanceMatrix[3].zxy*.19)*9.;
   bvec3 most=bvec3(size.x>=size.y && size.x>=size.z,size.y>size.x && size.y>=size.z,size.z>size.x && size.z>size.y);
   along=most.x ? vec3(on.x,abs(normal.y)>.5 ? on.z : on.y,abs(normal.x)) : most.y ? vec3(on.y,abs(normal.x)>.5 ? on.z : on.x,abs(normal.y)) : vec3(on.z,abs(normal.x)>.5 ? on.y : on.x,abs(normal.z));
   if(along.z>.5) along.x=most.x ? on.y : on.x;
   along.xy+=dealt.xy+.61*abs(normal.zx);
   laidAt=(instanceMatrix*vec4(transformed,1.)).xyz;
   laidUp=mat3(instanceMatrix)*(normal/vec3(dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz),dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz)));
 #endif`)
      // Depth steps by half a metre 2 km off, so a pane would flicker through the wall it hangs on.
      // Panes, and less so their frames, come toward the eye along the line of sight.
      if (m === material) shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
 float proud=finishId==${f.glass}. || finishId==${f.curtain}. ? 2. : finishId==${f.frame}. ? 1. : 0.;
 if(proud>0.){
   float away=length(mvPosition.xyz);
   gl_Position=projectionMatrix*vec4(mvPosition.xyz*(1.-min(1.25,away*away*.00000025)*proud/max(away,1.)),1.);
 }`)
      shader.fragmentShader =
        declarations +
        shader.fragmentShader
          .replace('#include <color_fragment>', '#include <color_fragment>\n' + weathering)
          .replace(
            '#include <roughnessmap_fragment>',
            `#include <roughnessmap_fragment>
#ifdef USE_MAP
  if(dull>0.) roughnessFactor=dull;
  if(coat==${f.tin} || coat==${f.roof}) roughnessFactor=mix(roughnessFactor,.91,oxide);
  if(coat>=${f.drum} && coat<=${f.lid}){
    roughnessFactor=clamp(roughnessFactor*(.76+.48*texture2D(wear,pos.xz*2.+pos.y).b),.2,.96);
  }
#endif`,
          )
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef USE_MAP
  if(coat==${f.spoil} || coat==${f.rock}) normal=normalize(normal+(viewMatrix*vec4(stoneLean,0.)).xyz);
  if(coat==${f.muddy}) normal=normalize(mix(normal,normalize(vNormal),.6));
  if(coat==${f.beam} || coat==${f.net}) normal=normalize(vNormal);
#endif`)
          .replace('#include <opaque_fragment>', illumination + '\n#include <opaque_fragment>')
    }
  }
  function releaseField() {
    material.removeEventListener('dispose', releaseField)
    field.dispose()
    marks.ground.dispose()
    marks.pools.dispose()
    material.userData.panes.dispose()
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
    marks.pools.visible = dark.value > 0
    if (solar && porch) {
      porch.intensity = 7 * dark.value
      porch.visible = dark.value > 0
      for (const bulb of bulbs)
        bulb.material.emissiveIntensity = (bulb.position.equals(porch.position) ? 3 : 2) * dark.value
    }
  }
  return Object.assign(update, { afterDark: dark, marks })
}

const declarations = /*glsl*/ `
uniform sampler2D wear;
uniform float afterDark;
uniform vec3 bayOrigin;
varying vec3 laidAt, laidUp, along;
${mirrorLib}
// How each loose stone lies, set where the coat is painted.
vec3 stoneLean=vec3(0.);
// Metres along and up a flat wall, or across and down a roof, whichever way the house stands.
vec2 onSheet(vec3 p,vec3 n){
  vec2 run=n.xz/max(.0001,length(n.xz));
  if(length(n.xz)<.02) return p.xz;
  return vec2(dot(p.xz,vec2(-run.y,run.x)),abs(n.y)>.35 ? dot(p.xz,run) : p.y);
}
#ifdef USE_MAP
  varying float coating;
  varying vec4 lampAt;
  uint lumpHash(ivec2 cell){
    uvec2 q=uvec2(cell);
    uint h=(q.x*1597334677u)^(q.y*3812015801u);
    h=(h^(h>>15u))*2246822519u;
    return h^(h>>13u);
  }
  // Broken stones packed together: the lean of the one here, its tone, and how near its edge.
  vec4 lumps(vec2 p){
    ivec2 cell=ivec2(floor(p));
    vec2 f=fract(p);
    float near=9.,next=9.;
    vec2 to=vec2(0.);
    uint one=0u;
    for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
      uint h=lumpHash(cell+ivec2(i,j));
      vec2 d=vec2(i,j)+.08+.84*vec2(h&65535u,h>>16u)/65535.-f;
      float far=max(abs(d.x+.3*d.y),abs(d.y-.35*d.x))+.35*length(d);
      if(far<near){ next=near; near=far; one=h; to=d; }else next=min(next,far);
    }
    one=(one^(one>>13u))*2246822519u;
    return vec4(.8*(vec2(one&1023u,(one>>10u)&1023u)/1023.-.5)-1.1*to,float(one>>24u)/255.,next-near);
  }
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
  bool clad=coat==${f.clad};
  if(clad) coat=${f.tin};
  bool dope=coat==${f.dope};
  if(dope) coat=${f.body};
  float oxide=0., mossy=0., dull=0.;
  // Rot and moss belong to the wet coast and the forest, not to the far north.
  float mild=smoothstep(-175000.,-60000.,pos.z);
  float farOff=length(sight);
  bool painted=coat>=${f.lap} && coat<=${f.battenOld};
  bool sheeted=coat==${f.ply} || coat==${f.logs} || coat==${f.boards} || coat==${f.porch} || clad;
  bool wood=coat==${f.ply} || coat==${f.logs} || coat==${f.boards} || coat==${f.porch} || coat==${f.bark};
  bool tin=coat==${f.tin} || coat==${f.rust} || coat==${f.paint} || coat==${f.frame};
  if(coat==${f.beam}){
    // Heavy sawn timber: long grain, checks that open along it, and the silver of many winters.
    bool sawn=vMapUv.x>60.;
    vec2 st=vMapUv;
    vec4 fine=texture2D(wear,vec2(st.y*3.1,st.x*.37)), slow=texture2D(wear,vec2(st.y*.9,st.x*.21)+.4);
    float close=1.-smoothstep(6.,22.,farOff);
    #ifdef USE_COLOR
      diffuseColor.rgb=vColor.rgb*.8;
    #endif
    float grain=sawn ? texture2D(wear,st*5.).b : fine.g;
    diffuseColor.rgb*=.72+.5*slow.g+.55*close*(grain-.5)+.12*(slow.b-.5);
    if(!sawn) diffuseColor.rgb*=1.-.62*close*smoothstep(.70,.79,fine.g+.1*(slow.r-.5));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.30,.285,.25)*(.6+.8*fine.g),(sawn ? .1 : .42)*smoothstep(.35,.7,slow.a+.25*max(0.,face.y)));
    diffuseColor.rgb*=sawn ? .72 : 1.;
    dull=.9;
  }
  if(coat==${f.net}){
    // Diamond web a hand across. Under the top layer it is all shade, and at the thin rim one sees through it.
    vec2 st=laidAt.xz*21.+vec2(laidAt.y*18.,laidAt.y*-13.)+1.3*(texture2D(wear,laidAt.xz*.31).ra-.5)*4.;
    vec2 cell=abs(fract(vec2(st.x+st.y,st.x-st.y)*.5)-.5), wide=fwidth(st)*.7;
    float blurred=smoothstep(.25,.75,max(wide.x,wide.y));
    float cord=smoothstep(.10+wide.x,.03,min(cell.x,cell.y)), knot=smoothstep(.2,.1,max(cell.x,cell.y));
    vec2 st2=st*1.07+vec2(2.3,.7)+laidAt.y*5.;
    vec2 under=abs(fract(vec2(st2.x-st2.y*.8,st2.x*.7+st2.y)*.5)-.5);
    float lower=smoothstep(.13+wide.x,.04,min(under.x,under.y));
    float thick=fract(vMapUv.y*4.);
    if(thick<.42 && max(cord,step(.16,thick)*lower)<.3*(1.-blurred)) discard;
    float web=mix(max(cord,.5*lower),.42,blurred);
    vec4 heap=texture2D(wear,laidAt.xz*.9+laidAt.y);
    diffuseColor.rgb*=(.16+1.05*web+.25*knot*cord)*(.7+.6*heap.r);
    dull=.95;
  }
  if(coat==${f.rubber}){
    vec2 st=fract(vMapUv*vec2(6.,4.));
    float tread=step(.17,st.y)*step(st.y,.428);
    float cleat=fract(34.*st.x+abs(st.y-.3)*6.);
    diffuseColor.rgb*=1.-.67*tread*smoothstep(.72,.85,cleat);
    diffuseColor.rgb*=.68+.58*texture2D(wear,pos.xz*2.+pos.y).r;
  }
  if(painted){
    vec2 st=onSheet(laidAt,laidUp);
    float old=coat==${f.lapOld} || coat==${f.battenOld} ? 1. : 0.;
    bool across=coat==${f.lap} || coat==${f.lapOld};
    float v=fract(vMapUv.y*4.);
    vec4 grit=texture2D(wear,st*.35);
    vec4 chips=texture2D(wear,st*1.53);
    // Brush marks and grain at the length of an arm. They average out within a few metres.
    vec4 fine=mix(vec4(.5),texture2D(wear,(across ? st.yx : st)*vec2(3.7,.43)+.09*chips.rb),1.-smoothstep(5.,16.,farOff));
    float foot=1.-smoothstep(.02,.2,v), eave=smoothstep(.8,1.,v);
    vec3 paint=diffuseColor.rgb;
    float near=1.-smoothstep(3.,9.,farOff);
    #ifdef USE_COLOR
      // The atlas holds half a centimetre to a texel. Close by, cut its soft joints and nails crisp.
      float line=diffuseColor.g/max(.004,vColor.g);
      paint=mix(paint,vColor.rgb*mix(.09,.7,smoothstep(.2,.4,line)),near*.85);
    #endif
    vec4 speck=mix(vec4(.5),texture2D(wear,st*3.3+.11*chips.ag),near);
    paint*=.93+.26*(grit.r-.5)+.5*(fine.g-.5)+.16*(chips.b-.5)+.3*(speck.b-.5);
    // Sun chalks old paint. Rain runs below the sills and splashes mud up the lowest boards.
    float tone=dot(paint,vec3(.3,.59,.11));
    paint=mix(paint,mix(vec3(tone),paint,.7)*1.1+.01,old*smoothstep(.4,.72,grit.b));
    paint*=1.-(.1+.2*old)*smoothstep(.56,.8,grit.g+.13*(chips.g-.5))*smoothstep(.1,.5,v);
    paint=mix(paint,paint*vec3(.55,.47,.38),foot*(.3+.35*old)*smoothstep(.3,.68,grit.a));
    paint*=1.-.14*eave;
    // Flakes let go along the boards, first where water sits.
    float hold=.5*chips.a+.27*fine.b+.23*grit.a+.09*foot+.07*eave+.1*(speck.b-.5);
    float peel=smoothstep(0.,.035,hold-mix(.79,.585,old));
    vec3 bare=vec3(.33,.295,.24)*(.55+.95*fine.g)*(.8+.4*chips.r);
    paint*=1.-.3*smoothstep(-.035,0.,hold-mix(.79,.585,old))*(1.-peel);
    diffuseColor.rgb=mix(paint,bare*(diffuseColor.rgb/max(.12,max(diffuseColor.r,max(diffuseColor.g,diffuseColor.b)))*.25+.75),peel);
    float algae=mild*(.35+.65*max(0.,-face.z))*foot*smoothstep(.45,.75,chips.r*.5+grit.b*.5);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.075,.092,.03),algae*(.3+.4*old));
  }
  if(coat==${f.roof} || coat==${f.shake}){
    vec2 st=onSheet(laidAt,laidUp);
    vec2 sheet=fract(vMapUv*vec2(6.,4.));
    vec4 grit=texture2D(wear,st*.35);
    vec4 chips=texture2D(wear,st*1.53);
    float up=max(0.,face.y), shaded=.45+.55*smoothstep(.12,-.25,face.z);
    if(coat==${f.shake}){
      // Courses of split cedar, each shake its own width of light and dark.
      vec2 at=sheet*vec2(23.,46.);
      float course=floor(at.x);
      at.y+=.37*course+.4*sin(course*2.7);
      vec2 cell=fract(at);
      float each=fract(sin(dot(vec2(course,floor(at.y)),vec2(12.9898,78.233)))*437.585);
      vec2 width=fwidth(sheet*vec2(23.,46.));
      float crisp=1.-smoothstep(.25,.8,max(width.x,width.y));
      float butt=smoothstep(.02,.2,cell.x), gap=smoothstep(.0,.07,min(cell.y,1.-cell.y));
      diffuseColor.rgb*=mix(.8,(.62+.6*each)*mix(.42,1.,butt)*mix(.5,1.,gap),crisp);
      diffuseColor.rgb*=.8+.4*chips.g;
      mossy=mild*shaded*smoothstep(.36,.62,.5*grit.a+.3*grit.b+.2*chips.r+.1*(1.-butt)*crisp);
    }else{
      diffuseColor.rgb*=.94+.24*(grit.r-.5)+.16*(chips.b-.5);
      // Rust starts at the cut edge over the eave and under old screws.
      float cut=1.-smoothstep(.0,.16,sheet.x);
      oxide=up*smoothstep(.6,.78,.45*grit.g+.35*grit.a+.2*chips.b+.13*cut);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.27,.092,.03)*(.45+chips.b),.85*oxide);
      mossy=.75*mild*shaded*smoothstep(.6,.76,.6*grit.a+.4*chips.r+.12*cut);
    }
    mossy*=smoothstep(.3,.7,up);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.085,.105,.026)*(.45+1.1*chips.b),mossy);
  }
  if(coat==${f.spoil}){
    vec2 st=laidAt.xz;
    float texel=length(fwidth(st));
    vec4 broad=texture2D(wear,st*.11), grit=texture2D(wear,st*.9), grain=texture2D(wear,st*5.3);
    float seenBig=1.-smoothstep(.25,.8,texel*4.3), seenSmall=1.-smoothstep(.25,.8,texel*13.), seenTiny=1.-smoothstep(.2,.7,texel*36.);
    vec4 none=vec4(0.,0.,.5,.5);
    vec4 big=seenBig>0. ? lumps(st*4.3) : none, small=seenSmall>0. ? lumps(st*13.+7.) : none, tiny=seenTiny>0. ? lumps(st*36.+3.) : none;
    // Fines fill between the blocks in drifts, and the big stuff rolls to the foot.
    float blocks=smoothstep(.0,.06,big.w)*step(.7-.3*broad.r-.12*(1.-smoothstep(0.,2.5,laidAt.y)),big.z*.6)*seenBig;
    vec4 one=mix(small,big,blocks);
    float seen=mix(seenSmall*smoothstep(.3,.6,broad.b+.3*(grit.r-.5)),seenBig,blocks);
    stoneLean=vec3(one.x,0.,one.y)*2.4*seen+vec3(tiny.x,0.,tiny.y)*.5*seenTiny+vec3(grain.r-.5,0.,grain.a-.5)*1.1*seenTiny;
    diffuseColor.rgb*=(.82+.36*one.z)*mix(.86,mix(.42,1.04,smoothstep(.0,.3,one.w)),seen)*(1.+seenTiny*(.14*(tiny.z-.5)+.9*(grain.b-.5)));
    diffuseColor.rgb*=.86+.4*(grit.b-.5)+.3*broad.a;
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.21,.105,.05)*(.5+one.z),.55*smoothstep(.56,.72,broad.g+.2*(one.z-.5)));
  }
  if(coat==${f.rock}){
    vec2 st=abs(laidUp.y)>.6 ? laidAt.xz : vec2(laidAt.x+laidAt.z,laidAt.y);
    vec4 broad=texture2D(wear,st*.8), grain=texture2D(wear,st*4.1);
    float seen=1.-smoothstep(6.,22.,farOff);
    stoneLean=seen*(vec3(broad.r-.5,broad.b-.5,broad.a-.5)*.9+vec3(grain.r-.5,grain.b-.5,grain.a-.5)*1.1);
    diffuseColor.rgb*=.95+.5*(broad.r-.5)+seen*.9*(grain.b-.5);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.2,.11,.055),.5*smoothstep(.55,.72,broad.a));
  }
  if(coat==${f.body} || coat==${f.muddy} || coat==${f.alloy}){
    vec2 st=abs(face.y)>.7 ? laidAt.xz : vec2(laidAt.x+laidAt.z,laidAt.y);
    vec4 grit=texture2D(wear,st*.47), chips=texture2D(wear,st*2.1), fine=texture2D(wear,st*7.3+.2*chips.rg);
    float close=1.-smoothstep(6.,20.,farOff), v=fract(vMapUv.y*4.);
    float lum=dot(diffuseColor.rgb,vec3(.3,.59,.11));
    if(coat==${f.alloy}){
      // Skins lap with a line of rivets, dull with oxide and stained below the laps.
      vec2 sheet=fract(vMapUv*vec2(6.,4.))*vec2(7.,4.), lap=abs(fract(sheet)-.5), wide=fwidth(sheet);
      float line=max(smoothstep(.485-wide.x,.495,lap.x),smoothstep(.485-wide.y,.495,lap.y))*(1.-smoothstep(.1,.35,max(wide.x,wide.y)));
      diffuseColor.rgb*=(.9+.4*(grit.r-.5)+.22*(chips.g-.5)+.16*close*(fine.b-.5))*(1.-.24*line);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.12,.105,.08),.45*smoothstep(.55,.8,grit.a+.2*(chips.g-.5)));
      dull=.42+.4*grit.g;
    }else{
      // Sun takes the red and the shine out of whatever faces up. Chips go to primer, then rust.
      float up=max(0.,face.y);
      diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(lum),diffuseColor.rgb,.72)*1.18+.012,smoothstep(.35,.75,grit.b)*(.3+.6*up));
      diffuseColor.rgb*=.95+.16*(grit.r-.5)+.08*close*(fine.b-.5);
      float worn=.42*grit.a+.3*chips.a+.28*mix(.5,fine.b,close);
      float chip=smoothstep(.665,.69,worn), rim=smoothstep(.62,.665,worn);
      diffuseColor.rgb=mix(diffuseColor.rgb*(1.-.25*rim),dope ? diffuseColor.rgb*.86+.02 : vec3(.2,.085,.035)*(.5+chips.b),chip);
      dull=min(.95,.36+.2*grit.b+.5*chip);
    }
    if(coat==${f.muddy}){
      // Thick and wet along the sill, then thrown spots that thin out up the panel, streaked by the last rain.
      float height=v+.14*(grit.g-.5)+.1*(chips.r-.5);
      float cake=smoothstep(.0,.1,.3-height+.16*(chips.b-.5));
      float thrown=smoothstep(.0,.05,.47*chips.a+.53*mix(.5,fine.a,close)-(.36+.62*height));
      float film=.5*(1.-smoothstep(.1,.75,height))*(.5+grit.r);
      vec3 mudTone=mix(vec3(.105,.078,.052),vec3(.225,.182,.132),smoothstep(.12,.5,height+.3*(grit.b-.5)));
      float laid=max(max(cake,.9*thrown*(1.-smoothstep(.5,.8,height))),film);
      diffuseColor.rgb=mix(diffuseColor.rgb,mudTone*(.75+.5*chips.b+.3*close*(fine.b-.5)),laid);
      dull=mix(dull,.93,laid);
    }
  }
  if(wood || tin){
    vec2 st=sheeted ? onSheet(laidAt,laidUp) : abs(face.y)>.7 ? laidAt.xz : vec2(laidAt.x+laidAt.z,laidAt.y);
    if(coat==${f.bark}) {
      st=vec2(laidAt.y*2.9,laidAt.x+laidAt.z);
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
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.066,.081,.023)*(.4+chips.b),moss*.88*(.25+.75*mild));
      // Checks and raised grain, seen only from close by.
      float close=1.-smoothstep(4.,13.,farOff);
      if(close>0.){
        bool level=coat==${f.logs} || coat==${f.boards} || coat==${f.porch};
        float grain=texture2D(wear,(level ? st.yx : st)*vec2(3.9,.41)+.09*chips.rb).g;
        diffuseColor.rgb*=1.+close*(1.15*(grain-.5)-.35*smoothstep(.62,.78,grain));
      }
    }else{
      float corrosion=smoothstep(.61,.81,stain+.13*(chips.g-.5));
      if(coat==${f.tin} || coat==${f.paint} || coat==${f.frame}){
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
  vec4 grain=texture2D(wear,vec2(along.y*1.9,along.x*.33)), streak=texture2D(wear,vec2(along.y*5.7,along.x*.61)+.3);
  float nearBy=1.-smoothstep(5.,18.,length(sight));
  diffuseColor.rgb*=.65+.49*grain.g+.24*(grain.b-.5)+nearBy*(1.-.7*along.z)*(.42*(streak.g-.5)-.3*smoothstep(.68,.8,streak.g));
  diffuseColor.rgb*=1.-.22*along.z;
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
    vec2 pane=(fract(vMapUv*vec2(6.,4.))-.02)/.96;
    // Each light of a hand-glazed window sits a hair off true, and old glass waves a little. Car glass does neither.
    float light=step(.5,pane.x)*11.+step(.68,pane.y)*17.;
    #ifdef USE_COLOR
      light+=floor(vColor.r*255.+.5);
    #endif
    vec2 tip=fract(sin(vec2(light,light+4.7))*vec2(437.58,227.13))-.5, lay=texture2D(wear,vec2(pos.x+pos.z,pos.y)*.045).ra-.5;
    tip=coat==${f.glass} ? .02*lay : .016*tip+.012*lay;
    r=normalize(r+vec3(tip.x,tip.y,-tip.x));
    float fresnel=pow(1.-abs(dot(ray,face)),4.);
    vec3 sky=mirrored(pos,r);
    #if NUM_DIR_LIGHTS > 0
      vec3 sun=(vec4(directionalLights[0].direction,0.)*viewMatrix).xyz;
      sky+=directionalLights[0].color*.46*pow(max(0.,dot(r,sun)),64.);
    #endif
    vec2 d=min(pane,1.-pane);
    vec4 film=texture2D(wear,vec2(pos.x+pos.z,pos.y)*1.8);
    if(coat==${f.glass}) film.g=film.b;
    float dirty=(1.-smoothstep(.0,.095,min(d.x,d.y)))*(.35+.6*film.g);
    dirty+=(coat==${f.glass} ? .1 : .27)*smoothstep(.54,.86,film.g*.8+film.a*.2);
    vec3 room=vec3(.009,.012,.014);
    float streaks=.84+.24*texture2D(wear,vec2(pos.x+pos.z,pos.y)).g;
    // Project the sightline along the actual pane tangent. Opposite
    // elevations have opposite parallax, even on rotated strips.
    vec2 view=vec2(dot(ray.xz,vec2(face.z,-face.x)),ray.y);
    vec2 back=pane+.21*view;
    if(coat==${f.glass}){
      // A cab is glazed all round. Look through it and out at the far side, past its pillars and sills.
      streaks=.97+.06*film.b;
      vec2 through=pane+view/max(.3,abs(dot(ray,face)))*vec2(1.5,2.4);
      vec2 gap=min(through,1.-through);
      float open=smoothstep(0.,.05,gap.x+.04)*smoothstep(-.12,-.06,gap.y);
      vec3 beyond=mix(skyTint*vec3(.085,.09,.075),skyTint*vec3(.5,.56,.62),smoothstep(-.01,.05,ray.y-.06*texture2D(wear,ray.xz*2.).g));
      room=mix(skyTint*.022,beyond*.72,open)*day;
    }
    if(coat==${f.bayGlass}){
      float truss=step(.455,abs(fract(back.x*2.+back.y)-.5));
      float reflector=1.-smoothstep(.04,.43,length((back-vec2(.48,.61))*vec2(1.,1.6)));
      room+=(day*vec3(.09,.086,.074)*smoothstep(.28,.92,back.y)
            +night*vec3(.62,.32,.12)*(.26+.74*reflector))*(1.-.76*truss);
    }
    if(coat==${f.curtain}){
      // Everyone hangs something else. One number for each window picks what, how far it is drawn
      // and whether a lamp is lit behind it.
      float one=1.;
      #ifdef USE_COLOR
        one=floor(vColor.r*255.+.5)+3.*floor(vColor.g*255.+.5);
      #endif
      vec4 pick=fract(sin(vec4(one,one+17.,one+31.,one+53.))*vec4(437.58,227.13,519.71,341.93));
      vec4 more=fract(pick*vec4(17.3,23.7,13.9,29.3));
      vec2 st=onSheet(laidAt,laidUp);
      float kind=pick.x, slack=texture2D(wear,vec2(pane.y*.31,more.w)).b-.5;
      // How much of the pane each side covers. Now and then one is tied back, or both are shut.
      vec2 drawn=mix(vec2(.07),vec2(.31,.28),vec2(pick.y,pick.z));
      if(kind<.2) drawn=vec2(-.1);
      else if(kind<.36) drawn=vec2(mix(.3,.62,pick.y),-.1);
      else if(kind<.46) drawn=vec2(.52);
      if(kind>.86) drawn*=.42+.58*smoothstep(.02,.4,abs(pane.y-.36));
      float here=pane.x<.5 ? drawn.x-pane.x : drawn.y-1.+pane.x;
      if(kind>=.2 && kind<.36) here=drawn.x-pane.x;
      float cloth=smoothstep(-.008,.008,here+.05*slack);
      float pleat=st.x*(58.+34.*more.x), blur=1.-smoothstep(.8,2.6,fwidth(pleat));
      float fold=.72+blur*(.2*cos(pleat+1.7*sin(pleat*.31+one)+3.*slack)+.09*sin(pleat*2.3+one))+.16*(film.r-.5);
      vec3 dye=more.y<.35 ? vec3(.62,.58,.49) : more.y<.55 ? vec3(.3,.38,.45) : more.y<.72 ? vec3(.5,.36,.19) : more.y<.86 ? vec3(.44,.2,.17) : vec3(.34,.4,.3);
      // A paper blind hangs in some instead, let down as far as someone liked.
      if(kind<.12){
        float hem=mix(.35,.85,pick.y);
        cloth=smoothstep(-.006,.006,pane.y-hem);
        fold=.92-.3*(1.-smoothstep(.0,.025,abs(pane.y-hem-.02)));
        dye=vec3(.6,.55,.42);
      }
      // Behind it a dim room, with what stands on the sill or against the far wall.
      float shelf=pick.w>.45 ? step(.22,back.y)*step(back.y,.24) : 0.;
      float tall=pick.w>.45 ? .05+.13*fract(floor((back.x+more.z)*17.)*.381) : 0.;
      float books=step(.24,back.y)*step(back.y,.24+tall);
      float far=exp(-7.*dot(back-vec2(.2+.6*more.x,.62),back-vec2(.2+.6*more.x,.62)));
      room+=day*(vec3(.034,.03,.025)*(.5+.7*back.y)+skyTint*.05*far+vec3(.032,.021,.013)*(shelf+books*.8));
      vec2 offset=back-vec2(.25+.5*more.z,.66);
      float bulb=(.5+.8*exp(-10.*dot(offset,offset)))*(1.-.6*shelf-.45*books);
      // The builder says which rooms have someone in them, for their light falls on the yard too.
      float lamp=.7+.5*pick.y;
      #ifdef USE_COLOR
        if(vColor.b<.3) lamp=.05;
      #endif
      room=mix(room,dye*fold*skyTint*.3*day,cloth);
      room+=night*lamp*mix(vec3(1.,.52,.2)*bulb,vec3(1.05,.6,.27)*dye*fold*1.15,cloth)*(.6+.55*pane.y);
    }
    outgoingLight=(room*(1.-fresnel)+sky*(.19+.68*fresnel))*streaks;
    outgoingLight=mix(outgoingLight,vec3(.125,.108,.082)*day,dirty*.72);
    outgoingLight*=.43+.57*smoothstep(0.,.042,min(d.x,d.y));
  }
  if(coat==${f.hall}){
    // Look in past the wall: a wet floor, posts, two steel sorting tables, and lamps down the middle.
    vec3 ray=normalize(sight);
    vec2 pane=(fract(vMapUv*vec2(6.,4.))-.02)/.96;
    vec3 p=vec3((pane.x-.5)*3.3,pane.y*3.48,0.), v=vec3(dot(ray.xz,vec2(face.z,-face.x)),ray.y,-dot(ray.xz,face.xz));
    v=mix(v,vec3(1e-4),lessThan(abs(v),vec3(1e-4)));
    vec3 inv=1./v, out3=max((vec3(-9.,0.,-.01)-p)*inv,(vec3(9.,4.4,11.4)-p)*inv);
    float t=min(out3.x,min(out3.y,out3.z));
    vec3 h=p+v*t, tone;
    float blur=.5*length(fwidth(ray));
    float gleam=0.;
    vec3 pale=vec3(0.);
    if(t==out3.y){
      tone=v.y<0. ? vec3(.16,.155,.145)*(.8+.4*texture2D(wear,h.xz*.4).r) : vec3(.15,.12,.09)*(.7+.5*step(.12,abs(fract(h.z*.8)-.5)));
      gleam=v.y<0. ? .35 : 0.;
    }else{
      float w=t==out3.x ? h.z : h.x;
      float wide=t*blur;
      tone=mix(vec3(.36,.37,.33),vec3(.24,.19,.14),smoothstep(1.35,1.4,h.y))*(.82+.25*step(.05,abs(fract(w*4.)-.5)));
      // Windows in the far wall, each of six small panes gone grey with steam. Only the day shines in.
      vec2 bay=vec2((fract(w/4.6)-.5)*4.6,h.y-2.15), rim=vec2(.6,.55)-abs(bay);
      if(t==out3.z && min(rim.x,rim.y)>0.){
        vec2 bar=abs(fract(vec2(bay.x/.4+.5,bay.y/.55))-.5)*vec2(.4,.55);
        float clear=smoothstep(-wide,wide,.18-bar.x)*smoothstep(-wide,wide,.253-bar.y)*smoothstep(0.,.05+wide,min(rim.x,rim.y));
        tone=mix(vec3(.17,.15,.12),vec3(.03,.035,.04),clear);
        pale=skyTint*day*clear*(.3+.25*texture2D(wear,bay*.7).r);
      }
    }
    for(int i=0;i<2;i++){
      float z=3.4+4.*float(i), s=(z-p.z)*inv.z;
      vec3 q=p+v*s;
      if(s>0. && s<t && (abs(fract(q.x/3.6+.27)-.5)<.03 || abs(q.y-3.55)<.1)){ t=s; h=q; tone=vec3(.2,.165,.12); gleam=0.; }
      // Table and what stands on it.
      vec3 mid=vec3(i==0 ? 1.7 : -2.4,.86,5.3+2.2*float(i)), half3=vec3(1.9,.05,.55), k=abs(inv)*half3, a=(mid-p)*inv-k, b=(mid-p)*inv+k;
      float near=max(a.x,max(a.y,a.z)), far=min(b.x,min(b.y,b.z));
      if(near>0. && near<far && near<t){ t=near; h=p+v*t; tone=vec3(.42,.44,.45); gleam=near==a.y ? .5 : .1; }
      float front=(mid.z-.5-p.z)*inv.z;
      vec3 e=p+v*front;
      if(front>0. && front<t && abs(e.x-mid.x)<1.85){
        if(e.y<.82 && abs(fract((e.x-mid.x)*.8)-.5)>.46){ t=front; h=e; tone=vec3(.3); gleam=0.; }
        float box=fract(e.x*1.1+.3*float(i));
        if(e.y>.9 && e.y<1.18 && box>.2 && box<.72){ t=front; h=e; tone=i==0 ? vec3(.12,.22,.33) : vec3(.42,.40,.34); gleam=0.; }
      }
    }
    // Years of brine and boots.
    bool level=abs(t-out3.y)<1e-4;
    vec2 worn=level ? h.xz : vec2(h.x+h.z,h.y);
    tone*=.66+.34*texture2D(wear,worn*.6).r+.34*texture2D(wear,worn*vec2(2.3,.5)).g*(level ? .6 : 1.)+.3*(texture2D(wear,worn*1.9).b-.5);
    // Day comes in at the door and thins out over the floor. After dark the lamps carry the whole room.
    float open=1./(1.+.16*h.z*h.z+.12*h.x*h.x);
    vec3 from=skyTint*day*(.42*open*(h.y<.02 ? 1. : .62)+.05);
    #if NUM_DIR_LIGHTS > 0
      vec3 beam=(vec4(directionalLights[0].direction,0.)*viewMatrix).xyz;
      vec3 way=vec3(dot(beam.xz,vec2(face.z,-face.x)),beam.y,dot(beam.xz,face.xz));
      if(way.z>.05){
        vec3 gate=h+way*(h.z/way.z);
        from+=directionalLights[0].color*.2*smoothstep(1.68,1.6,abs(gate.x))*smoothstep(3.52,3.42,gate.y)*max(.15,h.y<.02 ? way.y : way.z);
      }
    #endif
    vec3 lampLight=vec3(0.), glow=vec3(0.);
    for(int i=0;i<3;i++){
      vec3 bulb=vec3(.4,3.35,2.1+3.6*float(i)), to=bulb-h;
      lampLight+=vec3(1.35,.86,.46)/(.9+dot(to,to));
      float s=dot(bulb-p,v), off=length(p+v*s-bulb);
      if(s<t+.2) glow+=vec3(1.,.72,.42)*(3.4*smoothstep(.12,.08,off)+.06/(.12+off*off*6.));
      if(s<t && off<.24 && (p+v*s).y>bulb.y+.05){ tone=vec3(.1,.13,.12); }
    }
    outgoingLight=pale+tone*(from+night*(lampLight*3.6+vec3(.2,.13,.075)))+night*glow+gleam*(night*vec3(.5,.34,.19)*.7+skyTint*day*.09*open);
  }
  if(coat==${f.roof} || coat==${f.tin}){
    // Sheet metal carries the sky, most of all along the roof, and flares when the sun lies right.
    // That flash is what gives a town away from kilometres off.
    vec3 ray=normalize(sight), r=reflect(ray,face);
    float clean=(1.-oxide)*(1.-mossy)*(coat==${f.tin} ? .45 : 1.);
    float graze=pow(1.-abs(dot(ray,face)),4.);
    outgoingLight+=skyTint*day*(.03+.27*graze)*smoothstep(-.1,.3,r.y)*clean;
    #if NUM_DIR_LIGHTS > 0
      vec3 beam=(vec4(directionalLights[0].direction,0.)*viewMatrix).xyz;
      float aim=max(0.,dot(r,beam));
      float open=1.;
      #ifdef WX_CLOUD_LIGHT
        open=wxDirect(pos);
      #endif
      outgoingLight+=directionalLights[0].color*open*clean*smoothstep(0.,.1,dot(face,beam))*(.3*pow(aim,70.)+.035*pow(aim,9.));
    #endif
  }
  if(dull>0.){
    // Enamel and bare metal hold the sky too, less where they are dull.
    vec3 ray=normalize(sight), r=reflect(ray,face);
    float graze=pow(1.-abs(dot(ray,face)),4.), metal=coat==${f.alloy} ? 1. : 0.;
    outgoingLight+=mix(vec3(.05,.045,.035),skyTint,smoothstep(-.12,.22,r.y))*day*(1.-dull)*(.04+.14*metal+.32*graze);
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
  if(night>.001 && lampAt.w>.01 && coat!=${f.lamp} && coat!=${f.curtain} && coat!=${f.glass} && coat!=${f.hall}){
    // A shaded porch bulb. Its reflector keeps the light off everything above it.
    vec3 way=lampAt.xyz*${lampSpan}.;
    float gap=dot(way,way), far=sqrt(gap), power=lampAt.w*${lampSpan}.;
    outgoingLight+=night*power*${bulb}*diffuseColor.rgb*(.12+.88*max(0.,dot(normalize(laidUp),way)/far))
      *smoothstep(-.18,.12,way.y/far)*(1.-smoothstep(2.,5.,far/sqrt(power)))/(.16+gap);
  }
  if(coat==${f.diffuser}) outgoingLight=skyTint*1.6*day*(1.-night)+night*vec3(.045,.028,.013);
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
  if(outside && night>.001 && bay.x>9.3){
    // The three goosenecks over the sign wash the front, and die out down the doors.
    for(int i=-1;i<=1;i++){
      vec3 down=vec3(10.34,8.09,4.34*float(i))-bay;
      float gap=dot(down,down);
      outgoingLight+=night*vec3(2.1,1.2,.5)*diffuseColor.rgb*max(0.,dot(face,down)/sqrt(gap))*smoothstep(-.35,.25,down.y/sqrt(gap))/(.25+gap);
    }
  }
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
