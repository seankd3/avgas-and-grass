import * as T from 'three'
import { highCountry as alpine } from './alpine/material'

export const PBR_LAYERS = 7

const SRGB_TO_LINEAR = new Uint8Array(256)
for (let i = 0; i < 256; i++) {
  const s = i / 255
  const lin = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  SRGB_TO_LINEAR[i] = Math.round(Math.max(0, Math.min(1, lin)) * 255)
}

function makeArrayTexture(data: Uint8Array | null, size: number, depth: number) {
  const map = new T.DataArrayTexture(data as Uint8Array<ArrayBuffer>, size, size, depth)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

function makePlaceholder(r: number, g: number, b: number, a: number) {
  const data = new Uint8Array(4 * PBR_LAYERS)
  for (let i = 0; i < PBR_LAYERS; i++) {
    const o = i * 4
    data[o] = r
    data[o + 1] = g
    data[o + 2] = b
    data[o + 3] = a
  }
  return makeArrayTexture(data, 1, PBR_LAYERS)
}

async function decodeStrip(url: string, full: boolean) {
  const res = await fetch(url)
  if (!res.ok) throw Error(`Failed to load terrain texture ${url}: ${res.status}`)
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  try {
    const scale = full ? 1 : 0.5
    const width = bitmap.width * scale, height = bitmap.height * scale
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height })
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!ctx) throw Error('Unable to acquire 2D context for terrain PBR decode')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    return { width, height, data }
  } finally {
    bitmap.close()
  }
}

export type PbrTerrain = {
  albedo: { value: T.DataArrayTexture }
  normal: { value: T.DataArrayTexture }
  ready: Promise<boolean>
  dispose(): void
}

// Loads 7 channel-packed CC0 photogrammetry layers asynchronously into two
// linear RGBA8 DataArrayTextures:
//   albedo: RGB = linearized albedo, A = cavity/height
//   normal: RG  = tangent normal XY, B = cavity/height, A = linear luminance for single-fetch detail
// Layers: 0 cliff rock, 1 scree/mossy talus, 2 forest moss, 3 alluvial/tundra, 4 aerial snow,
// 5 scree underfoot, 6 lichen granite. Lower quality settings load half the resolution.
// Starts with 1x1x7 neutral placeholders so Node/Vitest and frame 0 never block.
type Pour = (job: { maps: { texture: T.DataTexture | T.DataArrayTexture; data: Uint8Array | Uint16Array }[]; done: () => void }) => void

let pbrGateResolve: (() => void) | undefined
let pbrGate: Promise<void> | undefined
/** Release deferred terrain PBR texture streaming once Frame 0 has rendered. */
export function startPbrTerrain() {
  pbrGateResolve?.()
  pbrGateResolve = undefined
  pbrGate = undefined
}

