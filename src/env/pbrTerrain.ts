import * as T from 'three'
import { highCountry as alpine } from './alpine/material'

export const PBR_LAYERS = 5

const SRGB_TO_LINEAR = new Uint8Array(256)
for (let i = 0; i < 256; i++) {
  const s = i / 255
  const lin = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  SRGB_TO_LINEAR[i] = Math.round(Math.max(0, Math.min(1, lin)) * 255)
}

function makeArrayTexture(data: Uint8Array, size: number, depth: number) {
  const map = new T.DataArrayTexture(data, size, size, depth)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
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

async function decodeStrip(url: string) {
  const res = await fetch(url)
  if (!res.ok) throw Error(`Failed to load terrain texture ${url}: ${res.status}`)
  const blob = await res.blob()
  const bitmap = await createImageBitmap(blob)
  try {
    const { width, height } = bitmap
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(width, height)
        : Object.assign(document.createElement('canvas'), { width, height })
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!ctx) throw Error('Unable to acquire 2D context for terrain PBR decode')
    ctx.drawImage(bitmap, 0, 0)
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

// Loads 5 channel-packed CC0 photogrammetry layers asynchronously into two
// linear RGBA8 DataArrayTextures:
//   albedo: RGB = linearized albedo, A = cavity/height
//   normal: RG  = tangent normal XY, B = cavity/height, A = linear luminance for single-fetch detail
// Layers: 0 cliff rock, 1 scree/mossy talus, 2 forest moss, 3 alluvial/tundra, 4 aerial snow.
// Starts with 1x1x5 neutral placeholders so Node/Vitest and frame 0 never block.
export function createPbrTerrain(): PbrTerrain {
  const albedo = { value: makePlaceholder(128, 128, 128, 128) }
  const normal = { value: makePlaceholder(128, 128, 128, 40) }
  let disposed = false

  let ready: Promise<boolean> = Promise.resolve(true)
  if (typeof document !== 'undefined' && typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    ready = Promise.all([
      decodeStrip('/textures/terrain/albedo.webp'),
      decodeStrip('/textures/terrain/normal.webp'),
    ])
      .then(([aStrip, nStrip]) => {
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
        const nextAlbedo = makeArrayTexture(aBytes, size, PBR_LAYERS)
        const nextNormal = makeArrayTexture(nBytes, size, PBR_LAYERS)
        const oldAlbedo = albedo.value
        const oldNormal = normal.value
        albedo.value = nextAlbedo
        normal.value = nextNormal
        oldAlbedo.dispose()
        oldNormal.dispose()
        return true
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
      albedo.value.dispose()
      normal.value.dispose()
    },
  }
}

// Derivative-safe Mikkelsen-style stochastic hex-tiling over DataArrayTexture.
// Rotates UVs and explicit gradients per hex cell and un-rotates sampled
// tangent-space normals back into projection space. Zero implicit texture().
export const pbrTerrainLib = /* glsl */ `
  uniform highp sampler2DArray pbrAlbedo;
  uniform highp sampler2DArray pbrNormal;

  // Bias only the transition. A layer with zero coverage cannot appear,
  // and fully covered ground stays covered even on the tallest stone.
  float heightSplat(float cover, float rise, float fade){
    float edge = cover + clamp(rise,-.26,.26);
    return mix(cover,smoothstep(.27,.73,edge),fade);
  }

  // All probes use the same gradients. Query the GPU's mip blend once:
  // log2(foot) alone can select a different blend near a raised edge.
  // Scale Y to give the one-row lookup the bed's full texel footprint.
  uniform highp sampler2D bedLevels;
  float bedLod(vec2 dx, vec2 dy){
    vec2 scale = vec2(1., float(textureSize(bed,0).y));
    return textureGrad(bedLevels,vec2(.5),dx*scale,dy*scale).r;
  }

  // Exact isotropic trilinear mip level for square textures (anisotropy = 1).
  // Replaces textureGrad across branched terrain reads, cutting live gradient
  // registers and switching TEX.GRAD to full-rate TEX.LOD.
  float isoLod(vec2 dx, vec2 dy, float logSize){
    return .5 * log2(max(1e-12, max(dot(dx, dx), dot(dy, dy)))) + logSize;
  }

  // Trace from the top of a 9 mm relief slab to its floor along half the finer
  // power-of-two mip grid (2D DDA). Half-cell lines hit both mip l0 centers
  // ((i+.5)*cell) and mip l0+1 centers ((2j+1)*cell), keeping trilinear
  // intersections exact along axis-aligned rays at every fractional footprint.
  vec2 bedHit(vec2 uv, vec2 dx, vec2 dy, float layer, vec2 ray){
    float span = length(ray);
    if(span <= 1e-6) return uv;
    float foot = max(1./1024., max(length(dx), length(dy)));
    float level = bedLod(dx,dy);
    float limit = 5.*foot;
    if(span > limit) ray *= limit/span;
    float step = exp2(clamp(floor(log2(foot*1024.)), 0., 10.))/2048.;
    vec2 p0 = uv + .5*ray;
    vec2 dir = -ray;
    float above = 1.-textureLod(bed,vec3(p0,layer),level).b;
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
      float below = textureLod(bed,vec3(probe,layer),level).b-plane;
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

  void hexTap(vec2 uv, float lod, vec2 cell, float layer, float w,
              inout vec4 alb, inout vec2 normXY){
    if(w <= .025) return;
    vec3 h = pbrHash(cell);
    float ang = h.z * 6.2831853;
    float c = cos(ang), s = sin(ang);
    mat2 rot = mat2(c, s, -s, c);
    vec2 ruv = rot * uv + h.xy;
    vec4 a = textureLod(pbrAlbedo, vec3(ruv, layer), lod);
    vec4 n = textureLod(pbrNormal, vec3(ruv, layer), lod);
    // nor_gl has +R right (+u) and +G up-image (-v when flipY=false).
    vec2 tn = vec2(n.r - .5, .5 - n.g) * 2.;
    normXY += w * (tn * rot);
    alb += w * a;
  }

  // Samples albedo (rgb) + cavity (a) and tangent normal (normXY) on a 2D plane
  // with seamless stochastic hex-tiling. Rotation preserves isotropic mip level.
  vec4 hexPbr(vec2 uv, float lod, float layer, out vec2 normXY){
    // Skew into triangular/hexagonal lattice (Burley / Mikkelsen).
    vec2 sk = mat2(1., 0., -.57735027, 1.15470054) * (uv * 1.7320508);
    vec2 id = floor(sk);
    vec2 f = fract(sk);
    vec3 bw = vec3(0.);
    vec2 v1, v2, v3;
    if(f.x > f.y){
      v1 = id; v2 = id + vec2(1., 0.); v3 = id + vec2(1., 1.);
      bw = vec3(1. - f.x, f.x - f.y, f.y);
    }else{
      v1 = id; v2 = id + vec2(0., 1.); v3 = id + vec2(1., 1.);
      bw = vec3(1. - f.y, f.y - f.x, f.x);
    }
    // Sharpen weights (pow6) so ~65% of pixels skip the weakest hex tap cleanly.
    bw = max(bw, vec3(0.));
    bw *= bw;
    bw = bw * bw * bw;
    bw /= max(1e-4, bw.x + bw.y + bw.z);
    vec4 alb = vec4(0.);
    normXY = vec2(0.);
    hexTap(uv, lod, v1, layer, bw.x, alb, normXY);
    hexTap(uv, lod, v2, layer, bw.y, alb, normXY);
    hexTap(uv, lod, v3, layer, bw.z, alb, normXY);
    return alb;
  }

  // Triplanar stochastic hex-tiling with world-space normal gradient output.
  // Drops negligible axes via sharpened weights w so flat/cardinal slopes only
  // evaluate 1-2 planes.
  vec4 triHexPbr(vec3 q, vec3 dqx, vec3 dqy, vec3 w, float layer, float pbrLog, out vec3 grad){
    vec4 alb = vec4(0.);
    grad = vec3(0.);
    if(w.x > .05){
      vec2 n;
      alb += w.x * hexPbr(q.zy, isoLod(dqx.zy, dqy.zy, pbrLog), layer, n);
      grad += w.x * vec3(0., n.y, n.x);
    }
    if(w.y > .05){
      vec2 n;
      alb += w.y * hexPbr(q.xz, isoLod(dqx.xz, dqy.xz, pbrLog), layer, n);
      grad += w.y * vec3(n.x, 0., n.y);
    }
    if(w.z > .05){
      vec2 n;
      alb += w.z * hexPbr(q.xy, isoLod(dqx.xy, dqy.xy, pbrLog), layer, n);
      grad += w.z * vec3(n.x, n.y, 0.);
    }
    return alb;
  }

  // One packed normal per active plane carries both cavity and
  // luminance. The main hex layer supplies mineral colour.
  vec4 rockDetail(vec2 uv, vec2 dx, vec2 dy, float pbrLog){
    vec4 d = textureLod(pbrNormal,vec3(uv,0.),isoLod(dx,dy,pbrLog));
    d.xy = vec2(d.r-.5,.5-d.g)*2.;
    return d;
  }

  vec2 triDetailPbr(vec3 q, vec3 dqx, vec3 dqy, vec3 w, float pbrLog, out vec3 grad){
    vec2 tone = vec2(0.);
    grad = vec3(0.);
    if(w.x>.05){
      vec4 n = rockDetail(q.zy,dqx.zy,dqy.zy,pbrLog);
      tone += w.x*n.ba;
      grad += w.x*vec3(0.,n.y,n.x);
    }
    if(w.y>.05){
      vec4 n = rockDetail(q.xz,dqx.xz,dqy.xz,pbrLog);
      tone += w.y*n.ba;
      grad += w.y*vec3(n.x,0.,n.y);
    }
    if(w.z>.05){
      vec4 n = rockDetail(q.xy,dqx.xy,dqy.xy,pbrLog);
      tone += w.z*n.ba;
      grad += w.z*vec3(n.x,n.y,0.);
    }
    return clamp(tone,0.,1.);
  }
`

// The alpine chunk owns the triplanar samples. Resolve both masks there,
// after its snow fetch gate and before it composites any material channel.
const alpineCompositeAnchor = 'surfaceRoughness = mix(surfaceRoughness,mix(stoneRoughness,crustRoughness,snow),rock);'
if (!alpine.includes(alpineCompositeAnchor)) {
  throw new Error('pbrTerrain: missing alpine composite anchor')
}
export const highCountry = alpine.replace(alpineCompositeAnchor, `
    if(dist<28.){
      float stoneRise = rockCav-.65 + .6*(grit.b-.5);
      rock = heightSplat(rock,stoneRise-(groundHeight-.5),nearGround);
      rockBase = rock;
      snow = heightSplat(snow,.16*hollow-stoneRise,nearGround);
      groundHeight = mix(groundHeight,rockCav-.15,rock);
    }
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
      fresnel = mat.specular*(.021+.979*edge*pow2(pow2(edge)));
      reflected.directSpecular += flux*(fresnel*terrainGGX(mat.alpha,nl,nv,nh)*smoothstep(0.,.12,nv));
    }
    reflected.directDiffuse += flux*mat.diffuseColor*(1.-fresnel);
  }

  void RE_Indirect_Terrain(vec3 irradiance, vec3 pos, vec3 n, vec3 v, vec3 coat,
                           TerrainMaterial mat, inout ReflectedLight reflected){
    // Broad sky reflection is driven by live hemisphere irradiance, so
    // glancing ice and wet shingle go dark with the rest of the valley.
    float grazing = 1.-saturate(dot(n,v));
    float sky = mat.specular*(1.-mat.alpha)*(.021+.28*pow2(pow2(grazing)));
    vec3 flux = irradiance*RECIPROCAL_PI;
    reflected.indirectDiffuse += flux*mat.diffuseColor*(1.-sky);
    reflected.indirectSpecular += flux*sky;
  }
  #define RE_Direct RE_Direct_Terrain
  #define RE_IndirectDiffuse RE_Indirect_Terrain
`
