import * as T from 'three'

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
//   normal: RG  = tangent normal XY, B = cavity/height, A = 255
// Layers: 0 cliff rock, 1 scree/mossy talus, 2 forest moss, 3 alluvial/tundra, 4 aerial snow.
// Starts with 1x1x5 neutral placeholders so Node/Vitest and frame 0 never block.
export function createPbrTerrain(): PbrTerrain {
  const albedo = { value: makePlaceholder(128, 128, 128, 128) }
  const normal = { value: makePlaceholder(128, 128, 128, 255) }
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
          nBytes[o + 3] = 255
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

  vec3 pbrHash(vec2 p){
    vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973));
    q += dot(q, q.yzx + 33.33);
    return fract((q.xxy + q.yzz) * q.zyx);
  }

  void hexTap(vec2 uv, vec2 dx, vec2 dy, vec2 cell, float layer, float w,
              inout vec4 alb, inout vec2 normXY){
    if(w <= .025) return;
    vec3 h = pbrHash(cell);
    float ang = h.z * 6.2831853;
    float c = cos(ang), s = sin(ang);
    mat2 rot = mat2(c, s, -s, c);
    vec2 ruv = rot * uv + h.xy;
    vec2 rdx = rot * dx;
    vec2 rdy = rot * dy;
    vec4 a = textureGrad(pbrAlbedo, vec3(ruv, layer), rdx, rdy);
    vec4 n = textureGrad(pbrNormal, vec3(ruv, layer), rdx, rdy);
    // nor_gl has +R right (+u) and +G up-image (-v when flipY=false).
    vec2 tn = vec2(n.r - .5, .5 - n.g) * 2.;
    normXY += w * (tn * rot);
    alb += w * a;
  }

  // Samples albedo (rgb) + cavity (a) and tangent normal (normXY) on a 2D plane
  // with seamless stochastic hex-tiling.
  vec4 hexPbr(vec2 uv, vec2 dx, vec2 dy, float layer, out vec2 normXY){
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
    hexTap(uv, dx, dy, v1, layer, bw.x, alb, normXY);
    hexTap(uv, dx, dy, v2, layer, bw.y, alb, normXY);
    hexTap(uv, dx, dy, v3, layer, bw.z, alb, normXY);
    return alb;
  }

  // Triplanar stochastic hex-tiling with world-space normal gradient output.
  // Drops negligible axes via sharpened weights w so flat/cardinal slopes only
  // evaluate 1-2 planes.
  vec4 triHexPbr(vec3 q, vec3 dqx, vec3 dqy, vec3 w, float layer, out vec3 grad){
    vec4 alb = vec4(0.);
    grad = vec3(0.);
    if(w.x > .05){
      vec2 n;
      alb += w.x * hexPbr(q.zy, dqx.zy, dqy.zy, layer, n);
      grad += w.x * vec3(0., n.y, n.x);
    }
    if(w.y > .05){
      vec2 n;
      alb += w.y * hexPbr(q.xz, dqx.xz, dqy.xz, layer, n);
      grad += w.y * vec3(n.x, 0., n.y);
    }
    if(w.z > .05){
      vec2 n;
      alb += w.z * hexPbr(q.xy, dqx.xy, dqy.xy, layer, n);
      grad += w.z * vec3(n.x, n.y, 0.);
    }
    return alb;
  }

  // Fast 1-tap-per-active-plane triplanar PBR for secondary detail octaves
  // (macro hex-tiling already breaks any large-scale repetition).
  vec4 triDetailPbr(vec3 q, vec3 dqx, vec3 dqy, vec3 w, float layer, out vec3 grad){
    vec4 alb = vec4(0.);
    grad = vec3(0.);
    if(w.x > .05){
      vec4 a = textureGrad(pbrAlbedo, vec3(q.zy, layer), dqx.zy, dqy.zy);
      vec4 n = textureGrad(pbrNormal, vec3(q.zy, layer), dqx.zy, dqy.zy);
      alb += w.x * a;
      grad += w.x * vec3(0., 1. - 2. * n.g, 2. * n.r - 1.);
    }
    if(w.y > .05){
      vec4 a = textureGrad(pbrAlbedo, vec3(q.xz, layer), dqx.xz, dqy.xz);
      vec4 n = textureGrad(pbrNormal, vec3(q.xz, layer), dqx.xz, dqy.xz);
      alb += w.y * a;
      grad += w.y * vec3(2. * n.r - 1., 0., 1. - 2. * n.g);
    }
    if(w.z > .05){
      vec4 a = textureGrad(pbrAlbedo, vec3(q.xy, layer), dqx.xy, dqy.xy);
      vec4 n = textureGrad(pbrNormal, vec3(q.xy, layer), dqx.xy, dqy.xy);
      alb += w.z * a;
      grad += w.z * vec3(2. * n.r - 1., 1. - 2. * n.g, 0.);
    }
    return alb;
  }
`
