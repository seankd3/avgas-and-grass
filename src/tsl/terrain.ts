import * as T from 'three'
import { MeshBasicNodeMaterial, MeshLambertNodeMaterial } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  Fn,
  fract,
  If,
  length,
  log2,
  mat3,
  max,
  min,
  mix,
  normalLocal,
  normalize,
  output,
  positionLocal,
  positionView,
  sin,
  smoothstep,
  sqrt,
  step,
  struct,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { chord, leadingZ, span } from '../airframe/planform'
import { braidAxis, braidMouth, braids } from '../land'
import { canopyLift, cells } from '../env/patch'
import { rootSize } from '../env/alpine/horizon'
import { shadeSpan } from '../env/shade'
import type { WeatherTSL } from './atmosphere'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec4Node = any

export type TerrainFields = {
  hydro: T.DataTexture
  surface: T.DataTexture
  relief: T.DataTexture
  dispose(): void
}

export type TerrainMaterialParams = {
  field: T.Texture
  shadows: T.Texture
  crowns: T.Texture
  bed: T.DataArrayTexture
  joints: T.Texture
  ridges: T.Texture
  pbrAlbedo: T.DataArrayTexture
  pbrNormal: T.DataArrayTexture
  sunDir: T.Vector3
  fields?: TerrainFields
  wx?: WeatherTSL
}

const RIDGE_SIDE = 256
const RIDGE_STEP = rootSize / cells
const RIDGE_METRES = 16

/**
 * Lambert terrain with material-dependent specular highlights. Cloud shadow
 * arrives through the sun, aerial perspective through the lifted vertex grid.
 */
