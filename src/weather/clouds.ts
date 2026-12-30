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
  function lobe(x: number, y: number, z: number, radius: number) {
    const scale = 1 / (radius * radius)
    for (let k = Math.ceil(z - radius); k <= z + radius; k++) {
      for (let j = Math.ceil(y - radius); j <= y + radius; j++) {
        const row = ((k & mask) * size + (j & mask)) * size
        const d = (k - z) ** 2 + (j - y) ** 2
        for (let l = Math.ceil(x - radius); l <= x + radius; l++) {
          const idx = row + (l & mask)
          const weight = 1 - (d + (l - x) ** 2) * scale
          data[idx] = Math.max(data[idx], 255 * weight)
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
  for (let f = 0; f < 210; f++) lobe(rng() * size, rng() * size, rng() * size, 4.2 + 4.6 * rng())
  // Small florets fill the hollows between lobes with cauliflower relief.
  for (let f = 0; f < 1700; f++) lobe(rng() * size, rng() * size, rng() * size, 1.9 + 2.4 * rng())
  return (billow = data)
}

// The first mip, built as the driver builds it.
let half: Float32Array | undefined
function coarse() {
  if (half) return half
  const data = billows(), n = size / 2
  half = new Float32Array(n ** 3)
  for (let z = 0; z < size; z++)
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) half[((z >> 1) * n + (y >> 1)) * n + (x >> 1)] += data[(z * size + y) * size + x] / 8
  return half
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
/** The volume as the nearest march steps read it, 0.45 of the way to the first mip. */
export const billowAt = (x: number, y: number, z: number) =>
  0.55 * trilinear(billows(), size, x, y, z) + 0.45 * trilinear(coarse(), size / 2, x, y, z)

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
  vec4 marchClouds(vec3 d,float start,float end,float mu,vec3 horizon,float limit,out float hitT){
    float marchEnd=min(end,limit);
    hitT=clamp(.5*(start+marchEnd),100.,wxReach);
    if(marchEnd<=start) return vec4(0.,0.,0.,1.);
    vec3 scatter=vec3(0.);
    float trans=1.;
    float tWeight=0., tAccum=0.;
    float spanLen=marchEnd-start;
    // Spend more samples on long grazing paths towards the horizon, and shorten the first ones
    // when the eye is close to the deck. A pilot in cloud has to see the cloud they are in.
    // Most samples meet open air, which costs two reads, so steps are cheap.
    float steps=mix(22.,60.,smoothstep(660.,6500.,spanLen));
    float crowd=max(0.,log(spanLen/(steps*max(14.,.018*start))));
    float bend=max(.01,crowd*(2.-.17*crowd));
    float reachOut=spanLen/(exp(bend)-1.);
    float g=fract(fineGrain(gl_FragCoord.xy)+wxJitter);
    vec3 eye=vec3(cameraPosition.x-wxDrift.x,cameraPosition.y,cameraPosition.z-wxDrift.y);
    float backlight=pow(max(0.,dot(d,wxBeam.xyz)),12.)*wxBeam.w;
    float climb=max(.14,wxBeam.y);
    float shade=wxHaze.w;
    float next=start;
    for(int i=0;i<61;i++){
      float nearT=next;
      if(nearT>=marchEnd) break;
      next=start+reachOut*(exp(bend*float(i+1)/steps)-1.);
      float stride=next-nearT;
      // Band-limit each octave to the march spacing. Grazing rays
      // cross many metres per step near the horizon; soften fine detail
      // when stride exceeds individual cumulus lobes.
      float lod=log2(max(1.,stride)/74.)+.85*smoothstep(140.,480.,stride);
      // Range over the whole step. Any part never looked at shows as a stripe.
      float width=min(stride,marchEnd-nearT);
      float t=nearT+g*width;
      vec3 at=eye+t*d;
      vec4 here=wxHere(at.xz+wxDrift);
      float loose=1.-wxSheetWeight(here.g);
      if(loose<=0. || here.g<=.001) continue;
      at.y-=here.r;
      float depth=wxDepthOver(here.r);
      float h=clamp(at.y/depth,0.,1.);
      float rank=wxRank(at.xz,max(0.,lod+.45));
      float body, twist;
      float density=wxCumulus(at.x,at.y,at.z,h,rank,here.g,lod,body,twist);
      if(density>0.){
        float core=wxTower(rank);
        float erode=mix(.50,.26,core);
        float nWeight=mix(.42,.54,core);
        vec3 p=at/4740.+twist*vec3(.036,-.016,.024);
        vec3 q=p.zxy*3.17+vec3(.17,.39,.58);
        // Close by, break the skin into puffs a few metres across. They are too small to fly into,
        // so the physics leaves them out.
        float fine=1.-smoothstep(60.,140.,stride);
        if(fine>0. && density<.6){
          density-=.36*fine*(1.-smoothstep(.2,.6,density))*max(0.,.68-billows(q.yzx*11.+.29,clamp(lod+1.,.4,3.)));
          if(density<=0.) continue;
        }
        // Probe the same two shape octaves along the light path. A thin
        // fringe facing the sun transmits a bright rim while a second lobe
        // above it keeps even a sparse edge in shade.
        float open=(1.-h)*depth/climb, reach=min(280.,open);
        vec3 beam=wxBeam.xyz*(reach/4740.);
        float closeN=billows(p+beam*.27,max(0.,lod-1.35));
        float closeD=billows(q+beam.zxy*.856,max(0.,lod-.24));
        float farN=billows(p+beam,max(.6,lod-.5));
        float nearMass=max(0.,body+nWeight*(closeN-.54)+erode*(closeD-.54));
        float farMass=max(0.,body+nWeight*(farN-.54)-.08);
        float direct=exp(-reach*(.027*nearMass+.015*farMass));
        // The open sky lights the dark side too: a lump's crown more than the hollow under it.
        float skyD=billows(q+vec3(0.,0.,.044),max(0.,lod-.24));
        float skyward=exp(-2.6*max(0.,body+nWeight*(closeN-.54)+erode*(skyD-.54)));
        // Past that, ask the map of cloud groups whether another stands between here and the sun.
        // Without it a loose lobe on a cloud's dark side shines like one on the sunny side.
        float beyond=min(1100.,open);
        if(beyond>reach){
          float over=wxRank(at.xz+wxBeam.xz*(.5*(reach+beyond)),1.5), high=h+.5*(reach+beyond)*climb/depth;
          float wall=1.5*(over-1.+here.g)+.2-mix(.34,.6,wxTower(over))*high*high;
          // Some light always finds its way round through the cloud, and shows the lumps there.
          direct*=mix(.28,1.,exp(-(beyond-reach)*.02*max(0.,wall)));
        }
        direct*=wxBeam.w;
        float rim=exp(-density*4.)*direct;
        float under=(1.-smoothstep(.0,.45,h))*core;
        vec3 base=mix(vec3(.18,.245,.36)*(1.+.6*h-.28*under),wxAir*.53,shade)*(.6+.74*skyward);
        vec3 lit=mix(vec3(1.42,1.22,1.01),wxAir*1.24,shade);
        // Thin cloud has little in it to throw light back. Without this a loose shred outshines the
        // solid face behind it.
        float mass=1.-.42*exp(-density*5.);
        vec3 light=mix(base,lit,direct*(.8+.2*h-.38*under)*mass);
        light+=vec3(1.,.78,.56)*backlight*(.22+1.85*rim)*(1.-shade);
        // Fragments stay thin enough to show the light through their ends.
        // The last partial ray used to draw a flat line at the march
        // range. Dissolve those distant fragments into the actual dome.
        float horizonFade=1.-smoothstep(.45*wxReach,.97*wxReach,t);
        float opacity=1.-exp(-density*width*wxCumulusExtinction(rank)*loose*horizonFade);
        float haze=wxFarCloud(t);
        float w=trans*opacity;
        scatter+=w*mix(light,mix(horizon,wxAir,shade),haze);
        tAccum+=w*t;
        tWeight+=w;
        trans*=1.-opacity;
        if(trans<.03) break;
      }
    }
    if(tWeight>1e-4) hitT=tAccum/tWeight;
    return wxShut(scatter,trans);
  }
`
