import * as T from 'three'
import { NodeMaterial, QuadMesh, RenderTarget, type WebGPURenderer } from 'three/webgpu'
import {
  abs,
  clamp,
  cross,
  dot,
  float,
  floor,
  Fn,
  fract,
  If,
  int,
  ivec2,
  Loop,
  max,
  min,
  mix,
  normalize,
  perspectiveDepthToViewZ,
  screenCoordinate,
  smoothstep,
  step,
  sRGBTransferOETF,
  texture,
  textureLoad,
  textureSize,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  acesFilmicToneMapping,
} from 'three/tsl'
import { ign } from '../../tsl/atmosphere'
import type { VolumetricCloudsTSL } from '../../tsl/volumetric'
import { sceneColorFormat } from '../gpu'
import { visibility } from './occlusion'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any

// Single-sample modes apply edge AA to the complete image, including
// the instruments. Higher tiers use hardware multisampling instead.
export const postQuality = {
  low: null,
  medium: { taps: 6, spread: 8, samples: 1 },
  high: { taps: 10, spread: 12, samples: 4 },
  ultra: { taps: 14, spread: 16, samples: 4 },
} as const
export type PostQuality = keyof typeof postQuality

export type PrecipitationOverlay = (depth: T.DepthTexture) => {
  mesh: T.Mesh
  update(camera: T.PerspectiveCamera, exposure: number): void
  dispose(): void
}