export function createPbrTerrain(full = true, pour?: Pour, defer = false): PbrTerrain {
  const albedo = { value: makePlaceholder(128, 128, 128, 128) }
  const normal = { value: makePlaceholder(128, 128, 128, 40) }
  let disposed = false
  let worker: Worker | undefined

  function commit(size: number, aBytes: Uint8Array, nBytes: Uint8Array): Promise<boolean> {
    if (disposed) return Promise.resolve(false)
    if (pour) {
      return new Promise<boolean>((resolve) => {
        const nextAlbedo = makeArrayTexture(null, size, PBR_LAYERS)
        const nextNormal = makeArrayTexture(null, size, PBR_LAYERS)
        pour({
          maps: [
            { texture: nextAlbedo, data: aBytes },
            { texture: nextNormal, data: nBytes },
          ],
          done() {
            if (disposed) {
              nextAlbedo.dispose()
              nextNormal.dispose()
              resolve(false)
              return
            }
            const oldAlbedo = albedo.value
            const oldNormal = normal.value
            albedo.value = nextAlbedo
            normal.value = nextNormal
            oldAlbedo.dispose()
            oldNormal.dispose()
            resolve(true)
          },
        })
      })
    }
    const nextAlbedo = makeArrayTexture(aBytes, size, PBR_LAYERS)
    const nextNormal = makeArrayTexture(nBytes, size, PBR_LAYERS)
    const oldAlbedo = albedo.value
    const oldNormal = normal.value
    albedo.value = nextAlbedo
    normal.value = nextNormal
    oldAlbedo.dispose()
    oldNormal.dispose()
    return Promise.resolve(true)
  }

  let ready: Promise<boolean> = Promise.resolve(true)
  if (typeof document !== 'undefined' && typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    const waitGate = defer ? (pbrGate ??= new Promise<void>((r) => { pbrGateResolve = r })) : Promise.resolve()
    ready = waitGate
      .then(async () => {
        if (disposed) return false
        if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
          const decoded = await new Promise<{ size: number; aBytes: Uint8Array; nBytes: Uint8Array } | null>((resolve) => {
            worker = new Worker(new URL('./pbrTerrain.worker.ts', import.meta.url), { type: 'module' })
            worker.onmessage = ({ data }: MessageEvent<{ ok: boolean; size?: number; aBytes?: Uint8Array; nBytes?: Uint8Array }>) => {
              worker?.terminate()
              worker = undefined
              if (data.ok && data.size && data.aBytes && data.nBytes) {
                resolve({ size: data.size, aBytes: data.aBytes, nBytes: data.nBytes })
              } else {
                resolve(null)
              }
            }
            worker.onerror = () => {
              worker?.terminate()
              worker = undefined
              resolve(null)
            }
            worker.postMessage({ base: import.meta.env.BASE_URL, full })
          })
          if (decoded) return commit(decoded.size, decoded.aBytes, decoded.nBytes)
        }
        const [aStrip, nStrip] = await Promise.all([
          decodeStrip(`${import.meta.env.BASE_URL}textures/terrain/albedo.webp`, full),
          decodeStrip(`${import.meta.env.BASE_URL}textures/terrain/normal.webp`, full),
        ])
        if (disposed) return false
        const size = aStrip.width
        if (
          size <= 0 ||
          aStrip.height !== size * PBR_LAYERS ||
          nStrip.width !== size ||
          nStrip.height !== size * PBR_LAYERS
        ) {
          throw Error(`Unexpected terrain PBR strip dimensions ${aStrip.width}x${aStrip.height}`)
        }
        const total = size * size * PBR_LAYERS
        const aBytes = new Uint8Array(total * 4)
        const nBytes = new Uint8Array(total * 4)
        const aSrc = aStrip.data
        const nSrc = nStrip.data
        for (let i = 0; i < total; i++) {
          const o = i * 4
          const cavity = nSrc[o + 2]
          aBytes[o] = SRGB_TO_LINEAR[aSrc[o]]
          aBytes[o + 1] = SRGB_TO_LINEAR[aSrc[o + 1]]
          aBytes[o + 2] = SRGB_TO_LINEAR[aSrc[o + 2]]
          aBytes[o + 3] = cavity
          nBytes[o] = nSrc[o]
          nBytes[o + 1] = nSrc[o + 1]
          nBytes[o + 2] = cavity
          nBytes[o + 3] = (54 * aBytes[o] + 183 * aBytes[o + 1] + 19 * aBytes[o + 2] + 128) >> 8
        }
        return commit(size, aBytes, nBytes)
      })
      .catch(() => {
        // Keep neutral 1x1 placeholders if offline or assets absent, but report failure to readiness checks.
        return false
      })
  }

  return {
    albedo,
    normal,
    ready,
    dispose() {
      disposed = true
      worker?.terminate()
      worker = undefined
      albedo.value.dispose()
      normal.value.dispose()
    },
  }
}

// Shared by distant cliff faces and individual stones in the ground batch.
export const rockDetailLib = /* glsl */ `
  uniform highp sampler2DArray pbrNormal;

  // Ease each weak tap to zero at its existing fetch cutoff and redistribute
  // its contribution. Simply skipping taps lost colour and cavity in rings at
  // the cell edges, which could also flip the snow mask above the treeline.
  vec3 trimWeights(vec3 weights, float cutoff){
    vec3 activeWeights = max(vec3(0.),weights-cutoff*dot(weights,vec3(1.)));
    return activeWeights / dot(activeWeights,vec3(1.));
  }

  // Packed rock and litter normals have a small mean tilt. Remove it before
  // rotating the tangent frame so flat mips don't reveal the hex pattern.
  vec2 photoNormal(vec2 rg, float layer){
    vec2 mean = layer==2. ? vec2(.5412,.5384) : layer==5. ? vec2(.5563,.5819) :
      layer==6. ? vec2(.5220,.5205) : vec2(.5097,.4994);
    return (rg-mean)*vec2(2.,-2.);
  }

  // One packed normal per active plane carries both cavity and
  // luminance. The main hex layer supplies mineral colour.
  vec4 rockDetail(vec2 uv, vec2 dx, vec2 dy){
    vec4 d = textureGrad(pbrNormal,vec3(uv,6.),dx,dy);
    d.xy = photoNormal(d.rg,6.);
    return d;
  }

  vec2 triDetailPbr(vec3 q, vec3 dqx, vec3 dqy, vec3 w, out vec3 grad){
    vec2 tone = vec2(0.);
    grad = vec3(0.);
    if(w.x>0.){
      vec4 n = rockDetail(q.zy,dqx.zy,dqy.zy);
      tone += w.x*n.ba;
      grad += w.x*vec3(0.,n.y,n.x);
    }
    if(w.y>0.){
      vec4 n = rockDetail(q.xz,dqx.xz,dqy.xz);
      tone += w.y*n.ba;
      grad += w.y*vec3(n.x,0.,n.y);
    }
    if(w.z>0.){
      vec4 n = rockDetail(q.xy,dqx.xy,dqy.xy);
      tone += w.z*n.ba;
      grad += w.z*vec3(n.x,n.y,0.);
    }
    return clamp(tone,0.,1.);
  }
`

