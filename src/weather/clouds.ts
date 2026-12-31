import * as T from 'three'
import { random } from '../land'

// Periodic 3D cellular noise. Rasterize each rounded lobe into nearby
// voxels once. Mips filter the finest billows towards the horizon.
// Lobes come in clusters of unequal size: a broad crown with smaller
// satellites, plus loose fragments between them, so neighbouring puffs
// never share one size or spacing.
const size = 128,
  mask = size - 1
let billow: Uint8Array | undefined
function billows() {
  if (billow) return billow
  const rng = random(7023)
  const data = new Uint8Array(size ** 3)
  function lobe(x: number, y: number, z: number, radius: number, height = 255) {
    const scale = 1 / (radius * radius)
    for (let k = Math.ceil(z - radius); k <= z + radius; k++) {
      for (let j = Math.ceil(y - radius); j <= y + radius; j++) {
        const row = ((k & mask) * size + (j & mask)) * size
        const d = (k - z) ** 2 + (j - y) ** 2
        for (let l = Math.ceil(x - radius); l <= x + radius; l++) {
          const idx = row + (l & mask)
          const weight = 1 - (d + (l - x) ** 2) * scale
          data[idx] = Math.max(data[idx], height * weight)
        }
      }
    }
  }
  for (let c = 0; c < 132; c++) {
    const x = rng() * size,
      y = rng() * size,
      z = rng() * size
    // Few broad crowns, many modest ones.
    const crown = 10.4 + 10.8 * rng() ** 2.2
    lobe(x, y, z, crown)
    const satellites = 3 + Math.floor(rng() * 6)
    for (let s = 0; s < satellites; s++) {
      const a = rng() * Math.PI * 2,
        b = rng() * 2 - 1
      const r = crown * (0.62 + 0.55 * rng())
      const flat = Math.sqrt(1 - b * b)
      lobe(x + r * flat * Math.cos(a), y + r * b * 0.7, z + r * flat * Math.sin(a), crown * (0.32 + 0.36 * rng()))
    }
  }
  for (let f = 0; f < 210; f++) lobe(rng() * size, rng() * size, rng() * size, 4.2 + 4.6 * rng(), 200)
  // Small florets fill the hollows between lobes with cauliflower relief. They stay low, or each
  // would stand in the air as a ball.
  for (let f = 0; f < 1700; f++) lobe(rng() * size, rng() * size, rng() * size, 1.9 + 2.4 * rng(), 150)
  return (billow = data)
}

// The mips, built as the driver builds them.
const mips: ArrayLike<number>[] = []
function mip(level: number): ArrayLike<number> {
  if (mips[level]) return mips[level]
  if (!level) return (mips[0] = billows())
  const data = mip(level - 1), m = size >> (level - 1), n = m / 2, out = new Float32Array(n ** 3)
  for (let z = 0; z < m; z++)
    for (let y = 0; y < m; y++)
      for (let x = 0; x < m; x++) out[((z >> 1) * n + (y >> 1)) * n + (x >> 1)] += data[(z * m + y) * m + x] / 8
  return (mips[level] = out)
}
function trilinear(data: ArrayLike<number>, n: number, u: number, v: number, w: number) {
  const x = u * n - 0.5, y = v * n - 0.5, z = w * n - 0.5
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), fx = x - i, fy = y - j, fz = z - k
  let sum = 0
  for (let c = 0; c < 8; c++) {
    const a = c & 1, b = (c >> 1) & 1, d = c >> 2
    sum += (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (d ? fz : 1 - fz) *
      data[(((k + d) & (n - 1)) * n + ((j + b) & (n - 1))) * n + ((i + a) & (n - 1))]
  }
  return sum / 255
}
/** The volume as the nearest march steps read it, 0.45 of a mip softer than asked. */
export function billowAt(x: number, y: number, z: number, lod = 0) {
  const level = Math.floor(lod + 0.45), f = lod + 0.45 - level
  return (1 - f) * trilinear(mip(level), size >> level, x, y, z) + f * trilinear(mip(level + 1), size >> (level + 1), x, y, z)
}

