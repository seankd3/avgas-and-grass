import * as T from 'three'
import { random } from '../land'

// Periodic 3D cellular noise. Rasterize each rounded lobe into nearby
// voxels once. Mips filter the finest billows towards the horizon.
// Lobes come in clusters of unequal size: a broad crown with smaller
// satellites, plus loose fragments between them, so neighbouring puffs
// never share one size or spacing.
export function cloudVolume() {
  const size = 64,
    mask = size - 1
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
    const crown = 5.2 + 5.4 * rng() ** 2.2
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
  for (let f = 0; f < 210; f++) lobe(rng() * size, rng() * size, rng() * size, 2.1 + 2.3 * rng())
  // Build exact 3D mip pyramid on CPU (WebGPU cannot render-pass mipmap 3D textures).
  const mipmaps: { data: Uint8Array; width: number; height: number; depth: number }[] = [
    { data, width: size, height: size, depth: size },
  ]
  let prev = data
  let dim = size
  while (dim > 1) {
    const nextDim = dim >> 1
    const next = new Uint8Array(nextDim * nextDim * nextDim)
    for (let z = 0; z < nextDim; z++) {
      for (let y = 0; y < nextDim; y++) {
        for (let x = 0; x < nextDim; x++) {
          const sx = x << 1
          const sy = y << 1
          const sz = z << 1
          let sum = 0
          for (let dz = 0; dz < 2; dz++) {
            const zOff = (sz + dz) * dim * dim
            for (let dy = 0; dy < 2; dy++) {
              const yOff = zOff + (sy + dy) * dim
              sum += prev[yOff + sx] + prev[yOff + sx + 1]
            }
          }
          next[(z * nextDim + y) * nextDim + x] = (sum + 4) >> 3
        }
      }
    }
    mipmaps.push({ data: next, width: nextDim, height: nextDim, depth: nextDim })
    prev = next
    dim = nextDim
  }
  const map = new T.Data3DTexture(data, size, size, size)
  map.format = T.RedFormat
  map.wrapS = map.wrapT = map.wrapR = T.RepeatWrapping
  map.generateMipmaps = false
  map.mipmaps = mipmaps as unknown as T.Data3DTexture['mipmaps']
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

export const cloudCoverage = /* glsl */ `
  // Fair-weather cumulus organizes over the land, not around the viewer.
  // Fixed world metres: sinking air keeps one long lane open down the main
  // valley, and cloud collects over the flanking ranges. The coverage
  // field roughens the lane edge so its shoulders break into fragments.
  float wxRegion(vec2 w,float cell){
    float axis=170.+520.*sin((w.y+2000.)/6100.)+240.*sin(w.y/2300.);
    float along=1.-smoothstep(9000.,17000.,abs(w.y+3000.));
    float lane=(1.-smoothstep(500.,1500.,abs(w.x-axis)+1300.*(cell-.5)))*along;
    float east=w.x-5600.-1300.*sin(w.y/7300.+.8);
    float west=w.x+4300.-900.*sin(w.y/5100.+1.3);
    float ranges=exp(-east*east/1.2e7)+.8*exp(-west*west/9.e6);
    return .03+.12*ranges-.30*lane;
  }
  float wxCoverage(vec2 advected,float lod,float organized){
    float cell=textureLod(wxField,advected/4740.*.47,lod).b;
    return cell+organized*wxRegion(advected+wxDrift,cell);
  }
  float wxOrganization(){ return 1.-smoothstep(.42,.78,wxDeck.z); }
  float wxCloudBase(float coverage,float cover){ return .5+1.53*(coverage-.5)+.71*cover-.782; }
`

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
  ${cloudCoverage}
  vec4 marchClouds(vec3 d,float start,float end,float mu,vec3 horizon,float limit,out float hitT){
    hitT=clamp(.5*(start+min(end,limit)),100.,26000.);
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
    // Regional organization gives way as the deck closes towards overcast.
    float organized=wxOrganization();
    for(int i=0;float(i)+jitter<steps;i++){
      float nearT=start+float(i)*stride;
      if(nearT>=limit) break;
      float width=min(stride,limit-nearT);
      float t=nearT+jitter*width;
      vec3 at=eye+t*d;
      float h=clamp(at.y/wxDeck.y,0.,1.);
      vec3 p=at/4740.;
      float coverage=wxCoverage(at.xz,max(.5,lod+1.45),organized);
      // Two families. Congested cores stack towards the deck top with
      // flat bases. Marginal cover only lets the largest lobes through as
      // low, ragged fragments.
      float core=smoothstep(.57,.73,coverage);
      float erode=mix(.50,.26,core);
      float nWeight=mix(.42,.54,core);
      // Exact upper-bound rejection: billows() <= 1, so skip each 3D volume
      // fetch whenever even maximum remaining noise leaves this sample empty.
      float fieldBase=wxCloudBase(coverage,wxDeck.z)-mix(.30,.08,core)*h*h-.16*(1.-core)*h;
      if(fieldBase < -(nWeight+erode+.13)*.46) continue;
      float n=billows(p,max(0.,lod-.78));
      float coarse=fieldBase+nWeight*(n-.54);
      if(coarse < -(erode+.13)*.46) continue;
      vec3 q=p.zxy*3.17+vec3(.17,.39,.58);
      float detail=billows(q,max(0.,lod+.63));
      float withDetail=coarse+erode*(detail-.54);
      if(withDetail < -.0598) continue;
      float curl=billows(q.yzx*3.64,clamp(lod+1.92,0.,4.));
      float density=withDetail+.13*(curl-.54);
      density*=smoothstep(0.,mix(.11,.035,core),h)*(1.-smoothstep(mix(.58,.8,core),1.,h));
      if(density>0.){
        float towards=billows(p+wxSun*.048,max(0.,lod-.78));
        float direct=clamp(.33+1.09*(n-towards)+.5*h-.79*density+.28*(detail-.5),0.,1.);
        // Flat bases sit in their own shadow and take the cool sky fill.
        float under=1.-smoothstep(0.,.3,h);
        vec3 base=mix(vec3(.23,.30,.43)*(1.-.2*under*core),wxAir*.44,shade);
        vec3 lit=mix(vec3(1.26,1.01,.78),wxAir*1.24,shade);
        vec3 light=mix(base,lit,direct*(1.-.45*under));
        light+=vec3(1.,.67,.35)*backlight*exp(-density*6.)*(1.-shade);
        // Fragments stay thin enough to show the light through their ends.
        float opacity=1.-exp(-density*width*mix(.03,.047,core));
        float haze=smoothstep(2600.,22500.,t);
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