export function createPost(renderer: WebGPURenderer, tier: PostQuality, precipitation?: PrecipitationOverlay) {
  const preset = postQuality[tier]
  if (!preset) return undefined

  const { taps, spread, samples } = preset
  const depthTex = new T.DepthTexture(1, 1, T.FloatType)
  depthTex.minFilter = T.NearestFilter
  depthTex.magFilter = T.NearestFilter

  // Single-sample HDR can use packed RGB. With MSAA, WebGPU needs an
  // alpha-bearing first target for foliage's alpha-to-coverage pipelines.
  const world = new RenderTarget(1, 1, {
    // Three derives the fragment output from format. The river and glass
    // need source alpha for blending even when storage only contains RGB.
    format: T.RGBAFormat,
    type: T.HalfFloatType,
    internalFormat: samples === 1 ? sceneColorFormat(renderer) : null,
    samples,
    depthTexture: depthTex,
  })
  const contact = new RenderTarget(1, 1, {
    format: T.RGFormat,
    type: T.HalfFloatType,
    depthBuffer: false,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  })
  const close = new RenderTarget(1, 1, {
    format: T.RGBAFormat,
    type: T.HalfFloatType,
    depthBuffer: false,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  })
  const wide = new RenderTarget(1, 1, {
    format: T.RGBAFormat,
    type: T.HalfFloatType,
    depthBuffer: false,
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
  })

  const placeholder = new T.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
  // Compile the same filtered reads used by both cloud targets. The
  // DataTexture default would bake unfiltered textureLoad calls here.
  placeholder.minFilter = placeholder.magFilter = T.LinearFilter
  placeholder.needsUpdate = true

  // Shared uniforms
  const contactRange = uniform(130)
  const raster = uniform(new T.Vector4(1, 1, 1, 1))
  const texel = raster.xy
  const worldSize = raster.zw
  const clipPlanes = uniform(new T.Vector2(0.45, 30000))
  const frustum = uniform(new T.Vector4(1, 1, 0, 0))
  const sunUV = uniform(new T.Vector3(0, 0, 0))
  const aspect = uniform(1)
  const exposure = uniform(0.93)
  const wxSnow = uniform(0)
  const wxHasSceneCloud = uniform(0)
  const wxMinBound = uniform(0)
  const wxSlabRel = uniform(new T.Vector2())
  const wxViewY = uniform(new T.Vector3())

  const worldColorTex = texture(world.texture)
  const contactTex = texture(contact.texture)
  const closeBloomTex = texture(close.texture)
  const wideBloomTex = texture(wide.texture)
  const skyCloudTex = texture(placeholder)
  const sceneCloudTex = texture(placeholder)
  // A clear-sky precompile may see the same neutral texel here. The
  // history of the sky and the depth-clipped cloud must stay independent.
  sceneCloudTex.mergeable = false

  const distanceAtPixel = Fn(([pixel]: [Vec2Node]) => {
    const d = textureLoad(depthTex, pixel).r
    // Near-lens pixels have no world-space depth. Exclude them from AO.
    return perspectiveDepthToViewZ(d, clipPlanes.x, clipPlanes.y).negate().mul(step(float(0.0003), d))
  })

  const luma = Fn(([c]: [Vec3Node]) => dot(c, vec3(0.2126, 0.7152, 0.0722)))

  // --- Pass 1: Half-res Golden-Angle Contact AO ---
  const aoMat = new NodeMaterial()
  aoMat.depthTest = false
  aoMat.depthWrite = false
  aoMat.toneMapped = false
  aoMat.fragmentNode = Fn(() => {
    // Keep the original centre for odd and even viewport sizes. Fetch the
    // slope neighbours by integer index, clamped to the same edge pixels.
    const pixel = floor(uv().div(texel))
    const center = pixel.add(0.5).mul(texel)
    const z = distanceAtPixel(ivec2(pixel))
    const aoOut = float(0).toVar()

    If(z.greaterThan(0).and(z.lessThan(contactRange)), () => {
      // Capture the surface frame outside the spiral. Lazy TSL expressions
      // first read in Loop otherwise rebuild both slopes on every tap.
      const ray = vec3(center.mul(frustum.xy).add(frustum.zw), float(-1)).toVar()
      const slopeX = (() => {
        const a = distanceAtPixel(ivec2(int(min(pixel.x.add(1), worldSize.x.sub(1))), int(pixel.y)))
        const b = distanceAtPixel(ivec2(int(max(pixel.x.sub(1), float(0))), int(pixel.y)))
        const fwd = abs(a.sub(z)).lessThanEqual(abs(b.sub(z)))
        const slope = fwd.select(vec2(a, a.sub(z)), vec2(b, z.sub(b)))
        return vec3(texel.x.mul(frustum.x).mul(slope.x), float(0), float(0)).add(ray.mul(slope.y))
      })()
      const slopeY = (() => {
        const a = distanceAtPixel(ivec2(int(pixel.x), int(min(pixel.y.add(1), worldSize.y.sub(1)))))
        const b = distanceAtPixel(ivec2(int(pixel.x), int(max(pixel.y.sub(1), float(0)))))
        const fwd = abs(a.sub(z)).lessThanEqual(abs(b.sub(z)))
        const slope = fwd.select(vec2(a, a.sub(z)), vec2(b, z.sub(b)))
        return vec3(float(0), texel.y.mul(frustum.y).mul(slope.x), float(0)).add(ray.mul(slope.y))
      })()
      const normal = normalize(cross(slopeY, slopeX)).toVar()

      const radius = min(float(1.65), texel.y.mul(64).mul(abs(frustum.y)).mul(z)).toVar()
      const invR2 = float(1).div(max(float(1e-5), radius.mul(radius))).toVar()
      const stepScale = radius.div(max(float(0.01), z)).div(abs(frustum.xy)).toVar()
      const invTexel = vec2(1).div(texel).toVar()
      // Rotate per-pixel spiral with IGN for noise-free, ring-free contact AO
      const ang = ign(screenCoordinate.xy).mul(6.2831853)
      const axis = vec2(ang.cos(), ang.sin()).toVar()
      const sum = float(0).toVar()

      Loop(taps, ({ i }) => {
        const t = i.toFloat().add(0.5).div(float(taps))
        const delta = axis.mul(t.mul(stepScale))
        const snapped = clamp(
          center.add(floor(delta.mul(invTexel).add(0.5)).mul(texel)),
          texel.mul(0.5),
          vec2(1).sub(texel.mul(0.5)),
        )
        const sampleZ = distanceAtPixel(ivec2(snapped.mul(worldSize)))
        const v = ray.mul(sampleZ.sub(z)).add(vec3(snapped.sub(center).mul(frustum.xy).mul(sampleZ), float(0)))
        const d2 = dot(v, v)
        const cosine = dot(v, normal).sub(0.002).div(d2.add(0.00001).sqrt())
        sum.addAssign(max(float(0), cosine.sub(0.09)).mul(max(float(0), float(1).sub(d2.mul(invR2)))))
        // Golden angle rotation matrix (-0.737369, 0.675490)
        const nx = axis.x.mul(-0.737369).sub(axis.y.mul(0.67549))
        const ny = axis.x.mul(0.67549).add(axis.y.mul(-0.737369))
        axis.assign(vec2(nx, ny))
      })

      const fade = float(1).sub(smoothstep(contactRange.mul(0.5), contactRange, z))
      aoOut.assign(min(float(0.44), sum.mul(float(2.4 / taps))).mul(fade))
    })

    return vec4(aoOut, z, float(0), float(1))
  })()

  // --- Pass 2: Quarter-res Bloom Prefilter (soft HDR knee) ---
  const brightMat = new NodeMaterial()
  brightMat.depthTest = false
  brightMat.depthWrite = false
  brightMat.toneMapped = false
  brightMat.fragmentNode = Fn(() => {
    const vUv = uv()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = vec2(1).div(vec2(textureSize(worldColorTex, int(0)) as any))
    const sampleBright = (coord: Vec2Node) => {
      const c = worldColorTex.sample(coord).level(float(0)).rgb
      const y = luma(c)
      const soft = clamp(y.sub(0.65), float(0), float(0.7))
      const weight = max(y.sub(1.0), soft.mul(soft).div(1.4)).div(max(float(0.001), y))
      return min(c.mul(weight), vec3(12))
    }
    const sum = sampleBright(vUv.sub(d))
      .add(sampleBright(vUv.add(d)))
      .add(sampleBright(vUv.add(vec2(d.x.negate(), d.y))))
      .add(sampleBright(vUv.add(vec2(d.x, d.y.negate()))))
    return vec4(sum.mul(0.25), float(1))
  })()

  // --- Pass 3: Wide Tent Bloom Blur ---
  const blurMat = new NodeMaterial()
  blurMat.depthTest = false
  blurMat.depthWrite = false
  blurMat.toneMapped = false
  blurMat.fragmentNode = Fn(() => {
    const vUv = uv()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = vec2(1).div(vec2(textureSize(closeBloomTex, int(0)) as any))
    const sum = closeBloomTex.sample(vUv.sub(d)).level(float(0)).rgb
      .add(closeBloomTex.sample(vUv.add(d)).level(float(0)).rgb)
      .add(closeBloomTex.sample(vUv.add(vec2(d.x.negate(), d.y))).level(float(0)).rgb)
      .add(closeBloomTex.sample(vUv.add(vec2(d.x, d.y.negate()))).level(float(0)).rgb)
      .add(closeBloomTex.sample(vUv).level(float(0)).rgb.mul(4))
    return vec4(sum.mul(0.125), float(1))
  })()

  // --- Pass 4: Unified Native 1:1 Finish Pass ---
  const finishMat = new NodeMaterial()
  finishMat.depthTest = false
  finishMat.depthWrite = false
  finishMat.toneMapped = false // We apply ACES Filmic explicitly after grading + dither.

  const dust = (p: Vec2Node) => {
    const pv = vec2(p)
    const cell = floor(pv)
    const h = fract(vec3(cell.x, cell.y, cell.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar()
    h.addAssign(dot(h, vec3(h.y, h.z, h.x).add(33.33)))
    h.assign(fract(vec3(h.x.add(h.x), h.x.add(h.y), h.y.add(h.z)).mul(vec3(h.z, h.y, h.x))))
    const r = fract(pv).sub(vec2(0.25).add(h.xy.mul(0.5)))
    return h.z.mul(h.z).mul(float(1).sub(smoothstep(float(0.001), float(0.045), dot(r, r))))
  }

  const bilateralAO = (coord: Vec2Node, z: FloatNode) => {
    const out = float(0).toVar()
    If(z.greaterThan(0).and(z.lessThan(contactRange)), () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const size = vec2(textureSize(contactTex, int(0)) as any)
      const pixel = vec2(coord.mul(size).sub(0.5))
      const f = fract(pixel)
      // Centre on the four-tap footprint so hardware coordinate rounding
      // cannot pick different neighbours at exact 2:1 or 3:1 pixel ratios.
      const point = floor(pixel).add(1).div(size)
      const ao = contactTex.sample(point).gather(0)
      const depth = contactTex.sample(point).gather(1)
      // WebGPU gathers in (+0,+1), (+1,+1), (+1,+0), (+0,+0) order.
      const left = float(1).sub(f.x), top = float(1).sub(f.y)
      const bilinear = vec4(left, f.x, f.x, left).mul(vec4(f.y, f.y, top, top))
      const dz = depth.sub(z).div(float(0.035).add(z.mul(0.012)))
      const weights = bilinear.div(dz.mul(dz).add(1))
      out.assign(dot(ao, weights).div(max(float(0.08), dot(weights, vec4(1)))))
    })
    return out
  }

  const applySceneCloud = (cIn: Vec3Node, coord: Vec2Node, z: FloatNode) => {
    const out = cIn.toVar()
    const skyCut = clipPlanes.y.mul(0.97)
    If(wxHasSceneCloud.greaterThan(float(0.5)).and(z.lessThan(skyCut)).and(z.greaterThan(wxMinBound)), () => {
      const dy = z.mul(wxViewY.x.mul(coord.x).add(wxViewY.y.mul(coord.y)).add(wxViewY.z))
      const insideSlab = max(float(0), dy).greaterThan(wxSlabRel.x).and(min(float(0), dy).lessThan(wxSlabRel.y))
      If(insideSlab, () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const qSize = vec2(textureSize(sceneCloudTex, int(0)) as any)
        const stepQ = vec2(1).div(qSize)
        const px = vec2(coord.mul(qSize).sub(0.5))
        const cell = floor(px)
        const qMax = qSize.sub(1)
        const uv00 = clamp(cell, vec2(0), qMax).add(0.5).mul(stepQ)
        const uv11 = clamp(cell.add(vec2(1, 1)), vec2(0), qMax).add(0.5).mul(stepQ)
        const uv10 = vec2(uv11.x, uv00.y)
        const uv01 = vec2(uv00.x, uv11.y)

        // Use the very same depth rays that clipped the four cloud
        // columns. The AO buffer has different sample centres (1/3 or
        // 1/2 vs 1/4), which left gaps along the rims of snowy peaks.
        // Both centres lie at least half a cloud texel inside the frame.
        // The quarter-world-texel bias stays inside even on a 1 px axis.
        const p00 = ivec2(uv00.add(texel.mul(0.25)).mul(worldSize))
        const p11 = ivec2(uv11.add(texel.mul(0.25)).mul(worldSize))
        const z00 = distanceAtPixel(p00)
        const z10 = distanceAtPixel(ivec2(p11.x, p00.y))
        const z01 = distanceAtPixel(ivec2(p00.x, p11.y))
        const z11 = distanceAtPixel(p11)

        const tol = z.mul(0.08).add(12)
        const zMax = max(max(z00, z10), max(z01, z11))
        const dMax = max(max(abs(z00.sub(z)), abs(z10.sub(z))), max(abs(z01.sub(z)), abs(z11.sub(z))))

        If(zMax.lessThan(skyCut).and(dMax.lessThan(tol.mul(0.25))), () => {
          const sc = sceneCloudTex.sample(coord).level(float(0))
          out.assign(cIn.mul(sc.a).add(sc.rgb))
        }).Else(() => {
          // Force these two computations outside the four masked taps.
          const f = fract(px).toVar()
          const invTol = float(1).div(tol).toVar()
          const sum = vec4(0).toVar()
          const wSum = float(0).toVar()
          const accum = (tapZ: FloatNode, tapUv: Vec2Node, bw: FloatNode) => {
            If(tapZ.lessThan(skyCut), () => {
              const dz = tapZ.sub(z).mul(invTol)
              const w = bw.div(float(1).add(dz.mul(dz)))
              sum.addAssign(sceneCloudTex.sample(tapUv).level(float(0)).mul(w))
              wSum.addAssign(w)
            })
          }
          accum(z00, uv00, float(1).sub(f.x).mul(float(1).sub(f.y)))
          accum(z10, uv10, f.x.mul(float(1).sub(f.y)))
          accum(z01, uv01, float(1).sub(f.x).mul(f.y))
          accum(z11, uv11, f.x.mul(f.y))
          If(wSum.greaterThan(float(1e-4)), () => {
            const sc = sum.div(wSum)
            out.assign(cIn.mul(sc.a).add(sc.rgb))
          })
        })
      })
    })
    return out
  }

  finishMat.fragmentNode = Fn(() => {
    const vUv = uv()
    const cRaw = worldColorTex.sample(vUv).level(float(0)).rgb
    // Edge AA and the later depth-aware effects share this exact pixel.
    const z = distanceAtPixel(ivec2(screenCoordinate.xy)).toVar()
    const c = cRaw.toVar()
    // Crisp single-pass sub-pixel edge AA on high-contrast silhouettes when world is 1x sampled
    if (samples === 1) {
      // Three-quarter-texel probes also see the horizontal and vertical
      // neighbours of a thin diagonal wire. Keep the original footprint
      // on the near-lens layer (including instrument lettering).
      const cabin = step(z, float(0))
      const probe = texel.mul(mix(float(0.75), float(1), cabin))
      const cNW = worldColorTex.sample(vUv.add(vec2(probe.x.negate(), probe.y.negate()))).level(float(0)).rgb
      const cNE = worldColorTex.sample(vUv.add(vec2(probe.x, probe.y.negate()))).level(float(0)).rgb
      const cSW = worldColorTex.sample(vUv.add(vec2(probe.x.negate(), probe.y))).level(float(0)).rgb
      const cSE = worldColorTex.sample(vUv.add(probe)).level(float(0)).rgb
      const lM = luma(cRaw)
      const lNW = luma(cNW)
      const lNE = luma(cNE)
      const lSW = luma(cSW)
      const lSE = luma(cSE)
      const lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)))
      const lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)))
      const lRange = lMax.sub(lMin)
      If(lRange.greaterThan(max(float(0.045), lMax.mul(0.14))), () => {
        const dir = vec2(lNW.add(lNE).sub(lSW.add(lSE)).negate(), lNW.add(lSW).sub(lNE.add(lSE)))
        const dirReduce = max(lNW.add(lNE).add(lSW).add(lSE).mul(0.03125), float(1 / 128))
        // Follow long shallow edges up to 1.5 pixels in either direction.
        // Shorten the reach for diagonals and poorly defined gradients.
        const minor = min(abs(dir.x), abs(dir.y))
        const major = max(abs(dir.x), abs(dir.y))
        const scale = mix(max(major.mul(0.5), minor.add(lRange.mul(0.5))), minor.add(dirReduce), cabin)
        const span = mix(float(0.75), float(0.1667), cabin)
        const stepUv = clamp(dir.mul(float(1).div(scale)), vec2(-2), vec2(2)).mul(texel).mul(span)
        const cA = worldColorTex.sample(vUv.add(stepUv)).level(float(0)).rgb
        const cB = worldColorTex.sample(vUv.sub(stepUv)).level(float(0)).rgb
        const blendCol = cA.add(cB).mul(0.5)
        const lBlend = luma(blendCol)
        const inRange = lBlend.greaterThanEqual(lMin).and(lBlend.lessThanEqual(lMax))
        const filtered = mix(cRaw, blendCol, mix(float(2 / 3), float(1), cabin))
        // The sky contains its clouds already. Blending an uncovered
        // mountain tap into it here would reveal the summit through fog.
        const edge = inRange.select(filtered, cRaw).toVar()
        If(wxHasSceneCloud.greaterThan(0.5).and(z.greaterThanEqual(clipPlanes.y.mul(0.97))), () => {
          edge.assign(mix(cRaw, edge, skyCloudTex.sample(vUv).level(float(0)).a))
        })
        c.assign(edge)
      })
    }

    // Contact AO (depth-aware bilateral)
    c.mulAssign(float(1).sub(bilateralAO(vUv, z)))

    // One cloud reconstruction for clear skies and blowing snow. Keep
    // the early-out for fully opaque whiteout without compiling a second
    // copy of the four depth rays and their bilateral fallback.
    const whiteout = vec4(0).toVar()
    If(wxHasSceneCloud.greaterThan(0.5).and(wxSnow.greaterThan(0.7)).and(z.greaterThan(450)), () => {
      const sky = skyCloudTex.sample(vUv).level(float(0))
      const weight = smoothstep(float(0.7), float(1), wxSnow)
        .mul(smoothstep(float(450), float(900), z))
        .mul(float(1).sub(smoothstep(float(0.012), float(0.035), sky.a)))
      const opaque = sky.rgb.div(max(float(0.001), float(1).sub(sky.a)))
      whiteout.assign(vec4(opaque, weight))
    })
    If(whiteout.a.lessThan(1), () => {
      c.assign(applySceneCloud(c, vUv, z))
    })
    If(whiteout.a.greaterThan(0), () => { c.assign(mix(c, whiteout.rgb, whiteout.a)) })

    // Natural filmic bloom + windshield sun veiling glare
    const spill = mix(closeBloomTex.sample(vUv).level(float(0)).rgb, wideBloomTex.sample(vUv).level(float(0)).rgb, float(0.64))
    c.addAssign(spill.mul(0.095))

    // Every fragment sees the same sun and the same bloom sample. Compute
    // their combined energy once per full-screen vertex, without interpolation.
    const sunLuma = luma(closeBloomTex.sample(sunUV.xy).level(float(0)).rgb)
    const glare = varying(sunUV.z.mul(smoothstep(float(0.09), float(0.7), sunLuma)))
      .setInterpolation(T.InterpolationSamplingType.FLAT)
    If(glare.greaterThan(float(0)), () => {
      const p = vec2(aspect, float(1)).mul(vUv.sub(sunUV.xy))
      const pane = vec2(aspect, float(1)).mul(vUv.sub(0.5))
      const veil = float(0.023).add(dust(pane.mul(39)).mul(0.055)).add(dust(pane.mul(13)).mul(0.026))
      const glareCol = vec3(1.0, 0.78, 0.48).mul(glare.mul(veil).div(float(1).add(dot(p, p).mul(14))))
      c.addAssign(glareCol)
    })

    // Filmic Alaskan color grade: cool skylight shadows, warm straw sun highlights
    const y = luma(c)
    // Recover texture below the steep toe of the display curve. Scale
    // by luminance so black stays black and the sky and gauges stay put.
    const toe = float(0.018).div(max(float(0), y).add(0.016)).mul(float(1).sub(smoothstep(float(0.03), float(0.23), y)))
    c.assign(mix(vec3(y), c, float(1.03)).mul(toe.add(1)))
    c.mulAssign(mix(vec3(0.904, 0.942, 0.997), vec3(1.055, 1.017, 0.975), smoothstep(float(0.06), float(0.54), y)))

    // Gentle natural lens vignette
    const r = vUv.sub(0.5)
    const r2 = dot(r, r)
    c.mulAssign(float(1).sub(r2.mul(r2).mul(0.58)))

    // ACES Filmic tone mapping -> sRGB transfer -> IGN dither to eliminate 8-bit banding
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mapped = sRGBTransferOETF(acesFilmicToneMapping(c, exposure) as any) as any
    const dither = ign(screenCoordinate.xy).sub(0.5).div(255)
    return vec4(clamp(mapped.add(dither), vec3(0), vec3(1)), float(1))
  })()

  const aoQuad = new QuadMesh(aoMat)
  const brightQuad = new QuadMesh(brightMat)
  const blurQuad = new QuadMesh(blurMat)
  const finishQuad = new QuadMesh(finishMat)
  // Precipitation is translucent. Compositing clouds after the particles
  // treats them as if they were on the distant terrain behind them.
  // Draw the same particles in the final pass with the original depth.
  const drops = precipitation?.(depthTex)
  if (drops) finishQuad.add(drops.mesh)

  function resize(width: number, height: number) {
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    const aoDiv = w > 2400 ? 3 : 2
    world.setSize(w, h)
    contact.setSize(Math.max(1, Math.ceil(w / aoDiv)), Math.max(1, Math.ceil(h / aoDiv)))
    close.setSize(Math.max(1, Math.ceil(w / 4)), Math.max(1, Math.ceil(h / 4)))
    wide.setSize(Math.max(1, Math.ceil(w / spread)), Math.max(1, Math.ceil(h / spread)))
    raster.value.set(1 / w, 1 / h, w, h)
    aspect.value = w / h
  }

  function render(
    camera: T.PerspectiveCamera,
    cockpit: boolean,
    direction: T.Vector3,
    intensity: number,
    clouds?: VolumetricCloudsTSL,
    onPass?: (name: 'volumetrics' | 'postAo' | 'postBloom' | 'postFinish') => void,
  ) {
    contactRange.value = Math.min(130, (visibility.get(camera) ?? Infinity) * 0.4)
    clipPlanes.value.set(camera.near, camera.far)
    const p = camera.projectionMatrix.elements
    // QuadMesh uv().y is 0 at top of screen (+NDC Y) and 1 at bottom (-NDC Y) in WebGPU.
    frustum.value.set(2 / p[0], -2 / p[5], (p[8] - 1) / p[0], (p[9] + 1) / p[5])
    exposure.value = renderer.toneMappingExposure

    sunUV.value.copy(direction).transformDirection(camera.matrixWorldInverse)
    const facing = -sunUV.value.z
    if (cockpit && facing > 0) {
      sunUV.value.applyMatrix4(camera.projectionMatrix).multiplyScalar(0.5).addScalar(0.5)
      sunUV.value.y = 1 - sunUV.value.y
      const margin = Math.min(sunUV.value.x, sunUV.value.y, 1 - sunUV.value.x, 1 - sunUV.value.y)
      sunUV.value.z = T.MathUtils.smoothstep(margin, 0, 0.1) * T.MathUtils.smoothstep(intensity, 0.4, 3.5)
    } else {
      sunUV.value.z = 0
    }

    if (clouds) {
      onPass?.('volumetrics')
      const active = clouds.renderScene(renderer, camera, depthTex, world.width, world.height)
      if (active) {
        wxSnow.value = clouds.whiteout
        skyCloudTex.value = clouds.skyTexture
        sceneCloudTex.value = clouds.sceneTexture
        wxHasSceneCloud.value = 1
        wxMinBound.value = clouds.minBound
        wxSlabRel.value.copy(clouds.slabRel)
        wxViewY.value.set(
          clouds.camRight.y * frustum.value.x,
          clouds.camUp.y * frustum.value.y,
          clouds.camRight.y * frustum.value.z + clouds.camUp.y * frustum.value.w + clouds.camFwd.y,
        )
      } else {
        wxHasSceneCloud.value = 0
      }
    } else {
      wxHasSceneCloud.value = 0
    }

    const prevClear = renderer.autoClear
    renderer.autoClear = false
    try {
      onPass?.('postAo')
      renderer.setRenderTarget(contact)
      aoQuad.render(renderer)

      onPass?.('postBloom')
      renderer.setRenderTarget(close)
      brightQuad.render(renderer)
      renderer.setRenderTarget(wide)
      blurQuad.render(renderer)

      onPass?.('postFinish')
      renderer.setRenderTarget(null)
      drops?.update(camera, exposure.value)
      finishQuad.render(renderer)
    } finally {
      renderer.autoClear = prevClear
    }
  }

  async function precompile(signal?: AbortSignal) {
    if (!renderer.compileAsync || signal?.aborted) return
    const prevTarget = renderer.getRenderTarget?.() ?? null
    try {
      renderer.setRenderTarget(contact)
      await renderer.compileAsync(aoQuad, aoQuad.camera)
      if (signal?.aborted) return
      renderer.setRenderTarget(close)
      await renderer.compileAsync(brightQuad, brightQuad.camera)
      if (signal?.aborted) return
      renderer.setRenderTarget(wide)
      await renderer.compileAsync(blurQuad, blurQuad.camera)
      if (signal?.aborted) return
      renderer.setRenderTarget(null)
      await renderer.compileAsync(finishQuad, finishQuad.camera)
    } finally {
      renderer.setRenderTarget(prevTarget)
    }
  }

  function dispose() {
    drops?.dispose()
    world.dispose()
    depthTex.dispose()
    contact.dispose()
    close.dispose()
    wide.dispose()
    placeholder.dispose()
    aoMat.dispose()
    brightMat.dispose()
    blurMat.dispose()
    finishMat.dispose()
  }

  return { world, resize, render, precompile, dispose }
}