// Derivative-safe Mikkelsen-style stochastic hex-tiling over DataArrayTexture.
// Rotates UVs and explicit gradients per hex cell and un-rotates sampled
// tangent-space normals back into projection space. Zero implicit texture().
export const pbrTerrainLib = /* glsl */ `
  uniform highp sampler2DArray pbrAlbedo;
  ${rockDetailLib}

  // Bias only the transition. A layer with zero coverage cannot appear,
  // and fully covered ground stays covered even on the tallest stone.
  float heightSplat(float cover, float rise, float fade){
    float edge = cover + clamp(rise,-.26,.26);
    return mix(cover,smoothstep(.27,.73,edge),fade);
  }

  // Trace from the top of a 9 mm relief slab to its floor along half the finer
  // power-of-two mip grid (2D DDA). Half-cell lines hit both mip l0 centers
  // ((i+.5)*cell) and mip l0+1 centers ((2j+1)*cell), keeping trilinear
  // intersections exact along axis-aligned rays at every fractional footprint.
  vec2 bedHit(vec2 uv, vec2 dx, vec2 dy, float layer, vec2 ray){
    float span = length(ray);
    if(span <= 1e-6) return uv;
    float foot = max(1./1024., max(length(dx), length(dy)));
    float limit = 5.*foot;
    if(span > limit) ray *= limit/span;
    float step = exp2(clamp(floor(log2(foot*1024.)), 0., 10.))/2048.;
    vec2 p0 = uv + .5*ray;
    vec2 dir = -ray;
    float above = 1.-textureGrad(bed,vec3(p0,layer),dx,dy).b;
    if(above<=0.) return p0;
    vec2 g = p0/step;
    vec2 dg = dir/step;
    vec2 adg = abs(dg);
    float dtX = adg.x>1e-6 ? 1./adg.x : 1e9;
    float dtY = adg.y>1e-6 ? 1./adg.y : 1e9;
    float tX = dg.x>1e-6 ? (floor(g.x)+1.-g.x)/dg.x : (dg.x<-1e-6 ? (g.x-(ceil(g.x)-1.))/(-dg.x) : 1e9);
    float tY = dg.y>1e-6 ? (floor(g.y)+1.-g.y)/dg.y : (dg.y<-1e-6 ? (g.y-(ceil(g.y)-1.))/(-dg.y) : 1e9);
    float sPrev = 0.;
    for(int i=0; i<32; ++i){
      float s = min(min(tX,tY),1.);
      if(tX <= s+1e-6) tX += dtX;
      if(tY <= s+1e-6) tY += dtY;
      float plane = 1.-s;
      vec2 probe = p0 + dir*s;
      float below = textureGrad(bed,vec3(probe,layer),dx,dy).b-plane;
      if(below>=0.){
        float sHit = s - (s-sPrev)*below/max(above+below,1e-6);
        return p0 + dir*sHit;
      }
      above = -below;
      sPrev = s;
      if(s >= 1.) break;
    }
    return uv-.5*ray;
  }

  vec3 pbrHash(vec2 p){
    vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xxy + q.yzz) * q.zyx);
  }
`