export function cloudVolume() {
  const map = new T.Data3DTexture(billows() as Uint8Array<ArrayBuffer>, size, size, size)
  map.format = T.RedFormat
  map.wrapS = map.wrapT = map.wrapR = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// March a finite cloud volume in metres. The same point has the same
// density from either side of the deck. The sun probe gives the lobes
// self-shadow and warm, translucent rims against the cool undersides.
export const cumulus = /* glsl */ `
  uniform float wxJitter;
  uniform vec4 wxBeam; // towards the sun, or after dark the moon, and how much of its light arrives
  uniform vec3 wxGlow; // that light on a white cloud, in units of wxLight
  uniform float wxFill; // what the rest of the sky gives a cloud, against its daylight share
  // The march stops a little short of opaque. Close what is left, or the sky and the land behind
  // thick cloud leak through it by different amounts.
  vec4 wxShut(vec3 scatter,float trans){
    float left=max(0.,trans-.03)/.97;
    return vec4(scatter*((1.-left)/max(1.-trans,1e-4)),left);
  }
  float grain(vec2 pixel){
    // Non-periodic integer hash avoids horizontal/diagonal beat stripes in grazing clouds.
    uint h=uint(pixel.x)+8192u*uint(pixel.y);
    h=(h^(h>>16))*0x7feb352du;
    h=(h^(h>>15))*0x846ca68bu;
    return float(h^(h>>16))*(1./4294967296.);
  }
  // The same hash less what its neighbours have in common, spread evenly over 0 to 1 again. Its
  // error lies between pixels, where the eye and the frames after it average it away.
  float fineGrain(vec2 pixel){
    vec2 p=pixel+1.;
    float edge=grain(p-vec2(1.,0.))+grain(p+vec2(1.,0.))+grain(p-vec2(0.,1.))+grain(p+vec2(0.,1.));
    return 1./(1.+exp(-1.32*(4.*grain(p)-edge)));
  }
  // How solid the cloud is a little way off, from its broad form there and the lobes on it.
  float wxLobes(vec3 q,float broad,float erode,float lod){ return broad+erode*(billows(q,max(1.1,lod+1.7))-.54); }
  vec4 marchClouds(vec3 d,float start,float end,float mu,vec3 horizon,float limit,out float hitT){
    float marchEnd=min(end,limit);
    hitT=clamp(.5*(start+marchEnd),100.,wxReach);
    if(marchEnd<=start) return vec4(0.,0.,0.,1.);
    vec3 scatter=vec3(0.);
    float trans=1.;
    float tWeight=0., tAccum=0.;
    float spanLen=marchEnd-start;
    // Long steps look for cloud, more of them on grazing paths towards the horizon and shorter
    // ones close by. Most meet open air, which costs two reads.
    float steps=mix(22.,60.,smoothstep(660.,6500.,spanLen));
    float crowd=max(0.,log(spanLen/(steps*max(14.,.018*start))));
    float bend=max(.01,crowd*(2.-.17*crowd));
    float reachOut=spanLen/(exp(bend)-1.), growth=exp(bend/steps)-1.;
    float g=fract(fineGrain(gl_FragCoord.xy)+wxJitter);
    vec3 eye=vec3(cameraPosition.x-wxDrift.x,cameraPosition.y,cameraPosition.z-wxDrift.y);
    float shade=wxHaze.w;
    float forward=dot(d,wxBeam.xyz);
    // Light that has bent little on its way through. It lines thin edges beside the sun with silver.
    float silver=wxBeam.w*(.16*pow(max(0.,forward),6.)+.9*pow(max(0.,forward),40.));
    // The glowing foot of the sky round a sun that has just gone lights every underside.
    float low=(1.-smoothstep(-.02,.45,wxBeam.y))*smoothstep(-.16,.03,wxBeam.y), ember=.07*wxBeam.w*(1.-smoothstep(-.15,.0,wxBeam.y));
    float climb=max(.05,abs(wxBeam.y));
    // Every ray looks at other depths, so no depth shows as a stripe.
    float edge=start+g*min(reachOut*growth,marchEnd-start), open=start, inside=0.;
    vec3 light=vec3(0.);
    float seen=2., pace=1.;
    for(int i=0;i<88;i++){
      if(edge>=marchEnd || trans<.03) break;
      float coarse=(edge-start+reachOut)*growth;
      float width=inside>0. ? min(min(inside,coarse),marchEnd-edge) : 0.;
      float t=edge+g*width;
      vec3 at=eye+t*d;
      vec4 here=wxHere(at.xz+wxDrift);
      float loose=1.-wxSheetWeight(here.g), density=0., broad=-1., twist, crown, heavy, rank, h, depth, lod;
      if(loose>0. && here.g>.001){
        at.y-=here.r;
        depth=wxDepthOver(here.r);
        h=clamp(at.y/depth,0.,1.);
        // As fine as a pixel can tell apart.
        lod=log2(max(.0014*t,.5)/37.);
        rank=wxRank(at.xz,max(0.,lod+.45));
        density=wxCumulus(at.x,at.y,at.z,h,rank,here.g,lod,broad,twist,crown,heavy);
      }
      if(density<=0.){
        open=t;
        // Look harder beside a cloud.
        pace=broad>-.2 ? clamp(-4.*broad,.35,.9) : 1.;
        edge=t+(edge-start+reachOut)*growth*pace;
        inside=0.;
        continue;
      }
      if(inside<=0.){
        // This step has met cloud. Go back to where it begins, so that every ray finds the same
        // face, and go on in short steps from there.
        inside=max(8.,.004*t);
        for(int k=0;k<4;k++){
          float mid=.5*(open+t), a, b, c, e;
          vec3 m=eye+mid*d;
          m.y-=here.r;
          if(wxCumulus(m.x,m.y,m.z,clamp(m.y/depth,0.,1.),wxRank(m.xz,max(0.,lod+.45)),here.g,lod,a,b,c,e)>0.) t=mid;
          else open=mid;
        }
        edge=t;
        seen=2.;
        continue;
      }
      inside*=1.6;
      edge+=width;
      // Close by, break the skin into puffs a few metres across. They are too small to fly into, so
      // the physics leaves them out.
      float puffs=1.-smoothstep(500.,1300.,t), hollow=0.;
      vec3 q=(at/4740.+twist*vec3(.036,-.016,.024)).zxy*3.17+vec3(.17,.39,.58)+crown*vec3(.1,-.08,.07), r=q.zxy*9.8;
      if(puffs>0. && density<.4){
        hollow=puffs*max(0.,.72-billows(r,clamp(lod+4.9,.3,4.)));
        density-=.5*(1.-smoothstep(.1,.4,density))*hollow;
        if(density<=0.) continue;
      }
      // Fragments stay thin enough to show the light through their ends.
      // The last partial ray used to draw a flat line at the march
      // range. Dissolve those distant fragments into the actual dome.
      float horizonFade=1.-smoothstep(.45*wxReach,.97*wxReach,t);
      float opacity=1.-exp(-density*width*wxCumulusExtinction(rank)*loose*horizonFade);
      float w=trans*opacity;
      // Whatever shows takes its own light. Borrowed from the step before, it would draw a line
      // wherever the next ray stops borrowing.
      if(seen>1. || w>.06 || seen-trans>.12){
        seen=trans;
        float tower=wxTower(rank), erode=mix(.44,.32,tower);
        vec3 beam=wxBeam.zxy*(3.17/4740.);
        float body=wxBody(h,rank,here.g,tower);
        // What stands between here and the sun: the florets beside this one, the lobe behind them,
        // the rest of this cloud, and the clouds beyond it.
        float near=wxLobes(q+20.*beam,broad,erode,lod);
        near+=.3*(billows((q+20.*beam).yzx*3.64+(near-broad)/erode*vec3(.12,-.08,.1),clamp(lod+3.5,.3,5.))-.54);
        if(puffs>0.) near-=.3*puffs*max(0.,.72-billows(r+9.8*9.*beam.zxy,clamp(lod+4.9,.3,4.)));
        float high=(at.y+85.*wxBeam.y)/depth, higher=(at.y+240.*wxBeam.y)/depth;
        // The cloud ends sideways too. Under a low sun that is where its light comes in.
        float side=wxRank(at.xz+240.*wxBeam.xz,max(0.,lod+.45));
        float lobe=wxLobes(q+85.*beam,broad+wxBody(high,mix(rank,side,.35),here.g,tower)-body,erode,lod);
        float heart=wxBody(higher,side,here.g,tower)+mix(.42,.54,tower)*(billows(at/4740.+wxBeam.xyz*(240./4740.),max(1.1,lod))-.5);
        float in1=step(0.,high)*step(high,1.), in2=step(0.,higher)*step(higher,1.);
        float path=(wxBeam.y>0. ? 1.-h : h)*depth/climb;
        float beyond=clamp(path-330.,0.,900.), over=wxRank(at.xz+wxBeam.xz*(330.+.5*beyond),1.5);
        float past=(at.y+(330.+.5*beyond)*wxBeam.y)/depth;
        float wall=wxBody(clamp(past,0.,1.),over,here.g,wxTower(over));
        float tau=.045*(60.*clamp(4.*near,0.,1.)+min(path,110.)*clamp(4.*lobe,0.,1.)*in1+min(path,190.)*clamp(5.*heart,0.,1.)*in2+beyond*clamp(2.*wall,0.,1.));
        // Each scattering forgets a little more of the way the light came, and goes deeper.
        float direct=wxBeam.w*(.6*exp(-.8*tau)+.32*exp(-.22*tau)+.08*exp(-.05*tau));
        // The open sky lights the dark side too: a lump's crown more than the hollow under it.
        float sky=.45+.55*exp(-3.*max(0.,wxLobes(q+vec3(0.,0.,50.*3.17/4740.),broad,erode,lod)));
        // Creases lie deeper in the cloud than the florets between them, and get less of it.
        float crease=mix(.68,1.06,exp(-5.*max(0.,heavy+.04)))*(1.12-.72*hollow);
        sky*=mix(.5,1.,smoothstep(0.,.45,h))*crease;
        direct*=.45+.45*crease;
        // Thin cloud has little in it to throw light back.
        float mass=1.-.35*exp(-density*8.);
        // Once the sun is low the shade has only the blue of the sky.
        vec3 cool=mix(vec3(1.),vec3(.95,1.28,1.9),low);
        vec3 base=mix(vec3(.37,.375,.39)*cool*sky+(vec3(.05,.045,.03)*(1.-low)+wxGlow*ember)*(1.-h)*(1.-h),wxAir*(.38+.37*sky),shade);
        vec3 lit=mix(wxGlow,wxAir*1.24,shade);
        light=(base+lit*direct)*mass+wxGlow*silver*exp(-.35*tau)*(1.-shade);
      }
      scatter+=w*mix(light,mix(horizon,wxAir,shade),wxFarCloud(t));
      tAccum+=w*t;
      tWeight+=w;
      trans*=1.-opacity;
    }
    if(tWeight>1e-4) hitT=tAccum/tWeight;
    return wxShut(scatter,trans);
  }
`
