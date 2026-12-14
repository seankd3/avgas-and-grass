import * as T from 'three'
import { random } from '../land'

// Periodic 3D cellular noise. Rasterize each rounded lobe into nearby
// voxels once. Mips filter the finest billows towards the horizon.
export function cloudVolume() {
  const size = 64,
    mask = size - 1
  const rng = random(7023)
  const data = new Uint8Array(size ** 3)
  for (let i = 0; i < 8 ** 3; i++) {
    const x = rng() * size,
      y = rng() * size,
      z = rng() * size
    const radius = 4.3 + rng() * 3.5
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
  const map = new T.Data3DTexture(data, size, size, size)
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
export const cumulus = `
  uniform highp sampler3D wxVolume;
  uniform float wxJitter;
  float grain(vec2 pixel){
    // Static integer hash avoids regular diagonal dither patterns in clear sky.
    uint h=uint(pixel.x)+8192u*uint(pixel.y);
    h=(h^(h>>16))*0x7feb352du;
    h=(h^(h>>15))*0x846ca68bu;
    return float(h^(h>>16))*(1./4294967296.);
  }
  float billows(vec3 p,float lod){
    return textureLod(wxVolume,p,lod).r;
  }
  vec4 marchClouds(vec3 d,float start,float end,float mu,vec3 horizon,float limit,out float hitT){
    hitT=clamp(.5*(start+min(end,limit)),100.,17000.);
    if(wxDeck.z<=.001) return vec4(0.,0.,0.,1.);
    vec3 scatter=vec3(0.);
    float trans=1.;
    float tWeight=0., tAccum=0.;
    // Spend more samples on the long paths towards the horizon.
    float steps=mix(10.,18.,smoothstep(660.,2300.,end-start));
    float stride=(end-start)/steps;
    // Band-limit each octave to the march spacing. Grazing rays
    // cross many metres per step near the horizon.
    float lod=log2(max(1.,(end-start)/16.)/64.);
    float g=fract(grain(gl_FragCoord.xy)+wxJitter);
    float jitter=.5+mix(.42,1.,smoothstep(590.,1020.,end-start))*(g-.5);
    vec3 eye=vec3(cameraPosition.x-wxDrift.x,cameraPosition.y-wxDeck.x,cameraPosition.z-wxDrift.y);
    float backlight=pow(mu,12.);
    float shade=wxHaze.w;
    for(int i=0;float(i)+jitter<steps;i++){
      float nearT=start+float(i)*stride;
      if(nearT>=limit) break;
      float width=min(stride,limit-nearT);
      float t=nearT+jitter*width;
      vec3 at=eye+t*d;
      float h=clamp(at.y/wxDeck.y,0.,1.);
      vec3 p=at/4740.;
      float coverage=textureLod(wxField,p.xz*.47,max(.5,lod+1.45)).b;
      float falloff=.71*wxDeck.z-.782-.28*h*h;
      float baseField=.5+1.53*(coverage-.5);
      // Skip all 3D volume lookups when even max n, detail and curl leave density <= 0.
      if(baseField+falloff < -(.54+.30+.13)*.46) continue;
      float n=billows(p,max(0.,lod-.78));
      // Detail and curl are normalized textures. Skip both lookups only
      // if their maximum contribution still leaves this sample empty.
      float coarse=baseField+.54*(n-.54);
      if(coarse+falloff < -(.30+.13)*.46) continue;
      vec3 q=p.zxy*3.17+vec3(.17,.39,.58);
      float detail=billows(q,max(0.,lod+.63));
      float curl=billows(q.yzx*3.64,clamp(lod+1.92,0.,4.));
      float density=coarse+.30*(detail-.54)+.13*(curl-.54);
      density+=falloff;
      density*=smoothstep(0.,.13,h)*(1.-smoothstep(.72,1.,h));
      if(density>0.){
        float towards=billows(p+wxSun*.048,max(0.,lod-.78));
        float direct=clamp(.33+1.09*(n-towards)+.5*h-.79*density+.28*(detail-.5),0.,1.);
        vec3 base=mix(vec3(.23,.30,.43),wxAir*.44,shade);
        vec3 lit=mix(vec3(1.26,1.01,.78),wxAir*1.24,shade);
        vec3 light=mix(base,lit,direct);
        light+=vec3(1.,.67,.35)*backlight*exp(-density*6.)*(1.-shade);
        float opacity=1.-exp(-density*width*.045);
        float haze=smoothstep(2600.,14900.,t);
        float w=trans*opacity;
        scatter+=w*mix(light,mix(horizon,wxAir,shade),haze);
        tAccum+=w*t;
        tWeight+=w;
        trans*=1.-opacity;
        if(trans<.015) break;
      }
    }
    if(tWeight>1e-4) hitT=tAccum/tWeight;
    return vec4(scatter,trans);
  }
`