// The alpine chunk owns the triplanar samples. Resolve both masks there,
// after its snow fetch gate and before it composites any material channel.
const alpineCompositeAnchor = 'surfaceRoughness = mix(surfaceRoughness,mix(stoneRoughness,crustRoughness,snow),rock);'
if (!alpine.includes(alpineCompositeAnchor)) {
  throw new Error('pbrTerrain: missing alpine composite anchor')
}
export const highCountry = alpine.replace(alpineCompositeAnchor, `
    float geoRise = rockCav - .62 + .28*(joint.b - .5) - .32*cleft - .32*ledgeShelf - .20*bedSeam + .24*(finePbr.x - .67);
    float stoneRise = geoRise + .55*(grit.b - .5)*nearGround;
    float farSplat = 1.-smoothstep(4500.,11000.,dist);
    float rockFade = mix(.85*farSplat, 1., nearGround);
    float rockBias = mix(.35*(rough.b - .5) - .28*crownWeight, -(groundHeight - .5), nearGround);
    // Turf shows between stones, but never in holes through the snow on top of them.
    float whole = smoothstep(.36,.64,rock+.3*(grain.b-.5));
    rock = heightSplat(rock, stoneRise + rockBias, rockFade);
    rock = mix(rock, whole, nearGround*smoothstep(.1,.5,snow));
    rockBase = rock;
    // Close to, thin snow lies over the grain of a rock and only loose stones break it.
    float snowFade = mix(.92*farSplat, mix(.3,1.,screeNear), nearGround);
    // Only loose stones are large enough to stand out of it one by one.
    snow = heightSplat(snow, .22*hollow - geoRise - mix(.1,.55,screeNear)*(grit.b - .5)*nearGround, snowFade);
    if(dist<28.){
      groundHeight = mix(groundHeight,rockCav-.15,rock);
    }
    // Loose rock underfoot keeps the colour of its scan.
    vec3 looseRock = mix(stone,vec3(.212,.192,.165),.6)*screeTone;
    stone = mix(stone,looseRock,screeNear*(1.-snow));
    ${alpineCompositeAnchor}`)

// Keep Three's light loop so cloud transmission, shadow maps and local
// lights all reach the same dielectric BRDF. Visibility is the fast
// height-correlated Smith approximation. alpha is perceptual roughness².
export const terrainLighting = /* glsl */ `
  varying vec3 vViewPosition;
  struct TerrainMaterial {
    vec3 diffuseColor;
    float alpha;
    float specular;
    float sunVisibility;
  };

  float terrainGGX(float alpha, float nl, float nv, float nh){
    float a2 = alpha*alpha;
    float d = 1.-nh*nh*(1.-a2);
    float visibility = .5/max(.0001,mix(2.*nl*nv,nl+nv,alpha));
    return a2*visibility/(d*d);
  }

  void RE_Direct_Terrain(IncidentLight light, vec3 pos, vec3 n, vec3 v, vec3 coat,
                         TerrainMaterial mat, inout ReflectedLight reflected){
    float nl = saturate(dot(n,light.direction));
    vec3 flux = light.color*(nl*RECIPROCAL_PI);
    // The ridge map follows the single celestial light. Keep a landing
    // light on the runway even when the sun is behind a mountain.
    #if NUM_DIR_LIGHTS > 0
      if(all(equal(light.direction,directionalLights[0].direction))) flux *= mat.sunVisibility;
    #endif
    float fresnel = 0.;
    if(mat.specular>0. && nl>0.){
      float nv = saturate(dot(n,v));
      vec3 halfDir = light.direction+v;
      halfDir *= inversesqrt(max(1e-6,dot(halfDir,halfDir)));
      float nh = saturate(dot(n,halfDir));
      // Schlick for the water/ice film (F0 about .02).
      float edge = 1.-saturate(dot(v,halfDir));
      fresnel = .021*mat.specular+.979*min(1.,mat.specular)*edge*pow2(pow2(edge));
      reflected.directSpecular += flux*(fresnel*terrainGGX(mat.alpha,nl,nv,nh)*smoothstep(0.,.12,nv));
    }
    reflected.directDiffuse += flux*mat.diffuseColor*(1.-fresnel);
  }

  void RE_Indirect_Terrain(vec3 irradiance, vec3 pos, vec3 n, vec3 v, vec3 coat,
                           TerrainMaterial mat, inout ReflectedLight reflected){
    // Broad sky reflection is driven by live hemisphere irradiance, so
    // glancing ice and wet shingle go dark with the rest of the valley.
    float grazing = 1.-saturate(dot(n,v));
    float film = (1.-mat.alpha)*(.021*mat.specular+.28*min(1.,mat.specular)*pow2(pow2(grazing)));
    // A rough face hides most of its own grazing reflection. This is Karis's fit to the
    // reflection of an even sky (Physically Based Shading on Mobile, 2014).
    float coarse = sqrt(mat.alpha), smoothed = 1.-coarse;
    float edgeOn = min(smoothed*smoothed,exp2(-9.28*(1.-grazing)))*smoothed+.0425-.0275*coarse;
    float sky = min(film,.021*mat.specular*(1.04-.572*coarse-1.04*edgeOn)+max(0.,1.04*edgeOn-.04+.022*coarse)*min(1.,mat.specular));
    vec3 flux = irradiance*RECIPROCAL_PI;
    reflected.indirectDiffuse += flux*mat.diffuseColor*(1.-sky);
    reflected.indirectSpecular += flux*sky;
  }
  #define RE_Direct RE_Direct_Terrain
  #define RE_IndirectDiffuse RE_Indirect_Terrain
`