export function createTerrainMaterial(params: TerrainMaterialParams) {
  const material = new MeshLambertNodeMaterial({
    fog: !params.wx,
  })

  const uSunDir = uniform(params.sunDir)
  const uSnowlineShift = uniform(0)
  const uRiverStage = uniform(0)
  const uAov = uniform(0)

  const fieldTex = texture(params.field)
  const shadowsTex = texture(params.shadows)
  const crownsTex = texture(params.crowns)
  const bedTex = texture(params.bed)
  const jointsTex = texture(params.joints)
  const ridgesTex = texture(params.ridges)
  const pbrAlbedoTex = texture(params.pbrAlbedo)
  const pbrNormalTex = texture(params.pbrNormal)

  const hasFields = !!params.fields
  const placeholder2D = new T.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1)
  placeholder2D.needsUpdate = true
  const hydroTex = texture(params.fields?.hydro ?? placeholder2D)
  const surfaceTex = texture(params.fields?.surface ?? placeholder2D)
  const worldReliefTex = texture(params.fields?.relief ?? placeholder2D)

  // Isotropic mip selection is invariant under rotation. Choose once per
  // footprint, then share the level across the matching colour and relief
  // scans. The close gravel bed retains its full anisotropic gradients.
  const footprint = (dx: Vec2Node, dy: Vec2Node) =>
    log2(max(float(1e-16), max(dot(dx, dx), dot(dy, dy)))).mul(0.5)
  // The paired scans have a fixed pitch until their placeholders are
  // replaced. Avoid repeating the dimension query and log in every plane.
  const scanBias = uniform(Math.log2(params.pbrAlbedo.image.width))

  // Live weather uniforms (optional when terrain is tested standalone without skyDome)
  const uWxSnow = params.wx ? params.wx.uniforms.snow : uniform(0)
  const uWxWet = params.wx ? params.wx.uniforms.haze.z : uniform(0)
  const uWxLight = params.wx ? params.wx.uniforms.light : uniform(new T.Color(1, 1, 1))
  const uWxSun = params.wx ? params.wx.uniforms.sun : uSunDir
  const uSunRad = params.wx ? params.wx.uniforms.sunRadiance : uniform(new T.Color(2, 2, 2))

  // Varyings passed from vertex to fragment stage
  const vSpecies = varying(vec4(0), 'vTerSpecies')
  const vLightResp = varying(vec2(1, 0), 'vTerLightResp')
  const vGround = varying(vec3(0), 'vTerGround')
  const vUp = varying(vec3(0, 1, 0), 'vTerUp')
  const vLand = varying(vec4(0), 'vTerLand')
  const vStrip = varying(vec4(0), 'vTerStrip')
  const vBraid = varying(vec4(0), 'vTerBraid')
  const vAir = varying(vec4(0, 0, 0, 1), 'vTerAir')

  // Helper: height-based blend biasing only the transition zone
  const heightSplat = Fn(([cover, rise, fade]: [FloatNode, FloatNode, FloatNode]) => {
    const edge = cover.add(clamp(rise, float(-0.26), float(0.26)))
    return mix(cover, smoothstep(float(0.27), float(0.73), edge), fade)
  }).setLayout({
    name: 'ggHeightSplat',
    type: 'float',
    inputs: [
      { name: 'cover', type: 'float' },
      { name: 'rise', type: 'float' },
      { name: 'fade', type: 'float' },
    ],
  })

  // Helper: stochastic hex-tiling hash
  const pbrHash = Fn(([p]: [Vec2Node]) => {
    const q = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar()
    q.addAssign(dot(q, vec3(q.y, q.z, q.x).add(33.33)))
    return fract(vec3(q.x.add(q.x), q.x.add(q.y), q.y.add(q.z)).mul(vec3(q.z, q.y, q.x)))
  }).setLayout({
    name: 'ggPbrHash',
    type: 'vec3',
    inputs: [{ name: 'p', type: 'vec2' }],
  })

  const HexSample = struct({
    alb: 'vec4',
    nrm: 'vec2',
  })

  // Unified derivative-safe Mikkelsen stochastic hex-tiling over DataArrayTexture.
  // Evaluates the hex grid, cell hashes, and cos/sin rotations ONCE to fetch both
  // albedo+cavity and un-rotated tangent normal in a single pass.
  const hexPbrPair = Fn(([uvIn, lod, layer]: [Vec2Node, FloatNode, FloatNode]) => {
    const u = vec2(uvIn).toVar()
    const uvs = u.mul(1.7320508)
    const sk = vec2(uvs.x.sub(uvs.y.mul(0.57735027)), uvs.y.mul(1.15470054))
    const id = floor(sk)
    const f = fract(sk)
    // The middle corner is on the side of the larger coordinate.
    // Distance to the diagonal gives its weight in either triangle.
    const upper = step(f.x, f.y)
    const v1 = id
    const v2 = id.add(vec2(float(1).sub(upper), upper))
    const v3 = id.add(vec2(1, 1))
    const bw0 = vec3(float(1).sub(max(f.x, f.y)), abs(f.x.sub(f.y)), min(f.x, f.y))
    const bw2 = bw0.mul(bw0)
    const bw6 = bw2.mul(bw2).mul(bw2)
    const bw = bw6.div(max(float(1e-4), bw6.x.add(bw6.y).add(bw6.z))).toVar()

    const alb = vec4(0).toVar()
    const nrm = vec2(0).toVar()
    const tap = (cell: Vec2Node, w: FloatNode) => {
      If(w.greaterThan(float(0.04)), () => {
        const h = pbrHash(cell).toVar()
        const ang = h.z.mul(6.2831853)
        const c = cos(ang).toVar()
        const s = sin(ang).toVar()
        const ruv = vec2(c.mul(u.x).sub(s.mul(u.y)), s.mul(u.x).add(c.mul(u.y))).add(h.xy)
        alb.addAssign(pbrAlbedoTex.sample(ruv).depth(layer).level(lod).mul(w))
        const n = pbrNormalTex.sample(ruv).depth(layer).level(lod)
        const tn = vec2(n.r.sub(0.5), float(0.5).sub(n.g)).mul(2)
        nrm.addAssign(vec2(tn.x.mul(c).add(tn.y.mul(s)), tn.x.mul(s.negate()).add(tn.y.mul(c))).mul(w))
      })
    }
    tap(v1, bw.x)
    tap(v2, bw.y)
    tap(v3, bw.z)
    return HexSample(alb, nrm)
  })

  // Braid plain frame (vertex)
  const braidShapes = braids.map((b) => [
    +(2 * Math.PI * b.period).toFixed(2),
    Math.sign(b.amp),
    +(24 + 0.12 * b.half).toFixed(2),
    +(4 + 0.06 * b.half).toFixed(2),
  ])

  const computeBarPlain = Fn(([p]: [Vec2Node]) => {
    const z = p.y
    const out = vec3(0).toVar()
    const inBounds = abs(p.x.sub(braidAxis.x))
      .lessThanEqual(float(1700))
      .and(z.greaterThanEqual(float(braidAxis.rise[0])))
      .and(z.lessThanEqual(float(braidAxis.fall[1])))
    If(inBounds, () => {
      const spread = smoothstep(float(braidAxis.rise[0]), float(braidAxis.rise[1]), z).mul(
        float(1).sub(smoothstep(float(braidAxis.fall[0]), float(braidAxis.fall[1]), z)),
      )
      const center = mix(
        float(braidAxis.x).add(float(braidAxis.swing).mul(sin(z.div(float(braidAxis.period))))),
        float(braidAxis.x),
        spread,
      )
      out.assign(vec3(spread.mul(float(1).sub(smoothstep(float(780), float(1020), abs(p.x.sub(center))))), center, spread))
    })
    return out
  }).setLayout({
    name: 'ggBarPlain',
    type: 'vec3',
    inputs: [{ name: 'p', type: 'vec2' }],
  })

  const computeBarFrame = Fn(([p]: [Vec2Node]) => {
    const plain = computeBarPlain(p)
    const zone = plain.x
    const center = plain.y
    const spread = plain.z
    const z = p.y
    const out = vec4(0).toVar()
    If(zone.greaterThan(float(0)), () => {
      const mouth = float(braidMouth.widen).mul(smoothstep(float(braidMouth.start), float(braidMouth.end), z))
      const d = float(0).toVar()
      const swing = float(0).toVar()
      const bank = float(1e9).toVar()
      const id = float(0).toVar()
      const k = vec4(0).toVar()
      braids.forEach((b, i) => {
        const si = sin(z.div(float(b.period)))
        const di = p.x.sub(center.add(spread.mul(float(b.offset).add(float(b.amp).mul(si)))))
        const bi = abs(di).sub(float(b.half)).sub(mouth)
        const sh = vec4(braidShapes[i][0], braidShapes[i][1], braidShapes[i][2], braidShapes[i][3])
        if (i === 0) {
          d.assign(di)
          swing.assign(si)
          bank.assign(bi)
          id.assign(0)
          k.assign(sh)
        } else {
          If(bi.lessThan(bank), () => {
            d.assign(di)
            swing.assign(si)
            bank.assign(bi)
            id.assign(i * 17)
            k.assign(sh)
          })
        }
      })
      If(bank.lessThanEqual(float(80)), () => {
        const side = d.lessThan(float(0)).select(k.y, k.y.negate())
        const warp = sin(z.div(730).add(p.x.div(410))).mul(40).add(sin(z.div(190).sub(p.x.div(260))).mul(15))
        const q = z.add(warp).div(k.x).add(side.greaterThan(float(0)).select(float(0), float(0.5)))
        const t = fract(q).mul(2).sub(0.3).div(0.95)
        const h = fract(floor(q).mul(2).add(step(float(0), side)).add(id).mul(0.618034).add(0.9))
        const body = smoothstep(float(0), float(0.05), t).mul(float(1).sub(smoothstep(float(0.93), float(1), t)))
        const w = k.z.mul(float(0.7).add(h.mul(0.6))).mul(sqrt(smoothstep(float(0), float(0.12), t))).mul(max(float(1).sub(t.mul(t)), float(0)))
        const old = body.mul(w.mul(1.2).add(k.w.mul(sqrt(clamp(float(1).sub(t), float(0), float(1))))))
        const midBar = t.greaterThan(float(0.1)).and(t.lessThan(float(0.8)))
        const swaleOrCut = midBar.select(
          step(float(0.5), h).mul(float(1.5).add(h.mul(1.5))),
          smoothstep(float(0.2), float(0.7), side.mul(swing).negate()).mul(float(1).sub(body)).negate(),
        )
        out.assign(vec4(w.mul(step(float(0.2), h)).mul(zone), old.mul(zone), t, zone.mul(swaleOrCut)))
      })
    })
    return out
  })

  // Establish the nearest surface before the expensive biome and rock
  // shader. Both passes must use the same camera-dependent tree height.
  const canopyBlend = (dist: FloatNode) => smoothstep(float(350), float(980), dist)
  const loft = Fn(() => {
    const pos = positionLocal.toVar()
    const grove = attribute('grove', 'vec4')
    const biome = attribute('biome', 'vec4')
    const distant = canopyBlend(length(cameraPosition.sub(pos)))
    pos.y.addAssign(distant.mul(biome.z).mul(float(canopyLift).add(min(float(0), grove.x).mul(8))))
    return pos
  })
  const depth = new MeshBasicNodeMaterial({ fog: false, colorWrite: false })
  depth.positionNode = loft()

  // --- Vertex Stage ---
  material.positionNode = Fn(() => {
    const pos = positionLocal.toVar()
    const grove = attribute('grove', 'vec4')
    const biome = attribute('biome', 'vec4')
    const airfield = attribute('airfield', 'vec4')


    // Horizon ridge self-shadowing & sky basin AO
    const uvRidge = pos.xz.div(float(RIDGE_STEP)).add(0.5).div(float(RIDGE_SIDE))
    const heightScale = float(RIDGE_METRES * 255)
    const basin = ridgesTex.sample(uvRidge).level(float(3)).r.mul(heightScale).sub(pos.y)
    const skyAO = float(1).sub(smoothstep(float(4), float(310), basin).mul(0.5)).sub(clamp(grove.z, float(0), float(1)).mul(0.24))

    const azLen = max(float(0.001), length(uSunDir.xz))
    const march = uSunDir.xz.div(azLen.mul(float(RIDGE_SIDE * RIDGE_STEP)))
    const rLip = ridgesTex.sample(uvRidge.add(march.mul(240))).level(float(0)).r.mul(heightScale).sub(pos.y).div(240)
    const rNear = ridgesTex.sample(uvRidge.add(march.mul(512))).level(float(0)).r.mul(heightScale).sub(pos.y).div(512)
    const rMid = ridgesTex.sample(uvRidge.add(march.mul(1280))).level(float(0)).r.mul(heightScale).sub(pos.y).div(1280)
    const rSum = ridgesTex.sample(uvRidge.add(march.mul(3072))).level(float(1)).r.mul(heightScale).sub(pos.y).div(3072)
    const rMas = ridgesTex.sample(uvRidge.add(march.mul(5800))).level(float(2)).r.mul(heightScale).sub(pos.y).div(5800)
    const rise = max(rLip, max(rNear, max(rMid, max(rSum, rMas))))
    const ridgeShadow = smoothstep(float(-0.038), float(0.062), rise.sub(uSunDir.y.div(azLen)))
    vSpecies.assign(vec4(grove.x, grove.y, clamp(grove.z, float(-1), float(1)), ridgeShadow))
    const rim = params.wx ? params.wx.highLight(pos.y) : float(0)
    vLightResp.assign(vec2(skyAO, rim.mul(skyAO)))

    vGround.assign(positionLocal)
    vUp.assign(normalLocal)
    vLand.assign(biome)
    vStrip.assign(airfield)
    vBraid.assign(computeBarFrame(positionLocal.xz))
    const world = loft().toVar()
    if (params.wx) vAir.assign(params.wx.vertexAir(world))
    return world
  })()

  const TerrainSurface = struct({
    albedo: 'vec3',
    wNorm: 'vec3',
    ao: 'float',
    beam: 'float',
    emissive: 'vec3',
  })

  // --- Shared Fragment Surface Evaluation ---
  // Evaluate albedo, world normal, perceptual roughness, AO, and emissive/glint once per fragment.
  const evalTerrain = Fn(() => {
    const submerged = vGround.y.add(vLand.z.mul(10)).lessThan(float(-0.24).add(min(uRiverStage, float(0))))
    const p = vGround.xz
    const dist = length(positionView)
    const axis = normalize(vUp).toVar()
    const worldCurv = vSpecies.z.toVar()
    const kind = floor(vStrip.w.mul(0.001))
    const delta = abs(vStrip.xy)
    const edge = delta.sub(vec2(vStrip.z, vStrip.w.sub(kind.mul(1000))))
    const boundary = kind.equal(float(1)).select(min(vLand.y, max(edge.x, edge.y)), vLand.y)
    // The existence of a strip attribute describes an entire terrain
    // tile. Only distance to the actual graded surface is continuous
    // when that tile splits or merges.
    const margin = kind.greaterThan(float(0)).select(min(vLand.y, max(edge.x, edge.y)), vLand.y)

    const upland = smoothstep(float(48), float(250), vGround.y)
    const st = p.add(mix(vec2(0.38, -0.69), vec2(0.16, -0.11), upland).mul(vGround.y))
    // TSL defers expressions until first use. Pin these derivatives before
    // any pixels in a quad take different material or distance branches.
    // All triplanar projections then share one footprint, even at a seam.
    const projected = vec4(0).toVar()
    projected.assign(vec4(dFdx(st), dFdy(st)))
    const stDx = projected.xy, stDy = projected.zw
    const gDx = dFdx(vGround).toVar()
    const gDy = dFdy(vGround).toVar()
    const pDx = gDx.xz, pDy = gDy.xz
    const yDx = gDx.y, yDy = gDy.y
    const heightPixel = min(float(1), abs(yDx).add(abs(yDy)))
    const metreLod = footprint(pDx, pDy).toVar()

    const regionUV = p.add(22020).div(44040)
    const regionLod = metreLod.add(Math.log2((params.fields?.hydro.image.width ?? 1) / 44040))
    const region = hasFields
      ? float(1).sub(smoothstep(float(21920), float(22000), max(abs(p.x), abs(p.y))))
      : float(0)

    if (hasFields) {
      If(submerged.not().and(region.greaterThan(float(0))).and(dist.greaterThan(float(180))), () => {
        const wRel = worldReliefTex.sample(regionUV).level(regionLod)
        const wNxz = wRel.rg.mul(2).sub(1)
        const wNy = sqrt(max(float(0.01), float(1).sub(dot(wNxz, wNxz))))
        const wAxis = normalize(vec3(wNxz.x, wNy, wNxz.y))
        const flatStrip = kind.greaterThan(float(0.5)).select(float(1).sub(smoothstep(float(-2), float(18), max(edge.x, edge.y))), float(0))
        const reliefBlend = region.mul(smoothstep(float(180), float(640), dist)).mul(float(1).sub(flatStrip))
        axis.assign(normalize(mix(axis, wAxis, reliefBlend)))
        const c20 = wRel.b.mul(2).sub(1)
        const c80 = wRel.a.mul(2).sub(1)
        worldCurv.assign(mix(worldCurv, clamp(c20.mul(0.65).add(c80.mul(0.75)), float(-1), float(1)), reliefBlend))
      })
    }

    const slope = axis.y
    const broad = vec4(0.5).toVar()
    If(submerged.not().and(boundary.greaterThan(float(-4))), () => {
      broad.assign(fieldTex.sample(st.div(1610)).grad(stDx.div(1610), stDy.div(1610)))
    })
    const drift = vec2(51, -65).mul(broad.b.sub(0.5)).mul(upland)
    const rough = submerged
      .select(vec4(0.5), fieldTex.sample(st.add(drift).div(171)).grad(stDx.div(171), stDy.div(171)))
      .toVar()
    const grain = vec4(0.5).toVar()
    const grit = vec4(0.5).toVar()
    If(submerged.not().and(dist.lessThan(float(1100))), () => {
      const habitat = p.add(vec2(7.9, -5.6).mul(rough.b.sub(0.5)))
      const gSample = fieldTex.sample(habitat.div(vec2(24.7, 38.9))).grad(pDx.div(vec2(24.7, 38.9)), pDy.div(vec2(24.7, 38.9)))
      grain.assign(mix(gSample, vec4(0.5), smoothstep(float(220), float(1100), dist)))
    })

    const gravel = submerged
      .select(float(0), float(1).sub(smoothstep(float(-1.1), float(3.8), boundary.add(grain.b.sub(0.5).mul(5)).add(grain.a.sub(0.5).mul(0.71)))))
      .toVar()

    const nearGround = float(0).toVar()
    const microShade = float(1).toVar()
    If(submerged.not().and(dist.lessThan(float(86))), () => {
      const scatter = vec2(2.4, -1.3).mul(rough.b.sub(0.5)).add(vec2(0.18, 0.44).mul(grain.b.sub(0.5)))
      const q = p.add(scatter)
      const bare = vLand.x.lessThan(float(9)).or(vGround.y.greaterThan(float(265))).or(kind.greaterThanEqual(float(3)).and(max(edge.x, edge.y).lessThan(float(1))))
      // Only parallax fades at the shoulder. The two beds have different
      // grain sizes, so switching the projected ray there would make it jump.
      // Graded aggregate tops out around 36 mm. Leave the larger stones
      // on the river bars and high slopes. Both sides of the shoulder
      // choose the same fixed scale for each layer, even on a mixed pixel.
      const mineralBed = bare.select(vec2(1, 0.36), vec2(gravel, 0.7))
      const coverage = mineralBed.x, chips = mineralBed.y
      const mineral = step(float(0.5), coverage)
      const dominance = smoothstep(float(0), float(0.22), abs(coverage.sub(0.5))).toVar()
      const contrast = float(1).sub(smoothstep(float(38), float(86), dist))
      const frequency = mix(float(0.5), chips, mineral)
      const turn = (v: Vec2Node) => vec2(v.x.mul(0.8).sub(v.y.mul(0.6)), v.x.mul(0.6).add(v.y.mul(0.8)))
      // The ray, blocker and final contact sample use the same rotated
      // footprint. Keep it intact for the anisotropic bed sampler.
      const rotated = turn(q).toVar()
      const tx = turn(pDx).toVar(), ty = turn(pDy).toVar()
      const uvBed = rotated.mul(frequency).toVar()
      const dx = tx.mul(frequency).toVar(), dy = ty.mul(frequency).toVar()

      const reliefFade = float(0).toVar()
      If(dist.lessThan(float(28)), () => {
        nearGround.assign(float(1).sub(smoothstep(float(16), float(28), dist)))
        reliefFade.assign(nearGround.mul(dominance).mul(smoothstep(float(0.62), float(0.9), slope)))
        const viewDir = normalize(cameraPosition.sub(vGround))
        uvBed.assign(fract(uvBed))
        // Project a raised chip toward the viewer in texture space.
        // Limit travel to a few filter footprints to avoid hopping across
        // several stones on a grazing ray. Refine the sampled height once.
        If(reliefFade.greaterThan(float(0)).and(dot(viewDir.xz, viewDir.xz).greaterThan(float(0.0001))), () => {
          const lateral = turn(viewDir.xz)
          // A smaller stone also sits lower. Keep travel proportional
          // to its width in texels, as for the low-sun blocker below.
          const slab = reliefFade.mul(mix(float(0.009 * 0.5), float(0.009 * 0.36), mineral)).div(max(abs(viewDir.y), float(0.25)))
          const footprint = max(float(1 / 1024), max(length(dx), length(dy)))
          const ray = lateral.mul(min(slab, footprint.mul(3.5).div(length(lateral))))
          const h0 = bedTex.sample(uvBed).depth(mineral).grad(dx, dy).b
          const uv1 = uvBed.add(ray.mul(h0.sub(0.5)))
          const h1 = bedTex.sample(uv1).depth(mineral).grad(dx, dy).b
          uvBed.addAssign(ray.mul(mix(h0, h1, float(0.56)).sub(0.5)))
        })
      })
      const sampled = bedTex.sample(uvBed).depth(mineral).grad(dx, dy).toVar()
      If(dist.lessThan(float(24)).and(reliefFade.greaterThan(float(0))).and(uSunDir.y.greaterThan(float(0))).and(uSunDir.y.lessThan(float(0.55))).and(vSpecies.w.lessThan(float(1))), () => {
        const sRot = vec2(uSunDir.x.mul(0.8).sub(uSunDir.z.mul(0.6)), uSunDir.x.mul(0.6).add(uSunDir.z.mul(0.8)))
        const blocker = bedTex.sample(uvBed.add(sRot.mul(0.003))).depth(mineral).grad(dx, dy).b
        const sh = smoothstep(float(0.035), float(0.24), blocker.sub(sampled.b).sub(uSunDir.y.mul(0.667)))
        microShade.subAssign(
          sh.mul(0.55).mul(reliefFade).mul(float(1).sub(smoothstep(float(16), float(24), dist))).mul(float(1).sub(smoothstep(float(0.28), float(0.55), uSunDir.y))),
        )
      })
      // The Cub only occludes skylight. Use the visible ground point so
      // each wheel lifts off independently, even on a sloping gravel bar.
      if (params.wx) {
        const { right, aft, leftHub, rightHub, tailHub } = params.wx.undercarriage
        const ground = vGround.sub(params.wx.uniforms.aircraftPos)
        const rangeSq = dot(ground, ground)
        If(leftHub.w.greaterThan(0).and(rangeSq.lessThan(81)), () => {
          // Projected solid angle of a sphere, narrowed across the axle.
          // Each hub stores its squared tyre radius in the fourth channel.
          const wheel = (hub: Vec4Node) => {
            const delta = hub.xyz.sub(ground)
            const across = dot(delta, right)
            const d2 = max(hub.w, dot(delta, delta).add(across.mul(across).mul(2.1)))
            return max(float(0), dot(axis, delta)).mul(hub.w).div(d2.mul(sqrt(d2)))
          }
          const tyres = max(wheel(tailHub), max(wheel(leftHub), wheel(rightHub)))
          // Finite strips approximate a long blocker. Its projected width
          // decreases with height and foreshortens along the local surface.
          const strip = (center: Vec3Node, radius: FloatNode) => {
            const delta = center.sub(ground)
            return max(float(0), dot(axis, delta)).mul(radius).div(dot(delta, delta).add(radius.mul(radius)))
          }
          const along = clamp(dot(ground, aft), -1.67, 3.96)
          const width = mix(float(0.48), float(0.14), smoothstep(0.74, 3.92, along))
          const belly = strip(aft.mul(along), width)
          const across = dot(ground, right)
          const station = clamp(across, -span + 0.5, span - 0.5)
          const center = right.mul(station).add(cross(aft, right).mul(1.07)).add(aft.mul(leadingZ + chord / 2))
          // From the tip only half of the long strip is still overhead.
          const tip = smoothstep(span - 2.4, span + 2.4, abs(across))
          const wing = strip(center, float(chord / 2)).mul(float(1).sub(tip.mul(0.8)))
          const open = float(1).sub(tyres.mul(0.84)).mul(float(1).sub(belly.mul(0.87))).mul(float(1).sub(wing.mul(0.79)))
          const fade = contrast.mul(float(1).sub(smoothstep(32, 81, rangeSq)))
          microShade.mulAssign(mix(float(1), open, fade))
        })
      }
      // Pay for the second layer only where the two materials meet. Keep
      // raised stones and curled leaves above the fines. At 50% coverage
      // the weights are complementary whichever layer was sampled first.
      If(dominance.lessThan(1), () => {
        const other = float(1).sub(mineral)
        const scale = mix(float(0.5), chips, other)
        const second = bedTex.sample(fract(rotated.mul(scale))).depth(other).grad(tx.mul(scale), ty.mul(scale))
        const weight = float(1).sub(dominance).mul(0.5)
        const rise = second.b.sub(sampled.b).mul(weight).mul(float(1).sub(weight)).mul(3.2)
        sampled.assign(mix(sampled, second, clamp(weight.add(rise), float(0), float(1))))
      })
      // Un-rotate bed tangent normal
      const gxy = sampled.rg.sub(0.5)
      // Compute both components before changing either source lane.
      sampled.rg.assign(vec2(
        gxy.x.mul(0.8).add(gxy.y.mul(0.6)),
        gxy.y.mul(0.8).sub(gxy.x.mul(0.6)),
      ).add(0.5))
      grit.assign(mix(vec4(0.5), sampled, contrast))
      If(dist.lessThan(float(28)), () => {
        gravel.assign(heightSplat(gravel, grit.b.sub(0.5).add(grain.a.sub(0.5).mul(0.42)), nearGround))
      })
    })

    const pool = float(0).toVar()
    const reflectedPool = float(0).toVar()
    const bog = float(0).toVar()
    const hummock = float(0).toVar()
    const shore = float(0).toVar()
    const shoreFilm = float(0).toVar()
    const wet = float(0).toVar()
    const rock = float(0).toVar()
    const snow = float(0).toVar()
    const glint = float(0).toVar()
    const surfaceRoughness = float(0.94).toVar()
    const cavity = float(0).toVar()
    const groundHeight = float(0.5).toVar()
    const rutDepth = float(0).toVar()
    const iceCover = vLand.w.toVar()
    const fracture = vec3(0).toVar()
    const soil = vec3(0).toVar()
    const canopy = float(0).toVar()
    const crownWeight = float(0).toVar()
    const crown = vec3(0).toVar()
    const crownNormal = vec2(0).toVar()
    const groundPbrNorm = vec2(0).toVar()

    If(submerged, () => {
      soil.assign(vec3(0.1, 0.084, 0.065))
      wet.assign(1)
    }).ElseIf(gravel.lessThan(float(1)), () => {
      const m = broad.b.sub(0.5).mul(1.5).add(rough.b.sub(0.5)).add(grain.b.sub(0.5).mul(0.52))
      const h = vGround.y.add(m.mul(165))
      // Wet sand has a bounded upper edge, including the half-pixel
      // filter and noise offset (1.85 × 1.2 + .5 + 1.51 × .35 < 3.25 m).
      If(vGround.y.lessThan(3.25), () => {
        const strandWidth = mix(float(0.55), float(1.85), smoothstep(float(0.86), float(1), slope)).mul(float(0.8).add(rough.b.mul(0.4)))
        wet.assign(float(1).sub(smoothstep(heightPixel.mul(-0.5), strandWidth.add(heightPixel.mul(0.5)), vGround.y.add(m.mul(0.35)))))
      })
      const toe = vLand.x.add(rough.b.sub(0.5).mul(8)).add(grain.b.sub(0.38).mul(3))
      const rawBand = float(1).sub(smoothstep(float(2), float(9).add(smoothstep(float(0.33), float(0.68), broad.b.add(rough.b.sub(0.5).mul(0.55))).mul(32)), toe))
      // Apply braided point-bar cover
      const barSoft = float(1.2).add(dist.mul(0.004))
      const barOld = vBraid.y.mul(float(0.85).add(rough.a.mul(0.3)))
      const barSwale = float(1)
        .sub(smoothstep(vBraid.w, vBraid.w.add(barSoft), abs(vLand.x.sub(barOld).sub(vBraid.w).sub(1))))
        .mul(smoothstep(float(0.16), float(0.3), vBraid.z))
        .mul(float(1).sub(smoothstep(float(0.55), float(0.72), vBraid.z)))
        .mul(step(float(0.01), vBraid.w))
      const barCov = vBraid.y
        .greaterThan(float(0))
        .select(
          max(float(1).sub(smoothstep(barOld.sub(barSoft), barOld.add(barSoft), vLand.x)), barSwale)
            .mul(smoothstep(float(0), float(2), vBraid.y))
            .mul(float(1).sub(smoothstep(float(0.5), float(0.85), vLand.z))),
          float(0),
        )
      const dryEdge = smoothstep(float(4), float(6), vLand.x)
      // Outside 80 m the braid is absent and even the widest raw bank
      // has faded out. Avoid its trigonometry, seams and height mask.
      If(vGround.y.lessThan(9).and(vLand.x.lessThanEqual(80)).and(slope.greaterThan(0.76)), () => {
        const barZone = computeBarPlain(p).x.toVar()
        const trim = max(clamp(vBraid.w.mul(-2), float(0), float(1)).mul(dryEdge), barZone.mul(smoothstep(float(8), float(13), vLand.x)))
        const banded = barZone.greaterThan(float(0)).select(max(rawBand.mul(float(1).sub(trim.mul(float(1).sub(barCov)))), barCov.mul(dryEdge)), rawBand)
        shore.assign(banded.mul(float(1).sub(smoothstep(float(3), float(9), vGround.y))).mul(smoothstep(float(0.76), float(0.93), slope)))
      })

      const hollowGround = clamp(worldCurv.mul(1.4), float(0), float(1))
      const south = clamp(float(0.5).add(axis.z.mul(1.9)), float(0), float(1))
      const drainage = rough.b.mul(0.54).add(broad.b.mul(0.46)).add(hollowGround.mul(0.26)).sub(south.mul(0.22)).add(shore.mul(0.22)).toVar()

      const waterSample = vec4(0).toVar()
      const coverMap = vec4(0).toVar()
      if (hasFields) {
        waterSample.assign(hydroTex.sample(regionUV).level(regionLod))
        coverMap.assign(surfaceTex.sample(regionUV).level(regionLod))
        drainage.assign(mix(drainage, waterSample.g.mul(0.72).add(waterSample.r.mul(0.28)).add(rough.b.sub(0.5).mul(0.49)), region.mul(0.67)))
      }

      const glacier = vLand.w.toVar()
      rock.assign(max(float(1).sub(smoothstep(float(0.75), float(0.93), slope.add(m.mul(0.12)))), smoothstep(float(230), float(520), h)))
      if (hasFields) {
        const outcrop = coverMap.b.mul(float(1).sub(waterSample.b.mul(0.56)))
        rock.assign(max(rock, region.mul(max(outcrop, coverMap.r)).mul(upland)))
        glacier.assign(max(glacier, region.mul(coverMap.g)))
      }

      const seams = rough.b.mul(0.68).add(broad.b.mul(0.32)).toVar()
      If(shore.greaterThan(float(0)).or(glacier.greaterThan(float(0))).or(kind.greaterThanEqual(float(3))), () => {
        seams.assign(fieldTex.sample(p.div(vec2(155, 490)).add(broad.rg.mul(0.22))).grad(pDx.div(vec2(155, 490)), pDy.div(vec2(155, 490))).b)
      })
      const stones = mix(vec3(0.128, 0.119, 0.107), vec3(0.38, 0.336, 0.273), rough.b.add(seams.sub(0.5).mul(0.52)))
      const dampSlope = clamp(drainage.mul(1.9).sub(0.28), float(0), float(1))
      const extent = smoothstep(float(0.22), float(0.88), glacier.add(rough.b.sub(0.5).mul(0.22))).mul(
        smoothstep(float(0.29), float(0.79), slope.add(rough.b.sub(0.5).mul(0.22))),
      )

      // --- Organic Tundra, Forest Floor, Muskeg, Burn Succession, Shore ---
      If(rock.lessThan(float(1)).and(extent.lessThan(float(1))), () => {
        const bogBurn = hasFields ? min(vSpecies.y, mix(vSpecies.y, coverMap.a, region)) : vSpecies.y
        const bogBank = smoothstep(float(18), float(40), vLand.x).mul(smoothstep(float(18), float(40), toe)).mul(float(1).sub(shore)).mul(float(1).sub(wet))
        // The mire cannot contribute on steep, high or riparian slopes.
        If(slope.greaterThan(0.968).and(h.lessThan(225)).and(vLand.x.greaterThan(18)), () => {
          const bogMoisture = drainage.add(float(1).sub(smoothstep(float(26), float(53), vLand.x)).mul(0.14)).toVar()
          const bogChannel = float(0).toVar()
          if (hasFields) {
            bogMoisture.assign(max(bogMoisture, region.mul(waterSample.g.add(hollowGround.mul(0.18)))))
            bogChannel.assign(region.mul(smoothstep(float(0.58), float(0.84), waterSample.r)))
          }
          const bogDryScar = smoothstep(float(0.35), float(0.72), bogBurn).mul(float(1).sub(smoothstep(float(0.52), float(0.72), bogMoisture)))
          const bogStrip = smoothstep(float(9), float(29), margin.add(rough.b.sub(0.5).mul(8)))
          bog.assign(
            smoothstep(float(0.46), float(0.7), bogMoisture)
              .mul(smoothstep(float(0.968), float(0.999), slope))
              .mul(float(1).sub(smoothstep(float(105), float(225), h)))
              .mul(bogBank)
              .mul(bogStrip)
              .mul(float(1).sub(bogChannel))
              .mul(float(1).sub(bogDryScar)),
          )
        })

        const openings = float(1).sub(smoothstep(float(0.24), float(0.78), vLand.z))
        const mosaic = broad.b.sub(0.5).mul(0.62).add(rough.b.sub(0.5).mul(0.84)).add(grain.b.sub(0.5).mul(0.22))
        const draw = smoothstep(float(0.42), float(0.84), dampSlope.add(hollowGround.mul(0.48)).sub(mosaic.mul(0.24)))
        surfaceRoughness.subAssign(draw.mul(0.04))

        // Resolve the same stand weight before paying for the ground.
        // Nearby crowns are physical geometry, so retain the lit litter
        // under them until the projected canopy has fully taken over.
        const cover = float(0).toVar()
        const stand = float(0).toVar()
        const brush = max(float(0), vSpecies.x.negate())
        If(vLand.z.greaterThan(float(0)).or(vSpecies.y.greaterThan(float(0))), () => {
          cover.assign(smoothstep(float(0.04), float(0.75), vLand.z.add(rough.b.sub(0.5).mul(0.22))))
          stand.assign(mix(canopyBlend(dist), smoothstep(float(165), float(475), dist), brush))
          canopy.assign(cover.mul(stand))
        })

        // At full cover both the soil colour and its normal are replaced.
        // A gravel shoulder can still reveal the ground normal. Keep its
        // scans and the roughness above for wet weather and ice.
        const moss = vec3(0).toVar()
        const alluvium = vec2(0.606, 0.159).toVar()
        If(canopy.notEqual(1).or(gravel.greaterThan(0)), () => {
          const heath = smoothstep(float(0.08), float(0.38), mosaic.add(south.mul(0.21)).add(upland.mul(0.16)).sub(dampSlope.mul(0.18))).mul(
            smoothstep(float(0.78), float(0.92), slope),
          )
          const sedge = smoothstep(float(0.88), float(0.99), slope).mul(smoothstep(float(-0.19), float(0.08), mosaic.add(dampSlope.mul(0.12))))
          const lichen = smoothstep(float(0.1), float(0.39), worldCurv.negate().add(mosaic.mul(0.28)).add(upland.mul(0.12)).sub(dampSlope.mul(0.22)))
          moss.assign(mix(vec3(0.064, 0.095, 0.037), vec3(0.246, 0.155, 0.046), sedge.mul(openings)))
          moss.assign(mix(moss, vec3(0.132, 0.058, 0.031), heath.mul(float(0.24).add(openings.mul(0.42)))))
          moss.assign(mix(moss, vec3(0.227, 0.246, 0.181), lichen.mul(float(0.54).add(openings.mul(0.46)))))
          moss.assign(mix(moss, vec3(0.032, 0.058, 0.035), draw))
          moss.mulAssign(float(0.86).add(south.mul(0.27)).add(mosaic.mul(0.56)).mul(float(1).sub(hollowGround.mul(0.28))))

          // The moss and outwash scans run on different bearings. Warp the
          // moss with the same two scales of relief that drive drainage.
          // This keeps the normal, albedo and height locked together across
          // the valley without switching texture cells along a moving seam.
          const macroVis = float(1).sub(smoothstep(float(1800), float(3200), dist))
          If(macroVis.greaterThan(float(0)), () => {
            const mUv = p.add(drift.mul(0.5)).div(165)
            const groundLod = metreLod.add(scanBias).toVar()
            const mLod = groundLod.sub(Math.log2(165))
            const mPhoto = pbrAlbedoTex.sample(mUv).depth(float(3)).level(mLod)
            const mNormS = pbrNormalTex.sample(mUv).depth(float(3)).level(mLod).toVar()
            alluvium.assign(mNormS.ba)
            const mRel = clamp(mPhoto.rgb.div(vec3(0.219, 0.147, 0.106)), vec3(0.45), vec3(1.75))
            const groundMod = mRel.mul(float(0.78).add(mPhoto.a.mul(0.44))).toVar()
            const mN = vec2(mNormS.r.sub(0.461), float(0.477).sub(mNormS.g)).mul(2.8).toVar()
            const openGround = float(1).sub(smoothstep(float(0.52), float(0.82), vLand.z).mul(smoothstep(float(65), float(150), dist)))
            const nearVis = float(1).sub(smoothstep(float(950), float(1950), dist)).mul(openGround)
            If(nearVis.greaterThan(float(0)), () => {
              const bearing = (v: Vec2Node) =>
                vec2(v.x.mul(0.8).sub(v.y.mul(0.6)), v.y.mul(0.8).add(v.x.mul(0.6))).div(52)
              const mottling = vec2(broad.b.sub(0.5).mul(43), rough.b.sub(0.5).mul(5.5))
              const soilUv = bearing(p.add(mottling))
              const soilLod = groundLod.sub(Math.log2(52))
              const gPhoto = pbrAlbedoTex.sample(soilUv).depth(float(2)).level(soilLod).toVar()
              const normal = pbrNormalTex.sample(soilUv).depth(float(2)).level(soilLod)
              const tangent = vec2(normal.r.sub(0.5), float(0.5).sub(normal.g)).mul(2)
              const gNorm = vec2(
                tangent.x.mul(0.8).add(tangent.y.mul(0.6)),
                tangent.y.mul(0.8).sub(tangent.x.mul(0.6)),
              )
              const gRel = clamp(gPhoto.rgb.div(vec3(0.29, 0.248, 0.116)), vec3(0.42), vec3(1.75))
              const dryMix = clamp(float(0.28).add(upland.mul(0.48)).add(float(1).sub(dampSlope).mul(0.28)), float(0), float(1)).toVar()
              If(dist.lessThan(float(28)), () => {
                const outwash = mPhoto.a.sub(0.1)
                dryMix.assign(heightSplat(dryMix, outwash.sub(gPhoto.a).add(grit.b.sub(0.5)), nearGround))
                groundHeight.assign(mix(gPhoto.a, outwash, dryMix))
              })
              groundMod.assign(mix(groundMod, gRel.mul(float(0.76).add(gPhoto.a.mul(0.48))), nearVis.mul(float(1).sub(dryMix))))
              mN.assign(mix(mN, gNorm, nearVis.mul(float(1).sub(dryMix.mul(0.55)))))
            })
            moss.mulAssign(mix(vec3(1), groundMod, macroVis.mul(0.72)))
            groundPbrNorm.assign(mN.mul(macroVis))
          })

          If(dist.lessThan(float(175)), () => {
            const growth = clamp(grain.b.sub(0.32).mul(3).add(float(0.5).sub(grit.a).mul(0.5)), float(0), float(1)).toVar()
            If(dist.lessThan(float(28)), () => {
              growth.assign(heightSplat(growth, float(0.5).sub(grit.b).add(float(0.5).sub(groundHeight).mul(0.5)), nearGround))
            })
            const carpet = mix(vec3(0.036, 0.018, 0.009), vec3(0.173, 0.207, 0.068), growth).toVar()
            carpet.addAssign(vec3(0.137, 0.163, 0.226).mul(max(float(0), float(0.5).sub(grit.a))))
            carpet.assign(mix(carpet, vec3(0.225, 0.11, 0.032), clamp(grit.a.sub(0.6).mul(2.8), float(0), float(1))))
            moss.assign(mix(moss, carpet, float(0.77).mul(float(1).sub(smoothstep(float(26), float(175), dist)))))
          })

          const peat = smoothstep(float(0.34), float(0.83), dampSlope.add(hollowGround.mul(0.31)).sub(mosaic.mul(0.38))).toVar()
          If(dist.lessThan(float(28)), () => {
            peat.assign(heightSplat(peat, float(0.5).sub(grit.b).add(float(0.5).sub(groundHeight).mul(0.5)), nearGround))
          })
          moss.mulAssign(mix(vec3(1.09, 1.06, 1.0), vec3(0.73, 0.8, 0.87), peat))

          // Patterned muskeg string bog
          If(bog.greaterThan(float(0)), () => {
            const bogWarp = p.mul(0.16).add(vec2(3.1, -2.7).mul(rough.rg.sub(0.5))).add(vec2(1.4, 1.9).mul(broad.rg.sub(0.5)))
            const ribFade = float(1).sub(smoothstep(float(850), float(1650), dist))
            const ribA = sin(bogWarp.x.mul(1.08).add(bogWarp.y.mul(0.58)).add(rough.b.sub(0.5).mul(2.8)).add(broad.b.sub(0.5).mul(1.5)))
            const ribB = sin(bogWarp.x.mul(-0.44).add(bogWarp.y.mul(1.27)).add(broad.r.sub(0.5).mul(2.3)))
            const stringField = clamp(
              float(0.5).add(ribA.mul(0.31).add(ribB.mul(0.14)).mul(ribFade)).add(grain.b.sub(0.5).mul(0.38)).add(grit.b.sub(0.5).mul(0.22)),
              float(0),
              float(1),
            )
            hummock.assign(smoothstep(float(0.45), float(0.73), stringField))
            const mossRim = hummock.mul(float(1).sub(hummock)).mul(4)
            const peatCol = vec3(0.027, 0.026, 0.021)
            const sedgeCol = mix(vec3(0.142, 0.076, 0.031), vec3(0.224, 0.134, 0.052), clamp(rough.b.add(grit.b.sub(0.5).mul(0.55)), float(0), float(1)))
            const rimCol = vec3(0.074, 0.128, 0.034)
            const mire = mix(mix(peatCol, sedgeCol, hummock), rimCol, mossRim.mul(0.68))
            // Thick sedge hides the soil colour but still follows its
            // hummocks. Keep the filtered scan detail through the mire.
            const clumps = clamp(alluvium.y.sub(0.159).mul(2.85).add(alluvium.x.sub(0.606).mul(0.34)), float(-0.36), float(0.57))
            moss.assign(mix(moss, mire.mul(float(1).add(clumps.mul(ribFade))), bog.mul(0.91)))
          })
        })

        // Distant crown projection layer
        If(cover.greaterThan(float(0)), () => {
          const hardwood = smoothstep(float(0.18), float(0.86), vSpecies.x)
          const litter = mix(vec3(0.091, 0.065, 0.032), vec3(0.234, 0.12, 0.035), hardwood)
          const leaves = smoothstep(float(0.34), float(0.74), grain.b.add(grit.a.sub(0.5).mul(0.68)))
          const floorCover = cover.mul(float(1).sub(stand)).mul(float(1).sub(bog))
          moss.assign(mix(moss, litter, floorCover.mul(float(0.12).add(leaves.mul(0.4)))))
          If(canopy.greaterThan(float(0)), () => {
            const cDrift = vec2(broad.b.sub(0.5), rough.b.sub(0.5))
            const standP = vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8)))
            const standUV = standP.add(vec2(-0.27, 0.36).mul(vGround.y)).add(vec2(71, 43).mul(cDrift.x))
            const sDx = vec2(pDx.x.mul(0.8).sub(pDx.y.mul(0.6)), pDx.x.mul(0.6).add(pDx.y.mul(0.8))).add(vec2(-0.27, 0.36).mul(yDx))
            const sDy = vec2(pDy.x.mul(0.8).sub(pDy.y.mul(0.6)), pDy.x.mul(0.6).add(pDy.y.mul(0.8))).add(vec2(-0.27, 0.36).mul(yDy))
            const clump = crownsTex.sample(standUV.div(577)).grad(sDx.div(577), sDy.div(577))
            moss.mulAssign(float(1).sub(canopy.mul(float(0.35).add(clump.a.mul(0.32)))))
            const tipsUV = p.add(vec2(36, -7).mul(cDrift)).add(vec2(0.19, -0.13).mul(vGround.y))
            const tips = crownsTex.sample(tipsUV.div(215)).grad(pDx.add(vec2(0.19, -0.13).mul(yDx)).div(215), pDy.add(vec2(0.19, -0.13).mul(yDy)).div(215))
            const cHeight = tips.b.add(clump.b.mul(0.42))
            const cxy = clump.rg.sub(0.5)
            const unrotClump = vec2(cxy.x.mul(0.8).add(cxy.y.mul(0.6)), cxy.x.mul(-0.6).add(cxy.y.mul(0.8)))
            crownNormal.assign(tips.rg.sub(0.5).mul(1.86).add(unrotClump.mul(0.74)))
            const occ = float(1).sub(tips.a.mul(float(1).sub(tips.b)).mul(0.5)).sub(clump.a.mul(0.3))
            const spruce = mix(vec3(0.024, 0.044, 0.029), vec3(0.076, 0.112, 0.054), rough.b)
            const gold = vec3(0.255, 0.156, 0.038).mul(float(0.56).add(rough.b.mul(0.68)))
            const leaf = smoothstep(float(0.24), float(0.94), vSpecies.x.add(clump.b.sub(0.29).mul(0.34)))
            const scrub = mix(vec3(0.144, 0.145, 0.038), vec3(0.091, 0.095, 0.032), smoothstep(float(15), float(36), toe))
            const tree = mix(mix(spruce, gold, leaf.mul(0.72)), scrub, brush).mul(float(0.39).add(cHeight.mul(1.49))).mul(occ)
            crown.assign(tree)
            crownWeight.assign(canopy)
            moss.assign(mix(moss, tree, canopy))
          })
        })

        // Burn succession scars
        const burnCover = float(0).toVar()
        const burn = bogBurn.toVar()
        if (hasFields) {
          If(region.mul(coverMap.r).greaterThan(float(0)), () => { burn.assign(0) })
        }
        If(burn.greaterThan(float(0)).and(wet.equal(float(0))).and(shore.equal(float(0))).and(glacier.equal(float(0))).and(rock.lessThan(float(0.5))), () => {
          const drawB = hasFields ? max(drainage, region.mul(max(waterSample.g, waterSample.r.mul(1.15)))) : drainage
          const dry = float(1)
            .sub(smoothstep(float(0.43), float(0.62), drawB))
            .mul(float(1).sub(smoothstep(float(0.12), float(0.41), bog)))
            .mul(smoothstep(float(12), float(38), vLand.x))
            .mul(smoothstep(float(7), float(22), margin))
            .mul(float(1).sub(smoothstep(float(0.08), float(0.5), rock)))
            .mul(float(1).sub(smoothstep(float(235), float(425), vGround.y)))
          const front = rough.b.sub(0.5).mul(1.65).sub(broad.b.sub(0.5).mul(1.12)).add(grain.b.sub(0.5).mul(0.37))
          const scar = smoothstep(float(0.14), float(0.53), min(float(0.64), burn).add(front).sub(vLand.z.mul(0.3)))
            .mul(dry)
            .mul(smoothstep(float(0), float(0.35), burn))
          const phase = burn.add(front.mul(0.24))
          const mineral = smoothstep(float(0.43), float(0.68), rough.b.add(grain.b.sub(0.5).mul(0.48)))
          const charred = mix(vec3(0.021, 0.019, 0.017), vec3(0.151, 0.096, 0.058), mineral)
          const flowers = smoothstep(float(0.56), float(0.72), broad.b.add(rough.b.sub(0.5).mul(0.55)).add(grain.b.sub(0.5).mul(0.33)))
          const stems = mix(vec3(0.142, 0.064, 0.029), vec3(0.168, 0.076, 0.042), flowers)
          const leaves = smoothstep(float(0.08), float(0.83), max(float(0), vSpecies.x).add(vLand.z.mul(0.45)).add(rough.b.sub(0.5).mul(0.53)))
          const young = mix(vec3(0.074, 0.096, 0.036), vec3(0.168, 0.154, 0.058), leaves)
          const regrowth = mix(young, stems, smoothstep(float(0.55), float(0.76), phase))
          burnCover.assign(scar.mul(0.87))
          moss.assign(mix(moss, mix(regrowth, charred, smoothstep(float(0.8), float(0.94), phase)), burnCover))
        })
        crownWeight.mulAssign(float(1).sub(burnCover))

        // Foot trails follow a bank offset of 36–82 m, feathered by at most 1.04 m.
        If(dist.lessThan(420).and(vLand.x.greaterThan(34)).and(vLand.x.lessThan(84)), () => {
          const path = abs(vLand.x.sub(36).sub(broad.b.mul(41)).sub(rough.b.mul(5)))
          const trail = float(1).sub(smoothstep(float(0.16), float(0.62).add(dist.mul(0.001)), path)).mul(float(1).sub(smoothstep(float(120), float(420), dist)))
          const pathCover = trail.mul(float(1).sub(bog)).mul(smoothstep(float(0.88), float(0.99), slope))
          moss.assign(mix(moss, stones.mul(0.69), pathCover))
          crownWeight.mulAssign(float(1).sub(pathCover))
        })

        soil.assign(moss)

        // Braided gravel bars & shoreline
        If(shore.greaterThan(float(0)), () => {
          const bar = smoothstep(float(0.34), float(0.69), seams.add(grain.b.sub(0.4).mul(0.24))).toVar()
          If(dist.lessThan(float(28)), () => {
            shore.assign(heightSplat(shore, grit.b.sub(groundHeight), nearGround))
            bar.assign(heightSplat(bar, grit.b.sub(0.5), nearGround))
          })
          // The outwash scan packs cavity and linear luminance beside its
          // normal. Erode the bank in the lows, sorting paler stones onto
          // the ridges. The close gravel bed owns the last sixteen metres.
          const exposed = float(1).sub(nearGround).mul(float(1).sub(smoothstep(float(120), float(205), dist))).toVar()
          const chips = clamp(alluvium.y.sub(0.159).mul(3.7).add(grain.a.sub(0.5).mul(0.76)).add(grit.b.sub(0.5).mul(0.63)), float(-0.53), float(0.74)).toVar()
          const deposit = alluvium.x.sub(0.606).mul(0.55).add(grain.b.sub(0.5).mul(0.44)).add(chips.mul(0.23)).toVar()
          shore.assign(heightSplat(shore, deposit, exposed.mul(0.66)))
          // The lows between raised cobbles hold a broken film when the
          // air is dry. Rain fills the gaps. Chips bottom out at -0.53,
          // so even the deepest pocket stays below full cover until rain.
          shoreFilm.assign(shore.mul(max(uWxWet, float(0.43).sub(chips))))
          bar.assign(heightSplat(bar, deposit, exposed.mul(0.84)))
          const scarp = toe.sub(deposit.mul(exposed).mul(5.4))
          const cut = smoothstep(float(2), float(6), scarp).mul(float(1).sub(smoothstep(float(7), float(14), scarp))).mul(smoothstep(float(0.4), float(0.64), broad.b))
          const silt = mix(vec3(0.133, 0.092, 0.059), vec3(0.411, 0.328, 0.222), bar).toVar()
          if (hasFields) {
            silt.mulAssign(float(1).add(region.mul(waterSample.a.sub(0.5)).mul(0.42)))
          }
          const strand = mix(silt, stones, bar).mul(float(1).sub(cut.mul(0.56)))
          const barMoss = float(0).toVar()
          const shoreCol = strand.toVar()
          If(vLand.x.lessThanEqual(float(80)).and(vBraid.y.greaterThan(float(0))).and(barCov.greaterThan(float(0))), () => {
            const wBar = vBraid.x
            const tBar = vBraid.z
            const fresh = float(1)
              .sub(smoothstep(wBar.sub(barSoft), wBar.add(barSoft), vLand.x))
              .mul(smoothstep(float(0.5), float(2), wBar))
              .mul(float(1).sub(smoothstep(float(0.45), float(0.85), vLand.z)))
            const aBar = clamp(vLand.x.div(max(wBar, float(1))), float(0), float(1))
            const gap = barOld.sub(wBar)
            const lw = float(0.7).add(dist.mul(0.0025))
            const line = dist
              .lessThan(float(400))
              .select(
                max(
                  float(1).sub(smoothstep(float(0), lw, abs(vLand.x.sub(wBar).sub(gap.mul(0.4))))),
                  float(1).sub(smoothstep(float(0), lw, abs(vLand.x.sub(wBar).sub(gap.mul(0.85))))).mul(0.7),
                )
                  .mul(float(1).sub(fresh))
                  .mul(float(1).sub(smoothstep(float(250), float(400), dist))),
                float(0),
              )
            const coarse = fresh.mul(float(1).sub(smoothstep(float(0.1), float(0.5), tBar))).mul(float(1).sub(aBar.mul(0.5)))
            const sand = fresh.mul(smoothstep(float(0.3), float(0.8), tBar.add(aBar.mul(0.2))))
            const speckle = float(0.82).add(grain.b.mul(0.36)).add(rough.a.sub(0.5).mul(0.2))
            const barCol = mix(mix(stones, vec3(0.2, 0.188, 0.165).mul(speckle), coarse), vec3(0.295, 0.28, 0.24).mul(float(0.93).add(grain.a.mul(0.14))), sand)
            const oldMoss = float(0.15).add(rough.a.mul(0.3))
            const tone = mix(mix(strand.mul(0.9), moss, oldMoss), barCol, fresh).toVar()
            tone.assign(mix(tone, vec3(0.088, 0.077, 0.061), line.mul(0.78)))
            tone.assign(mix(tone, mix(vec3(0.052, 0.055, 0.043), moss.mul(0.8), float(0.25)), barSwale))
            const reach = barCov.mul(dryEdge).mul(float(1).sub(smoothstep(float(3), float(9), vGround.y)))
            barMoss.assign(reach.mul(mix(oldMoss.mul(float(1).sub(fresh)).mul(float(1).sub(line.mul(0.78))), float(0.2), barSwale)))
            wet.mulAssign(float(1).sub(fresh.mul(float(1).sub(barSwale)).mul(reach).mul(0.5)))
            shoreCol.assign(mix(strand, tone, reach))
          })
          const fleck = chips.mul(exposed).mul(float(0.64).add(bar.mul(0.4)))
          shoreCol.mulAssign(vec3(1).add(vec3(0.81, 0.96, 1.12).mul(fleck)))
          soil.assign(mix(moss, shoreCol, shore))
          crownWeight.mulAssign(mix(float(1), barMoss, shore))
        })

        // Muskeg mirror pools
        If(bog.greaterThan(float(0.44)).and(slope.greaterThan(float(0.9945))), () => {
          // Only the spaces between sedge hummocks that dip below the
          // water table fill up. The same relief defines their wet rims.
          const basin = rough.b.sub(0.5).mul(0.68).add(grain.b.sub(0.5).mul(0.68))
          const hollow = hollowGround.mul(0.26)
          const depression = basin.add(grit.b.sub(0.5).mul(0.26)).add(hollow).sub(hummock.mul(0.42))
          const hollowP = smoothstep(float(-0.085), float(0.095), depression)
          const gap = smoothstep(float(0.56), float(0.82), bog.add(grain.b.sub(0.52).mul(0.22)).add(hollowGround.mul(0.16)))
          const clearing = float(1).sub(smoothstep(float(0.04), float(0.21), vLand.z))
          const flatBed = smoothstep(float(0.9945), float(0.9997), slope)
          const away = bogBank.mul(smoothstep(float(15), float(36), margin))
          pool.assign(hollowP.mul(gap).mul(clearing).mul(flatBed).mul(away))

          // Let individual grains interrupt the pool edge just once, above.
          // The mirror follows the broader basin and the same filtered
          // scan as the sedge. Shallow peat shows through between stems.
          const stems = alluvium.x.sub(0.606).mul(0.14).add(alluvium.y.sub(0.159).mul(0.255))
          const openWater = smoothstep(float(-0.012), float(0.097), basin.add(hollow).sub(stems)).toVar()
          const fibre = clamp(alluvium.y.sub(0.159).mul(3.7), float(-0.35), float(0.53))
          const peatBed = mix(soil, vec3(0.096, 0.066, 0.037).mul(fibre.add(1)), float(0.61))
          const transmission = mix(vec3(1), vec3(0.44, 0.72, 0.83), openWater)
          soil.assign(mix(soil, peatBed.mul(transmission), pool))
          reflectedPool.assign(pool.mul(openWater))
        })
        crownWeight.mulAssign(float(1).sub(pool))
      })

      // --- Alpine Rock, Scree, Snow & Glacier ---
      const rockBase = rock.toVar()
      const planesRaw = abs(axis)
      const p2 = planesRaw.mul(planesRaw)
      const p6 = p2.mul(p2).mul(p2)
      const pNorm1 = p6.div(max(float(1e-4), p6.x.add(p6.y).add(p6.z)))
      const pThresh = max(vec3(0), pNorm1.sub(0.06))
      const planes = pThresh.div(max(float(1e-4), pThresh.x.add(pThresh.y).add(pThresh.z)))

      If(rock.greaterThan(float(0)).and(extent.lessThan(float(1))), () => {
        const q = vGround.add(vec3(drift.x, broad.b.sub(0.5).mul(43), drift.y)).toVar()
        q.xz.addAssign(vec2(0.17, -0.09).mul(q.y))
        const qDx = vec3(pDx.x.add(yDx.mul(0.17)), yDx, pDx.y.sub(yDx.mul(0.09)))
        const qDy = vec3(pDy.x.add(yDy.mul(0.17)), yDy, pDy.y.sub(yDy.mul(0.09)))

        const macroPbr = pbrAlbedoTex.sample(q.xz.div(640)).depth(float(1)).grad(qDx.xz.div(640), qDy.xz.div(640))

        // Triplanar rock with LOD specialization: stochastic hex-tiling up close (< 1500m),
        // clean hardware-filtered single-tap triplanar on distant alpine peaks (3x faster, zero shimmer).
        const midScale = vec3(220, 145, 220)
        const qm = q.div(midScale)
        const qmDx = qDx.div(midScale)
        const qmDy = qDy.div(midScale)
        const midPbr = vec4(0).toVar()
        const midGrad = vec3(0).toVar()
        const samplePlane = (uvP: Vec2Node, dxP: Vec2Node, dyP: Vec2Node, wP: FloatNode, swizzle: 'x' | 'y' | 'z') => {
          If(wP.greaterThan(float(0.05)), () => {
            const albP = vec4(0).toVar()
            const nrmP = vec2(0).toVar()
            const lod = footprint(dxP, dyP).add(scanBias).toVar()
            If(dist.lessThan(float(1500)), () => {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const pair = (hexPbrPair(uvP, lod, float(0)) as any).toVar()
              albP.assign(pair.get('alb'))
              nrmP.assign(pair.get('nrm'))
            }).Else(() => {
              albP.assign(pbrAlbedoTex.sample(uvP).depth(float(0)).level(lod))
              const ns = pbrNormalTex.sample(uvP).depth(float(0)).level(lod)
              nrmP.assign(vec2(ns.r.sub(0.5), float(0.5).sub(ns.g)).mul(2))
            })
            midPbr.addAssign(albP.mul(wP))
            if (swizzle === 'x') midGrad.addAssign(vec3(float(0), nrmP.y, nrmP.x).mul(wP))
            else if (swizzle === 'y') midGrad.addAssign(vec3(nrmP.x, float(0), nrmP.y).mul(wP))
            else midGrad.addAssign(vec3(nrmP.x, nrmP.y, float(0)).mul(wP))
          })
        }
        samplePlane(qm.zy, qmDx.zy, qmDy.zy, planes.x, 'x')
        samplePlane(qm.xz, qmDx.xz, qmDy.xz, planes.y, 'y')
        samplePlane(qm.xy, qmDx.xy, qmDy.xy, planes.z, 'z')

        // Fine close rock micro-detail
        const fineCav = float(0.67).toVar()
        const fineLum = float(0.159).toVar()
        const fineGrad = vec3(0).toVar()
        const nearRock = float(1).sub(smoothstep(float(650), float(1500), dist))
        If(nearRock.greaterThan(float(0)), () => {
          const fScale = vec3(38, 26, 38)
          const fq = vGround.div(fScale).add(rough.b.sub(0.5).mul(0.03))
          const fDx = gDx.div(fScale)
          const fDy = gDy.div(fScale)
          const fc = float(0).toVar()
          const fl = float(0).toVar()
          const fg = vec3(0).toVar()
          If(planes.x.greaterThan(float(0.05)), () => {
            const s = pbrNormalTex.sample(fq.zy).depth(float(0)).grad(fDx.zy, fDy.zy)
            fc.addAssign(s.b.mul(planes.x))
            fl.addAssign(s.a.mul(planes.x))
            fg.addAssign(vec3(float(0), float(0.5).sub(s.g), s.r.sub(0.5)).mul(planes.x.mul(2)))
          })
          If(planes.y.greaterThan(float(0.05)), () => {
            const s = pbrNormalTex.sample(fq.xz).depth(float(0)).grad(fDx.xz, fDy.xz)
            fc.addAssign(s.b.mul(planes.y))
            fl.addAssign(s.a.mul(planes.y))
            fg.addAssign(vec3(s.r.sub(0.5), float(0), float(0.5).sub(s.g)).mul(planes.y.mul(2)))
          })
          If(planes.z.greaterThan(float(0.05)), () => {
            const s = pbrNormalTex.sample(fq.xy).depth(float(0)).grad(fDx.xy, fDy.xy)
            fc.addAssign(s.b.mul(planes.z))
            fl.addAssign(s.a.mul(planes.z))
            fg.addAssign(vec3(s.r.sub(0.5), float(0.5).sub(s.g), float(0)).mul(planes.z.mul(2)))
          })
          fineCav.assign(mix(fineCav, fc, nearRock))
          fineLum.assign(mix(fineLum, fl, nearRock))
          fineGrad.assign(fg.mul(nearRock))
        })

        const rockCav = clamp(midPbr.a.mul(0.46).add(macroPbr.a.mul(0.36)).add(fineCav.mul(0.18)), float(0), float(1))
        const hollow = smoothstep(float(0.02), float(0.62), worldCurv)
        const crest = smoothstep(float(0.04), float(0.7), worldCurv.negate())
        const blocks = midPbr.a.sub(0.62).mul(0.55).add(macroPbr.a.sub(0.58).mul(0.45)).add(rough.b.sub(0.5).mul(0.38))
        const cliff = float(1).sub(smoothstep(float(0.56), float(0.86), slope.add(blocks.mul(0.1))))
        const fault = float(1).sub(smoothstep(float(0.18), float(0.58), rockCav.add(rough.b.sub(0.5).mul(0.18))))
        const ledge = clamp(float(0.42).add(blocks.mul(0.8)).add(midPbr.a.sub(0.55).mul(0.45)), float(0), float(1))

        const cutbank = float(1).sub(upland).mul(float(1).sub(smoothstep(float(0.66), float(0.92), slope)))
        const chute = smoothstep(float(0.34), float(0.66), seams.add(blocks.mul(0.28)).add(hollow.mul(0.38)).add(float(1).sub(macroPbr.a).mul(0.34)).add(float(1).sub(midPbr.a).mul(0.2)))
        const apronSlope = slope.add(rough.b.sub(0.5).mul(0.055))
        const rawFan = float(1).sub(cliff).mul(float(1).sub(smoothstep(float(0.83), float(0.965), apronSlope))).mul(float(0.26).add(chute.mul(0.74))).mul(float(1).sub(cutbank))
        const bench = smoothstep(float(0.82), float(0.96), apronSlope).mul(float(1).sub(dampSlope)).mul(float(1).sub(cutbank))
        const oxide = clamp(float(0.14).add(south.mul(0.44)).add(broad.b.sub(0.5).mul(0.58)).add(midPbr.a.sub(0.55).mul(0.62)).add(blocks.mul(0.36)).sub(dampSlope.mul(0.26)), float(0), float(1))

        // Dipping sedimentary bedding joints
        const strike = vec3(0.81 / 487, 0.09 / 487, -0.586 / 487)
        const dip = vec3(0.21 / 184, 1 / 184, 0.13 / 184)
        const beds = vec2(dot(strike, vGround), dot(dip, vGround))
          .add(vec2(0.41, -0.31).mul(broad.b.sub(0.5)))
          .add(vec2(0.023, 0.042).mul(rough.b.sub(0.5)))
        const wallRock = smoothstep(float(0.08), float(0.78), cliff.add(cutbank.mul(0.35)).add(float(1).sub(slope).mul(0.35)))
        const joint = jointsTex.sample(beds).grad(vec2(dot(strike, gDx), dot(dip, gDx)), vec2(dot(strike, gDy), dot(dip, gDy)))
        const macroGrad = strike.mul(joint.r.sub(0.5).mul(487)).add(dip.mul(joint.g.sub(0.5).mul(184)))
        const cleft = float(1).sub(smoothstep(float(0.43), float(0.85), joint.b.add(midPbr.a.sub(0.66).mul(0.19)))).mul(wallRock)
        const quartz = smoothstep(float(0.47), float(0.84), joint.a.add(blocks.mul(0.32))).mul(wallRock)
        const fan = smoothstep(float(0.09), float(0.81), rawFan.add(fineCav.sub(0.66).mul(0.12)).add(joint.a.sub(0.5).mul(0.11)))

        const midRel = clamp(midPbr.rgb.div(vec3(0.232, 0.145, 0.083)), vec3(0.32), vec3(2.1))
        const fineRel = clamp(fineLum.div(0.159), float(0.38), float(1.9))
        const macroLum = clamp(dot(macroPbr.rgb, vec3(0.3, 0.58, 0.12)).div(0.096), float(0.36), float(2.0))
        const photoRock = mix(midRel, midRel.mul(fineRel), nearRock.mul(0.52)).mul(mix(float(0.82), macroLum, float(0.42)))

        const granite = mix(mix(vec3(0.038, 0.045, 0.055), vec3(0.228, 0.176, 0.126), oxide), vec3(0.326, 0.306, 0.272), quartz.mul(0.73))
        const stone = granite.mul(photoRock).toVar()

        const subalpine = float(1).sub(smoothstep(float(420), float(880), h)).mul(float(1).sub(cliff.mul(0.82))).mul(float(1).sub(cutbank))
        const subRock = macroPbr.rgb.mul(float(0.82).add(south.mul(0.36))).mul(
          mix(vec3(0.92, 0.96, 0.9), vec3(1.18, 0.88, 0.72), clamp(float(0.45).add(broad.b.sub(0.5).mul(0.5)).sub(dampSlope.mul(0.45)), float(0), float(1))),
        )
        stone.assign(mix(stone, subRock, subalpine.mul(0.72)))
        const alderDraw = subalpine.mul(smoothstep(float(0.28), float(0.76), dampSlope.add(hollow.mul(0.42)).add(float(1).sub(macroPbr.a).mul(0.32))))
        stone.assign(mix(stone, vec3(0.044, 0.062, 0.028).mul(float(0.72).add(midPbr.a.mul(0.55))), alderDraw.mul(0.55)))

        const bluffSoil = mix(vec3(0.098, 0.078, 0.056), vec3(0.225, 0.18, 0.126), clamp(float(0.45).add(midPbr.a.sub(0.5).mul(0.75)).add(fineCav.sub(0.5).mul(0.5)), float(0), float(1))).mul(fineRel)
        stone.assign(mix(stone, bluffSoil.mul(float(0.76).add(fineCav.mul(0.42))), cutbank.mul(0.84)))
        const scree = vec3(0.278, 0.251, 0.211).mul(float(0.74).add(rough.b.mul(0.46))).mul(mix(vec3(1), photoRock, float(0.54)))
        stone.assign(mix(stone, scree, fan))
        stone.assign(mix(stone, vec3(0.194, 0.207, 0.152).mul(macroLum), bench.mul(ledge).mul(0.82)))

        const macroAO = mix(float(0.66).add(macroPbr.a.mul(0.42)), float(0.44).add(macroPbr.a.mul(0.64)), cliff)
        const creviceAO = clamp(
          macroAO.mul(float(0.62).add(midPbr.a.mul(0.46))).mul(float(0.74).add(fineCav.mul(0.32))).mul(float(1).sub(fault.mul(cliff).mul(0.28))).mul(float(1).sub(hollow.mul(0.22))),
          float(0.24),
          float(1.22),
        )
        const facets = float(1).sub(smoothstep(float(0.65), float(0.94), slope))
        const bedding = smoothstep(float(0.43), float(0.78), rockCav.add(midPbr.a.sub(0.66).mul(0.24)))
        const reliefGain = mix(float(1), float(0.68).add(bedding.mul(0.52)), facets)
        stone.mulAssign(creviceAO.mul(reliefGain).mul(float(1).sub(dampSlope.mul(0.14)).add(crest.mul(0.22))))
        stone.mulAssign(float(1).add(wallRock.mul(joint.a.sub(0.5).mul(0.46).sub(cleft.mul(0.32)))))
        const pocketAO = clamp(cleft.mul(0.64).add(fault.mul(0.42)).add(float(0.68).sub(rockCav).mul(0.56)), float(0), float(1))
        const turfLip = cutbank.mul(smoothstep(float(0.58), float(0.86), slope)).mul(smoothstep(float(0.15), float(0.7), vLand.z))
        stone.mulAssign(float(1).sub(turfLip.mul(0.38)))

        fracture.assign(
          midGrad.mul(float(0.96).add(facets.mul(1.08)))
            .add(macroGrad.mul(float(0.18).add(wallRock.mul(float(0.53).add(cleft.mul(0.47))))).mul(float(1).sub(fan)))
            .add(fineGrad.mul(float(0.66).add(facets.mul(0.74)).add(fan.mul(0.48)).add(cutbank.mul(0.44))))
            .add(vec3(rough.r.sub(0.5), float(0), rough.g.sub(0.5)).mul(0.32)),
        )

        // Alpine snowpack & windward scouring
        const lee = smoothstep(float(-0.14), float(0.47), axis.x.add(axis.z.mul(0.23)))
        const cornice = crest.mul(lee)
        const line = vGround.y
          .add(m.mul(233))
          .sub(grain.b.sub(0.5).mul(121.16))
          .sub(axis.z.mul(181))
          .add(hollow.mul(205))
          .add(chute.mul(135))
          .sub(float(1).sub(slope).mul(355))
          .sub(crest.mul(245))
          .add(cornice.mul(335))
          .add(midPbr.a.sub(0.55).mul(125))
          .add(macroPbr.a.sub(0.55).mul(85))
        const lip = slope.add(blocks.mul(0.22)).add(cornice.mul(0.22)).add(hollow.mul(0.24)).sub(ledge.mul(0.14)).add(midPbr.a.sub(0.55).mul(0.2))
        const rawSnow = smoothstep(float(855), float(952), line.add(blocks.mul(64)).sub(ledge.mul(56)).sub(uSnowlineShift))
          .mul(smoothstep(float(0.52), float(0.73), lip.add(rough.b.sub(0.5).mul(0.24)).add(midPbr.a.sub(0.55).mul(0.22)).sub(fault.mul(0.12))))
          .toVar()
        if (hasFields) {
          const surveySnow = coverMap.r.mul(float(1).sub(cliff.mul(0.72))).mul(smoothstep(float(0.46), float(0.71), lip.add(midPbr.a.sub(0.55).mul(0.18))))
          rawSnow.assign(mix(rawSnow, surveySnow, region.mul(0.64)))
        }
        const windward = crest.mul(float(1).sub(lee))
        const baseDrifts = float(0.62).sub(midPbr.a).mul(0.82).add(float(0.6).sub(macroPbr.a).mul(0.62)).add(chute.mul(0.48)).sub(crest.mul(0.62)).sub(cliff.mul(0.54))
        const cliffShed = cliff.mul(0.88).mul(smoothstep(float(0.08), float(0.56), crest.add(midPbr.a.mul(0.58))))
        const baseSnow = smoothstep(float(0.38), float(0.62), rawSnow.add(rawSnow.mul(float(1).sub(rawSnow)).mul(1.75).mul(baseDrifts))).mul(float(1).sub(cliffShed))
        const leeBias = hollow.mul(0.55).add(cornice.mul(0.65)).sub(windward.mul(0.33))
        const sPack = clamp(baseSnow.add(smoothstep(float(0.02), float(0.22), baseSnow).mul(float(1).sub(baseSnow)).mul(leeBias)), float(0), float(1)).toVar()
        const bareRib = smoothstep(float(0.18), float(0.77), windward.add(bedding.sub(0.5).mul(0.36)))
        sPack.mulAssign(min(float(1), float(1).sub(bareRib.mul(0.91)).div(max(float(1).sub(cliffShed), float(0.001)))))
        stone.mulAssign(float(1).sub(bareRib.mul(0.22)))

        const wetRock = dampSlope.mul(chute)
        const firn = smoothstep(float(930), float(1530), line)
        const stoneRoughness = float(0.94).sub(wetRock.mul(0.52).mul(float(1).sub(fan)))
        const crustRoughness = float(0.72).add(firn.mul(0.1)).toVar()
        const crust = mix(vec3(0.62, 0.69, 0.76), vec3(0.88, 0.92, 0.96), firn).toVar()
        const snowGrad = vec3(0).toVar()

        If(sPack.greaterThan(float(0.02)), () => {
          if (hasFields) {
            // The 40 m survey can see a flat basin behind a steep, coarser
            // face. Shed that projected snow along the exposed bedding.
            // Interpolated mesh normals preserve a smooth edge across
            // triangles, and the correction vanishes at the fetch threshold.
            const exposure = slope.sub(vUp.y).add(blocks.mul(0.5))
            // Warm, south-facing shelves melt between exposed rock ribs.
            // Use the visible hillside for the solar exposure. A buried
            // survey lip can face the other way. Preserve small drifts.
            const warmth = dot(vUp.yz, vec2(210, 255))
            const retention = vGround.y.sub(uSnowlineShift).sub(warmth)
              .sub(crest.mul(140)).sub(blocks.mul(320)).sub(rough.b.sub(0.5).mul(360))
            const open = clamp(warmth.mul(1 / 240), float(0), float(1))
              .mul(min(float(1), coverMap.r.mul(3.7))).mul(float(1).sub(cliff.mul(0.5)))
            const thaw = float(1).sub(smoothstep(float(725), float(895), retention)).mul(open)
            const slide = max(smoothstep(float(0.11), float(0.46), exposure), thaw).mul(region)
            sPack.subAssign(sPack.sub(0.02).mul(slide))
          }
          const snowPbr = pbrAlbedoTex.sample(q.xz.div(260)).depth(float(4)).grad(qDx.xz.div(260), qDy.xz.div(260))
          // Wind-parallel sastrugi ripples
          const wUv = vec2(q.x.mul(0.96).add(q.z.mul(0.28)), q.x.mul(-0.28).add(q.z.mul(0.96)))
          const wDx = vec2(qDx.x.mul(0.96).add(qDx.z.mul(0.28)), qDx.x.mul(-0.28).add(qDx.z.mul(0.96)))
          const wDy = vec2(qDy.x.mul(0.96).add(qDy.z.mul(0.28)), qDy.x.mul(-0.28).add(qDy.z.mul(0.96)))
          const pitch = vec2(93, 19)
          const snowN = pbrNormalTex.sample(wUv.add(vec2(8, 3).mul(rough.b.sub(0.5))).div(pitch)).depth(float(4)).grad(wDx.div(pitch), wDy.div(pitch))
          const rip = vec2(snowN.r.sub(0.5).mul(1.8), float(0.5).sub(snowN.g).mul(5.4))
          snowGrad.assign(vec3(rip.x.mul(0.96).sub(rip.y.mul(0.28)), float(0), rip.x.mul(0.28).add(rip.y.mul(0.96))))
          crustRoughness.subAssign(smoothstep(float(0.63), float(0.84), snowN.b).mul(float(1).sub(firn.mul(0.6))).mul(0.1))
          crust.mulAssign(float(1).add(snowN.b.sub(0.65).mul(0.38)))
          const sLum = clamp(dot(snowPbr.rgb, vec3(0.3, 0.58, 0.12)).div(0.27), float(0.45), float(1.45))
          const scoured = float(1).sub(firn.mul(0.75)).mul(smoothstep(float(0.15), float(0.85), float(1).sub(snowPbr.a)))
          crust.mulAssign(mix(float(0.84).add(sLum.mul(0.24)), float(0.64).add(sLum.mul(0.46)), float(1).sub(firn.mul(0.6))))
          crust.assign(mix(crust, stone.mul(1.15), scoured.mul(0.32).mul(float(1).sub(sPack.mul(0.55)))))
          crust.mulAssign(float(0.88).add(rough.b.mul(0.14)).add(cornice.mul(0.09)).sub(hollow.mul(0.06)))
          snowGrad.mulAssign(float(1).add(max(cornice, hollow).mul(0.65)))
        })

        surfaceRoughness.assign(mix(surfaceRoughness, mix(stoneRoughness, crustRoughness, sPack), rock))
        cavity.assign(pocketAO.mul(rock).mul(float(1).sub(sPack)))
        const cups = rough.rg.sub(0.5).mul(0.18).sub(grain.rg.sub(0.5).mul(float(0.2).sub(firn.mul(0.14)))).add(grit.rg.sub(0.5).mul(0.06))
        const snowNormal = vec3(cups.x, float(0), cups.y).add(snowGrad.mul(float(0.72).sub(firn.mul(0.28)))).add(fracture.mul(0.22).mul(float(1).sub(firn.mul(0.45))))
        fracture.assign(mix(fracture, snowNormal, sPack))
        const combinedStone = mix(stone, crust, sPack).mul(float(1).sub(hollow.mul(0.18))).mul(float(1).sub(chute.mul(0.24).mul(float(1).sub(sPack))))
        soil.assign(mix(soil, combinedStone, rock))
        snow.assign(sPack.mul(rock))
      })

      // Glacier tongue & crevasses
      If(extent.greaterThan(float(0)), () => {
        const bend = p.y.add(13200).div(1950)
        const crossFlow = p.x.sub(8700).sub(sin(bend).mul(380))
        const s = crossFlow.add(broad.b.sub(0.5).mul(62)).add(rough.b.sub(0.5).mul(9))
        const flow = vec2(s, p.y.add(s.mul(s).mul(0.00034)))
        const flutes = fieldTex.sample(flow.div(vec2(128, 885))).grad(pDx.div(vec2(128, 885)), pDy.div(vec2(128, 885)))
        const ela = float(1295).add(broad.b.sub(0.5).mul(95)).add(flutes.b.sub(0.5).mul(64)).add(south.mul(55)).sub(hollowGround.mul(80))
        const neve = smoothstep(ela.sub(22), ela.add(46), vGround.y)
        const below = clamp(ela.sub(vGround.y).div(950), float(0), float(1))
        const steep = float(1).sub(smoothstep(float(0.9), float(0.975), slope))
        const blue = smoothstep(float(0.3), float(0.85), flutes.b.add(steep.mul(0.5)).add(rough.b.sub(0.5).mul(0.3)))
        const ice = mix(vec3(0.44, 0.495, 0.53), vec3(0.29, 0.395, 0.45), blue).toVar()
        ice.assign(mix(ice, vec3(0.33, 0.335, 0.33), smoothstep(float(0.3), float(1), below).mul(0.6).mul(float(1).sub(blue.mul(0.5)))))
        const firnIce = mix(vec3(0.6, 0.665, 0.72), vec3(0.8, 0.85, 0.895), smoothstep(ela.add(40), ela.add(420), vGround.y))
        ice.assign(mix(ice, firnIce, neve))
        soil.assign(mix(soil, ice, extent))
        surfaceRoughness.assign(mix(surfaceRoughness, mix(float(0.47).sub(blue.mul(0.16)), float(0.82), neve), extent))
        glint.assign(extent.mul(float(1).sub(neve.mul(0.7))).mul(float(0.12).add(blue.mul(0.25))))
        snow.assign(mix(snow, neve, extent))
        rock.assign(max(rock, extent))
      })

      iceCover.assign(max(iceCover, extent))
      crownWeight.mulAssign(float(1).sub(rockBase).mul(float(1).sub(extent)))

      // The tile tag continues beyond the graded strip. Allow the entire
      // shoulder and grain offset (1.65 + 1.25 m), then skip bare ground.
      If(kind.greaterThanEqual(float(2)).and(max(edge.x, edge.y).lessThan(3)), () => {
        const runway = float(1).sub(smoothstep(float(-0.5), float(1.65), max(edge.x, edge.y).add(grain.b.sub(0.5).mul(2.5)))).toVar()
        If(dist.lessThan(float(28)), () => {
          runway.assign(heightSplat(runway, grit.b.sub(groundHeight), nearGround))
        })
        const track = abs(delta.x.sub(1.07).add(rough.b.sub(0.5).mul(0.29)).add(grain.b.sub(0.5).mul(0.05)))
        const rut = float(1).sub(smoothstep(float(0.045), float(0.17).add(dist.mul(0.0006)), track)).mul(runway)
          .mul(float(1).sub(smoothstep(float(90), float(325), dist)))
          .mul(float(0.6).add(rough.b.mul(0.62)))
        rutDepth.assign(rut)
        If(kind.equal(float(4)), () => { iceCover.assign(max(iceCover, runway)) })
        const wear = float(1).sub(smoothstep(float(0.05), float(0.28), track)).mul(0.15).add(float(1).sub(smoothstep(float(0.5), float(3.8), delta.x)).mul(0.13))
        const runwayCol = kind.equal(float(2)).select(
          vec3(0.215, 0.198, 0.078),
          kind.equal(float(3)).select(
            vec3(0.39, 0.319, 0.21),
            kind.equal(float(4)).select(vec3(0.505, 0.661, 0.723), stones.mul(1.34)),
          ),
        )
        soil.assign(mix(soil, runwayCol.mul(float(1).sub(wear).sub(rut.mul(0.23))), runway))
        surfaceRoughness.assign(mix(surfaceRoughness, kind.equal(float(4)).select(float(0.43), float(0.9)), runway))
        cavity.mulAssign(float(1).sub(runway))
        rock.mulAssign(float(1).sub(runway))
        glint.mulAssign(float(1).sub(runway))
        crownWeight.mulAssign(float(1).sub(runway))
      })
    })

    // Graded gravel runway & Spruce Creek apron
    const detail = float(1).add(grain.b.sub(0.5).mul(0.49)).add(grain.a.sub(0.5).mul(0.26)).add(grit.b.sub(0.5).mul(1.27)).toVar()
    If(gravel.greaterThan(float(0)), () => {
      const across = vStrip.x.add(rough.b.sub(0.5).mul(0.54)).add(grain.b.sub(0.5).mul(0.085))
      const track = abs(abs(across).sub(1.07)).toVar()
      const line = abs(across).toVar()
      If(vLand.y.lessThan(float(4)), () => {
        const px23 = p.x.add(23)
        const taxi = p.y.sub(10).add(px23.mul(px23).mul(0.014)).add(rough.b.sub(0.5).mul(0.19))
        const fade = max(float(0), abs(p.x.add(27.5)).sub(21.5))
        track.assign(min(track, abs(abs(taxi).sub(1.07)).add(fade)))
        line.assign(min(line, abs(taxi).add(fade)))
      })
      const wear = float(1)
        .sub(smoothstep(float(0.04), float(0.27).add(dist.mul(0.0007)), track))
        .mul(float(1).sub(smoothstep(float(80), float(285), dist)))
        .mul(clamp(float(0.81).add(grain.b.sub(0.5).mul(1.55)).add(grain.a.sub(0.5).mul(0.44)), float(0.18), float(1)))
      rutDepth.assign(mix(rutDepth, wear, gravel))
      const traffic = float(1).sub(smoothstep(float(0.7), float(5.4), line))
      const damp = smoothstep(float(0.54), float(0.78), float(0.5).add(grain.b.sub(0.5).mul(0.72)).add(rough.b.sub(0.5).mul(1.04)).add(grain.a.sub(0.5).mul(0.075)))
      const base = vec3(0.218, 0.184, 0.146).add(vec3(0.081, 0.028, -0.042).mul(grit.a.sub(0.5)))
        .mul(float(1).sub(rough.b.sub(0.5).mul(0.47)).sub(damp.mul(0.26)).sub(traffic.mul(0.18)).sub(wear.mul(0.3)))
      // Between metre-scale grading and individual stamped stones there
      // are seams of fines and exposed mineral. Use the existing scanned
      // alluvium layer at 6.25 mm per texel on a separate bearing.
      const aggregate = base.toVar()
      // A raking pixel can span several stones. The finer aggregate
      // loses relief as its mips average together. Recover some of that
      // contrast over 16–63 mm footprints without narrowing the filter.
      const filtered = clamp(metreLod.mul(0.5).add(3), float(0), float(1)).mul(0.55).toVar()
      If(dist.lessThan(130), () => {
        const pitch = 3.2
        const turn = (q: Vec2Node) => vec2(q.x.mul(0.96 / pitch).add(q.y.mul(0.28 / pitch)), q.y.mul(0.96 / pitch).sub(q.x.mul(0.28 / pitch)))
        const bed = turn(p.add(vec2(1.2, -0.8).mul(rough.b.sub(0.5))).add(vec2(0.35, -0.29).mul(grain.b.sub(0.5))))
        const lod = metreLod.add(scanBias).sub(Math.log2(pitch))
        const stone = pbrAlbedoTex.sample(bed).depth(float(3)).level(lod)
        const relief = pbrNormalTex.sample(bed).depth(float(3)).level(lod)
        const minerals = clamp(stone.rgb.div(vec3(0.219, 0.147, 0.106)), vec3(0.46), vec3(1.93))
        const loose = float(1).sub(smoothstep(float(45), float(130), dist)).mul(float(1).sub(wear.mul(0.48)))
        aggregate.mulAssign(mix(vec3(1), minerals, loose))
        const nx = relief.r.sub(0.461), nz = float(0.477).sub(relief.g)
        const grad = vec2(nx.mul(0.96).sub(nz.mul(0.28)), nz.mul(0.96).add(nx.mul(0.28)))
        // Allow the scanned facets to break up the rounded chip tops.
        // Pressed wheel paths keep less loose gravel than the margins.
        grit.rg.addAssign(grad.mul(1.45).mul(loose).add(grit.rg.sub(0.5).mul(filtered.sub(0.3))).mul(gravel))
        groundHeight.assign(mix(groundHeight, stone.a, gravel.mul(loose)))
      })
      soil.assign(mix(soil, aggregate, gravel))
      detail.assign(mix(detail, float(1).add(grain.a.sub(0.5).mul(0.22).add(grit.b.sub(0.5).mul(filtered.add(1.05))).mul(float(1).sub(wear.mul(0.37)))), gravel))
      surfaceRoughness.assign(mix(surfaceRoughness, float(0.94).sub(wear.mul(0.04)), gravel))
      cavity.mulAssign(float(1).sub(gravel))
      rock.mulAssign(float(1).sub(gravel))
      pool.mulAssign(float(1).sub(gravel))
      reflectedPool.mulAssign(float(1).sub(gravel))
      crownWeight.mulAssign(float(1).sub(gravel))
    })

    // A passing shadow cools the ground without covering the sky. The
    // short-range shadow map already resolves branches near the aircraft.
    const shelter = float(0).toVar()
    const beam = float(1).sub(vSpecies.w.mul(0.96)).toVar()
    If(dist.lessThan(float(565)), () => {
      const shadeWidth = (params.shadows.image as { width: number } | null)?.width ?? 1
      const shadeLod = metreLod.add(Math.log2(shadeWidth / shadeSpan))
      const sky = shadowsTex.sample(p.div(float(shadeSpan))).level(shadeLod).rg
      const stand = float(1).sub(smoothstep(float(360), float(565), dist))
      shelter.assign(float(1).sub(sky.g).mul(stand))
      const projected = stand.mul(smoothstep(float(17), float(34), dist))
      beam.mulAssign(float(1).sub(float(1).sub(sky.r).mul(0.93).mul(projected)))
    })
    const exposure = float(1).sub(shelter.mul(0.68))

    const shadeScale = mix(max(float(0.16), detail), float(1), max(pool, max(snow, vLand.w)).mul(0.82))
      .mul(float(1).sub(wet.mul(0.48)))
    const albedo = soil.mul(shadeScale).toVar()

    // Live weather snow dusting (isolating non-crown ground)
    const wxDust = float(0).toVar()
    If(uWxSnow.greaterThan(float(0)).and(wet.equal(float(0))).and(pool.equal(float(0))).and(vGround.y.greaterThan(float(0.1))), () => {
      const pocket = smoothstep(float(0.025), float(0.72), vSpecies.z)
      const crestS = smoothstep(float(0.05), float(0.82), vSpecies.z.negate())
      const leeS = smoothstep(float(-0.14), float(0.47), axis.x.add(axis.z.mul(0.23)))
      const lipS = crestS.mul(leeS).mul(rock)
      const sunS = beam.mul(max(float(0), dot(axis, uWxSun)))
      const seamsS = rough.b.mul(0.68).add(broad.b.mul(0.32)).add(grain.b.sub(0.5).mul(0.18))
      const shelter = seamsS.add(pocket.mul(0.28)).add(lipS.mul(0.19)).sub(crestS.sub(lipS).mul(0.22)).sub(sunS.mul(0.14))
      const benchS = smoothstep(float(0.56), float(0.94), slope.add(pocket.mul(0.09)).add(lipS.mul(0.06)))
      const catchment = smoothstep(float(0.53), float(0.78), shelter.add(uWxSnow.mul(0.37)).sub(rock.mul(float(1).sub(benchS)).mul(0.18)))
      wxDust.assign(uWxSnow.mul(0.62).mul(benchS).mul(catchment).mul(float(1).sub(max(snow, vLand.w))))
      const powder = vec3(0.67, 0.74, 0.82).mul(mix(float(1), exposure, float(0.55))).mul(float(1).add(lipS.mul(0.065)))
      const crownPart = crownWeight.mul(crown).mul(shadeScale)
      const groundPart = max(vec3(0), albedo.sub(crownPart))
      albedo.assign(crownPart.add(mix(groundPart, powder.mul(float(1).sub(crownWeight)), wxDust)))
    })

    // Live weather rain film darkening & upgraded rainwater puddle realism
    const groundShare = float(1).sub(crownWeight).mul(float(1).sub(pool))
    const moisture = max(wet, uWxWet.mul(float(1).sub(max(vLand.w, snow))).mul(float(1).sub(wxDust)))
    If(uWxWet.greaterThan(float(0)), () => {
      const retention = clamp(rough.b.mul(0.58).add(grain.b.mul(0.42)).add(vSpecies.z.mul(0.42)).add(float(1).sub(exposure).mul(0.24)), float(0), float(1))
      const drain = gravel.mul(float(1).sub(retention))
      const film = smoothstep(drain.mul(0.42), float(1), uWxWet)
      const absorption = float(0.14).add(retention.mul(0.16)).add(rock.mul(0.05)).sub(drain.mul(0.05))
      const visibleDust = wxDust.mul(float(1).sub(crownWeight))
      albedo.mulAssign(float(1).sub(film.mul(absorption).mul(float(1).sub(max(snow, vLand.w))).mul(float(1).sub(visibleDust)).mul(float(1).sub(pool))))
    })

    // Dry grass, gravel and soil cannot produce a specular term. The
    // roughness floor is at most .51 and cannot bring a matte surface
    // below the .85 cutoff. Damp beds and dry ice still take the full path.
    const specularLimit = float(0.85)
    const perceptual = surfaceRoughness.toVar()
    const puddle = float(0).toVar()
    If(moisture.greaterThan(0).or(surfaceRoughness.lessThan(specularLimit)), () => {
      const filmRoughness = mix(surfaceRoughness, min(float(0.38), surfaceRoughness), moisture)
      const dryFloor = float(0.34).add(smoothstep(float(75), float(850), dist).mul(0.17))
      perceptual.assign(max(filmRoughness, dryFloor))

      If(dist.lessThan(36).and(submerged.not()).and(moisture.greaterThan(0)), () => {
        const loose = float(1).sub(rock).mul(float(1).sub(smoothstep(float(0.1), float(0.5), max(snow, iceCover))))
        const nearLoose = float(1).sub(smoothstep(float(20), float(36), dist)).mul(loose)
        If(nearLoose.greaterThan(0), () => {
          const depression = float(0.5)
            .sub(grit.b)
            .add(float(0.5).sub(groundHeight).mul(0.26))
            .add(cavity.mul(0.24))
            .add(worldCurv.mul(0.14))
            .add(rutDepth.mul(0.24))
            .add(float(0.5).sub(grain.b).mul(0.16))
          const filled = smoothstep(float(0.16), float(0.23), depression.add(moisture.mul(0.12)))
          const basin = smoothstep(float(0.955), float(0.996), slope).mul(float(1).sub(smoothstep(float(0.49), float(0.59), grit.b)))
          puddle.assign(filled.mul(basin).mul(smoothstep(float(0), float(0.5), moisture)).mul(groundShare).mul(nearLoose))
          // Crisp mirror-smooth rainwater puddles in ruts/hollows while raised gravel stays matte!
          perceptual.assign(mix(perceptual, mix(max(surfaceRoughness, dryFloor), float(0.06), puddle), nearLoose))
          albedo.mulAssign(float(1).sub(puddle.mul(0.16)))
        })
      })
    })

    // World normal with terrain relief, alpine rock fractures, and flattened puddles/pools
    const relief = rough.rg.sub(0.5).mul(0.78).add(broad.rg.sub(0.5).mul(0.62).mul(upland))
      .mul(float(1).sub(gravel.mul(0.48)))
      .add(groundPbrNorm.mul(0.68).mul(float(1).sub(canopy.mul(0.72))).mul(float(1).sub(gravel)))
      .toVar()
    If(dist.lessThan(float(1100)), () => {
      const rStr = float(0.6).add(shore.mul(0.28)).add(grain.b.mul(0.22)).sub(bog.mul(0.38).mul(float(1).sub(hummock.mul(0.85))))
      relief.addAssign(grain.rg.sub(0.5).mul(1.05).add(grit.rg.sub(0.5).mul(2.3)).mul(rStr))
    })
    relief.assign(mix(relief, crownNormal.mul(float(0.94).add(rough.b.mul(0.43))), canopy.mul(float(1).sub(gravel))))
    const bump = mix(vec3(relief.x, float(0), relief.y), fracture, rock).mul(float(1).sub(pool.mul(0.98))).mul(float(1).sub(puddle)).toVar()
    bump.subAssign(axis.mul(dot(axis, bump)))
    const cap = float(0.85).div(sqrt(max(float(0.85 ** 2), dot(bump, bump))))
    const wNorm = normalize(axis.add(bump.mul(cap.mul(mix(float(0.86), float(1.38), rock))))).toVar()

    // Sky/ridge AO & micro-shadow factor
    const recess = clamp(cavity.add(float(0.5).sub(grit.b).mul(0.72).mul(float(1).sub(rock))).add(max(worldCurv, float(0)).mul(0.26)), float(0), float(1)).mul(groundShare)
    const skyAO = clamp(vLightResp.x.mul(float(1).sub(recess.mul(0.5))).mul(float(1).sub(shelter.mul(0.61))).mul(microShade), float(0.18), float(1)).toVar()

    // Muskeg pool & rainwater puddle grazing Fresnel sky glint + glacier ice subsurface scatter
    const viewDirW = normalize(cameraPosition.sub(vGround))
    const grazing = float(1).sub(clamp(dot(wNorm, viewDirW), float(0), float(1)))
    const fresnel = grazing.mul(grazing)
    const mirrorWeight = max(reflectedPool, puddle)
    const skylight = uWxLight.rgb.mul(vec3(0.41, 0.49, 0.59)).mul(exposure)
    const emissiveCol = vec3(0).toVar()
    const weather = params.wx
    // Dry ground needs neither a reflection vector nor Fresnel. Leave them
    // local to the wet, ice and direct specular paths below.
    If(mirrorWeight.greaterThan(float(0)), () => {
      const reflectedLight = skylight.toVar()
      if (weather) {
        const above = vec3(viewDirW.x.negate(), abs(viewDirW.y), viewDirW.z.negate())
        const clear = weather.skyScatter(above).mul(weather.uniforms.gain).mul(exposure)
        const blueSky = float(1).sub(smoothstep(float(0.2), float(0.85), weather.uniforms.deck.z))
        reflectedLight.assign(mix(skylight, clear, blueSky.mul(0.76)))
      }
      emissiveCol.assign(reflectedLight.mul(mirrorWeight).mul(float(0.022).add(fresnel.mul(fresnel).mul(0.74))))
    })
    If(glint.greaterThan(float(0)), () => {
      emissiveCol.addAssign(uWxLight.rgb.mul(vec3(0.018, 0.098, 0.142)).mul(glint).mul(float(0.45).add(float(0.55).mul(float(1).sub(vSpecies.w)))))
    })

    // At twilight the valley sky is brighter toward the low sun.
    // Open turf scatters that broad light between the blades. Use the
    // same sky tint and strength as the air above it, with full shelter.
    if (weather) {
      const horizon = weather.uniforms.airColumn
      If(horizon.w.greaterThan(0), () => {
        const mineral = max(max(gravel, shore), max(rock, iceCover))
        const turf = float(1).sub(max(max(mineral, wet), max(snow, wxDust))).mul(groundShare).mul(float(1).sub(puddle))
        const scatter = float(0.94).add(dot(wNorm, uWxSun).mul(0.72))
        emissiveCol.addAssign(albedo.mul(horizon.rgb).mul(horizon.w.mul(skyAO).mul(turf).mul(scatter)))
      })
    }

    // The eastern and western slopes take turns catching the last beam.
    // Snow and exposed seams carry their own albedo into the warm light.
    If(vLightResp.y.greaterThan(float(0)), () => {
      const slopeLight = max(float(0), dot(wNorm, uWxSun))
      const lit = vLightResp.y.mul(slopeLight.mul(1.35).add(0.045))
      emissiveCol.addAssign(albedo.mul(vec3(1.0, 0.355, 0.153)).mul(lit))
    })

    // Saturated gravel keeps its sky reflection even after rain stops.
    // Use the same moisture as the direct highlight. The slope sets the
    // reflection envelope and the stone normals break it up without
    // flashing white as individual facets pass through a grazing angle.
    // Waterlogged peat between open pools and dry sedge has a rough
    // film like the bank. Count only the area outside the clear mirror.
    const dampPeat = pool.sub(reflectedPool)
    If(max(uWxWet, max(wet.mul(shore), dampPeat)).greaterThan(float(0)), () => {
      const angle = float(1).sub(clamp(dot(axis, viewDirW), float(0), float(1)))
      const edge = mix(angle, grazing, float(0.32))
      const gloss = edge.mul(edge)
      // Wet grass breaks up that coat. Rock and graded gravel hold it.
      const mineral = max(gravel, max(rock, shoreFilm))
      const coat = moisture.mul(groundShare).mul(float(1).sub(puddle)).mul(float(1).sub(wxDust))
        .mul(mix(float(0.16), float(1), mineral)).add(dampPeat.mul(0.52))
      const skyView = clamp(wNorm.y.mul(0.72).add(0.28).sub(recess.mul(0.36)), float(0.04), float(1))
      const reflectance = float(0.044).add(gloss.mul(gloss).mul(0.18))
      emissiveCol.addAssign(skylight.mul(coat).mul(skyView).mul(reflectance))
    })

    // Analytic GGX direct sun specular ONLY on wet rock, rainwater puddles, and ice
    // (skips expensive 3D PMREM cubemap IBL fetches on 95% dry matte terrain pixels!).
    If(perceptual.lessThan(specularLimit).and(uWxSun.y.greaterThan(float(0))), () => {
      const clampedRough = clamp(perceptual, float(0.06), float(0.98))
      const nl = max(float(0), dot(wNorm, uWxSun))
      const nv = max(float(0.001), dot(wNorm, viewDirW))
      const halfV = normalize(viewDirW.add(uWxSun))
      const nh = max(float(0), dot(wNorm, halfV))
      const alpha = clampedRough.mul(clampedRough)
      const a2 = alpha.mul(alpha)
      const denom = nh.mul(nh).mul(a2.sub(1)).add(1)
      const ggxD = a2.div(max(float(1e-5), denom.mul(denom).mul(3.14159265)))
      const sheen = clamp(float(0.88).sub(clampedRough).mul(1.8), float(0), float(1))
      const vis = beam.mul(params.wx ? params.wx.cloudDirect(vGround) : float(1))
      const fres = float(0.03).add(float(0.97).mul(fresnel.mul(fresnel)))
      emissiveCol.addAssign(uSunRad.rgb.mul(ggxD.mul(fres).mul(nl).div(max(float(0.15), nl.add(nv))).mul(sheen).mul(vis).mul(0.55)))
    })

    // Dev AOV modes (1: albedo, 2: world normal, 3: masks, 4: biomes)
    const finalAlbedo = albedo.toVar()
    If(uAov.greaterThan(float(0.5)), () => {
      If(uAov.lessThan(float(1.5)), () => {
        emissiveCol.assign(albedo)
        finalAlbedo.assign(vec3(0))
      }).ElseIf(uAov.lessThan(float(2.5)), () => {
        emissiveCol.assign(wNorm.mul(0.5).add(0.5))
        finalAlbedo.assign(vec3(0))
      }).ElseIf(uAov.lessThan(float(3.5)), () => {
        emissiveCol.assign(vec3(rock, snow, canopy))
        finalAlbedo.assign(vec3(0))
      }).Else(() => {
        emissiveCol.assign(vec3(bog, shore, upland))
        finalAlbedo.assign(vec3(0))
      })
    })

    return TerrainSurface(finalAlbedo, wNorm, skyAO, beam, emissiveCol)
  })

  // Wire single shared TerrainSurface evaluation into MeshLambertNodeMaterial cleanly
  // (.toVar() guarantees evalTerrain() runs ONCE per fragment instead of 4x!)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const surface = (evalTerrain() as any).toVar('terrainSurf')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  material.colorNode = surface.get('albedo') as any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  material.normalNode = normalize((mat3(cameraViewMatrix) as any).mul(surface.get('wNorm')))
  material.aoNode = surface.get('ao')
  // Only the sun casts shadows here. Preserve skylight under a ridge and
  // let landing lights illuminate the same surface in the evening.
  material.receivedShadowNode = (shadow = float(1)) => shadow.mul(surface.get('beam'))
  material.emissiveNode = surface.get('emissive')
  if (params.wx) {
    const radiance = output.rgb.mul(vAir.a).add(vAir.rgb)
    const debug = params.wx.uniforms.debugFog.greaterThan(float(0.5))
    material.outputNode = vec4(debug.select(vec3(vAir.a), radiance), output.a)
  }

  material.addEventListener('dispose', () => {
    depth.dispose()
    placeholder2D.dispose()
  })

  return {
    material, depth,
    uniforms: {
      snowlineShift: uSnowlineShift,
      riverStage: uRiverStage,
      aov: uAov,
    },
    setPbrTextures(albedo: T.DataArrayTexture, normal: T.DataArrayTexture) {
      pbrAlbedoTex.value = albedo
      pbrNormalTex.value = normal
      scanBias.value = Math.log2(albedo.image.width)
    },
  }
}
