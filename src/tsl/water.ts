import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  Discard,
  distance,
  dot,
  exp,
  float,
  Fn,
  fract,
  If,
  int,
  length,
  log2,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  reflect,
  refract,
  sin,
  smoothstep,
  sqrt,
  texture,
  textureSize,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { WeatherTSL } from './atmosphere'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec4Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyUniform = any

export type WaterUniforms = {
  textureMatrix: AnyUniform
  inverseRow: AnyUniform
  eyeOffset: AnyUniform
  sun: AnyUniform
  time: AnyUniform
  direct: AnyUniform
  stageM: AnyUniform
  discharge: AnyUniform
  freeze: AnyUniform
  submergedSite: AnyUniform
  windScale: AnyUniform
  headSea: AnyUniform
  climate: AnyUniform
  sunWater: AnyUniform
  bedSun: AnyUniform
  windDrift: AnyUniform
  axes: AnyUniform
  sector: AnyUniform
  windMean: AnyUniform
  pebblesReady: AnyUniform
  setWindMap(tex: T.Texture): void
  setFrothMap(tex: T.Texture): void
  setStones(tex: T.Texture, normal: T.Texture, ready: boolean): void
}

export type WaterTSLParams = {
  reflectionTex: T.Texture
  mirrorDepthTex: T.Texture
  fieldTex: T.Texture
  wavesTex: T.Texture
  stonesTex: T.Texture
  stoneNormalTex: T.Texture
  frothTex: T.Texture
  textureMatrix: T.Matrix4
  inverseRow: T.Vector4
  eyeOffset: T.Vector4
  sun: T.Vector3
  wx?: WeatherTSL
}

/**
 * First-principles WebGPU TSL Glacial River, Alpine Lake & Coastal Water Material.
 * Combines WebGPU Compute Stockham FFT wave slopes, planar mirror reflections with
 * oblique depth reprojection, Beer-Lambert spectral depth optics, submerged cobble
 * refraction & caustics, current-advected ripples/rapids/foam, GGX sun glints,
 * and unified aerial fog (preserving already-fogged mirror radiance).
 */
export function createWaterMaterial(params: WaterTSLParams) {
  const material = new MeshBasicNodeMaterial({
    fog: false,
    transparent: false,
    blending: T.CustomBlending,
    blendSrc: T.SrcAlphaFactor,
    blendDst: T.OneMinusSrcAlphaFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
    polygonOffset: true,
    polygonOffsetUnits: -1,
  })
  material.name = 'Glacial river (TSL)'

  const uTextureMatrix = uniform(params.textureMatrix)
  const uInverseRow = uniform(params.inverseRow)
  const uEyeOffset = uniform(params.eyeOffset)
  const uSun = uniform(params.sun)
  const uTime = uniform(0)
  const uDirect = uniform(1)
  const uStageM = uniform(0)
  const uDischarge = uniform(1)
  const uFreeze = uniform(0)
  const uSubmergedSite = uniform(new T.Vector2(1e6, 1e6))
  const uWindScale = uniform(1)
  const uHeadSea = uniform(0)
  const uClimate = uniform(new T.Vector4(0, 0, 1, 1))
  const uSunWater = uniform(new T.Vector4(0.5, 0.2, 0.8, 1))
  const uBedSun = uniform(new T.Vector4(0, 1, 0, 1))
  const uWindDrift = uniform(new T.Vector2(0, 0))
  const uAxes = uniform(new T.Vector4(0, 1, 1, 0))
  const uSector = uniform(0)
  const uWindMean = uniform(new T.Vector2(3, 1))
  const uPebblesReady = uniform(0)

  const reflTex = texture(params.reflectionTex)
  const mirrorDepth = texture(params.mirrorDepthTex)
  const fieldTex = texture(params.fieldTex)
  const wavesTex = texture(params.wavesTex)
  const windMapTex = texture(params.wavesTex)
  const stonesTex = texture(params.stonesTex)
  const stoneNormalTex = texture(params.stoneNormalTex)
  const frothTex = texture(params.frothTex)
  // These pairs start with shared fallback images. Keep their bindings
  // independent when Three builds the shader before the WebPs decode.
  // Otherwise the normal map can become the colour of the river bed.
  stoneNormalTex.mergeable = false
  windMapTex.mergeable = false
  frothTex.mergeable = false

  const vWorld = varying(vec3(0), 'vWatWorld')
  const vMirror = varying(vec4(0), 'vWatMirror')
  const vChannel = varying(vec4(0), 'vWatChannel')
  const vFlags = varying(vec4(0), 'vWatFlags') // (frozen, stage, tributary, lake)
  // Reflection uses only XY and W. Carry the bed slope in its unused Z.
  const vFall = vMirror.z

  // Helper: project 2D world point into flow/wind frame
  const along = Fn(([p, axis]: [Vec2Node, Vec2Node]) => {
    return vec2(p.x.mul(axis.y).sub(p.y.mul(axis.x)), dot(p, axis))
  })

  // The two current headings advect different UVs on the same clock.
  // Compute their half-cycle offsets and energy-preserving weights once.
  const parcelCycle = (phase: FloatNode) => {
    const t = fract(vec2(phase, phase.add(0.5)))
    const weights = smoothstep(vec2(0), vec2(1), vec2(1).sub(abs(t.mul(2).sub(1))))
    const inv = float(1).div(max(float(1e-4), length(weights)))
    return { offset: t.sub(0.5), blend: weights.mul(inv) }
  }
  const driftTex = (
    texNode: typeof fieldTex,
    p: Vec2Node,
    dx: Vec2Node,
    dy: Vec2Node,
    velocity: Vec2Node,
    { offset, blend }: ReturnType<typeof parcelCycle>,
  ) => {
    // The two phases move independently but have the same footprint.
    const gradX = dx.toVar()
    const gradY = dy.toVar()
    const a = texNode.sample(p.sub(velocity.mul(offset.x))).grad(gradX, gradY)
    const b = texNode.sample(p.sub(velocity.mul(offset.y)).add(0.37)).grad(gradX, gradY)
    return a.sub(0.5).mul(blend.x).add(b.sub(0.5).mul(blend.y))
  }

  // Rounded, stationary pillows over a gravel step; blends two nearest fixed
  // cardinal/diagonal headings so curved bends never distort or tear coordinates.
  const pillowWave = Fn(([p, axis]: [Vec2Node, Vec2Node]) => {
    const crossAxis = vec2(axis.y, axis.x.negate())
    const bend = dot(p, crossAxis).mul(0.39)
    const phase = dot(p, axis).mul(0.86).add(sin(bend).mul(1.45))
    const grad = axis.mul(0.86).add(crossAxis.mul(cos(bend).mul(0.5655)))
    const s = sin(phase)
    return vec3(grad.x.mul(s), grad.y.mul(s), cos(phase))
  })

  const currentAxes = (vel: Vec2Node) => {
    const a = abs(vel) as Vec2Node
    const axis = a.x.greaterThan(a.y).select(vec2(1, 0), vec2(0, 1))
    const diagSign = vel.x.mul(vel.y).lessThan(float(0)).select(float(-1), float(1))
    const diagonal = vec2(diagSign.mul(0.70710678), float(0.70710678))
    const blend = smoothstep(float(0), float(1), min(a.x, a.y).div(max(float(0.001), max(a.x, a.y))))
    return { axis, diagonal, blend }
  }
  const standingTrain = (p: Vec2Node, { axis, diagonal, blend }: ReturnType<typeof currentAxes>) =>
    mix(pillowWave(p, axis), pillowWave(p, diagonal), blend)

  // Helper: rapid energy from speed, depth, fall slope, and obstacle wake
  const rapidEnergy = Fn(([speed, depth, fall, wake]: [FloatNode, FloatNode, FloatNode, FloatNode]) => {
    const froude = speed.div(sqrt(max(float(0.12), depth).mul(9.81)))
    const shoal = smoothstep(float(0.22), float(0.93), froude)
    const chute = smoothstep(float(0.012), float(0.16), fall)
    const run = smoothstep(float(1.35), float(3.8), speed)
    const broken = min(float(1), shoal.mul(0.65).add(chute.mul(0.68)).add(run.mul(0.42)).add(wake.mul(0.48)))
    return smoothstep(float(0.06), float(0.32), depth).mul(smoothstep(float(0.12), float(1.25), speed)).mul(broken)
  })

  // --- Vertex Stage ---
  material.positionNode = Fn(() => {
    const flow = attribute('flow', 'vec4')
    const lane = attribute('lane', 'vec2')
    const response = attribute('response', 'float')

    const world = positionLocal.toVar()
    const frozen = uFreeze.greaterThan(float(0.5)).and(response.lessThan(float(0))).select(float(1), float(0))
    const tributary = lane.x.greaterThanEqual(float(999.5)).select(clamp(lane.x.sub(1000), float(0), float(1)), float(0))
    const stage = max(float(0), response).mul(uStageM)
    If(flow.w.greaterThanEqual(float(0)), () => {
      world.y.addAssign(stage)
    })
    const lake = response.lessThan(float(0)).select(float(1), float(0))
    const fall = max(float(0), abs(lane.y).sub(1))

    // Near-camera physical wave vertex displacement
    If(flow.w.greaterThanEqual(float(0)).and(frozen.equal(float(0))).and(lane.y.greaterThan(float(0))), () => {
      const nearGrid = float(1).sub(smoothstep(float(20), float(39), distance(positionLocal, cameraPosition)))
      const depth = flow.z.add(stage)
      const windSpeed = length(uWindMean)
      const lift = smoothstep(float(3), float(16), windSpeed).mul(smoothstep(float(0.25), float(1.6), depth)).mul(nearGrid)
      If(lift.greaterThan(float(0)), () => {
        const wSample = wavesTex.sample(positionLocal.xz.sub(uWindDrift.mul(0.25)).mul(0.075)).level(float(0))
        world.y.addAssign(wSample.b.sub(0.5).mul(lift).mul(0.32))
      })
      If(nearGrid.greaterThan(float(0)).and(flow.w.greaterThan(float(0))), () => {
        const vel = flow.xy.mul(uDischarge)
        const sp = length(vel)
        const energy = rapidEnergy(sp, depth, fall, max(float(0), flow.w.sub(0.35)))
        const stWave = standingTrain(positionLocal.xz, currentAxes(vel))
        world.y.addAssign(stWave.z.mul(nearGrid).mul(energy).mul(0.085))
      })
    })

    vWorld.assign(world)
    const projected = uTextureMatrix.mul(vec4(world, float(1)))
    vMirror.assign(vec4(projected.xy, fall, projected.w))
    vChannel.assign(vec4(flow.x, flow.y, flow.z.add(stage), flow.w))
    vFlags.assign(vec4(frozen, stage, tributary, lake))
    return world
  })()

  // Reject the terrain underneath fully opaque stretches before its
  // landscape shader runs. Keep the banks, shoreline decals, shoals and
  // sunken hull open for the regular blended water pass. Even the widest
  // creek fade ends at 0.24 + 0.6 / 2 metres. The colour pass already
  // has a one-unit forward depth offset to avoid fighting the river bed.
  const hullRadius = 13
  const hullRangeSq = () => {
    const offset = vWorld.xz.sub(uSubmergedSite)
    return dot(offset, offset)
  }
  const occluder = new MeshBasicNodeMaterial({ colorWrite: false, fog: false })
  occluder.name = 'Deep water depth'
  occluder.positionNode = material.positionNode
  occluder.fragmentNode = Fn(() => {
    If(vChannel.w.lessThan(0).or(vChannel.z.lessThan(0.55)).or(hullRangeSq().lessThan(hullRadius ** 2)), () => {
      Discard()
    })
    return vec4(0)
  })()

  // --- Fragment Stage ---
  const gravelBed = Fn(([p, dx, dy, lightVec, beamVal]: [Vec2Node, Vec2Node, Vec2Node, Vec4Node, FloatNode]) => {
    // Both stone decoders and the final sand tint use these samples.
    const sand = fieldTex.sample(p.mul(0.36)).grad(dx.mul(0.36), dy.mul(0.36)).toVar()
    const scale = vec2(0.35, -0.35)
    const uvS = p.add(sand.rg.sub(0.5).mul(0.017)).mul(scale)
    const stone = stonesTex.sample(uvS).grad(dx.mul(scale), dy.mul(scale)).toVar()
    const nrm = vec3(0, 1, 0).toVar()
    const rock = vec3(0.2).toVar()
    If(uPebblesReady.greaterThan(float(0.5)), () => {
      // Normal relief affects only the direct term, never the rock colour.
      If(beamVal.mul(lightVec.w).notEqual(0), () => {
        const tangent = stoneNormalTex.sample(uvS).grad(dx.mul(scale), dy.mul(scale)).xyz.mul(2).sub(1)
        nrm.assign(normalize(vec3(tangent.x, tangent.z, tangent.y.negate())))
      })
      rock.assign(stone.rgb)
    }).Else(() => {
      nrm.assign(normalize(vec3(stone.b.sub(0.5), float(0.72), float(0.5).sub(stone.a))))
      rock.assign(mix(vec3(0.16, 0.18, 0.21), vec3(0.32, 0.225, 0.135), stone.g).mul(stone.r))
    })
    return rock.mul(float(0.52).add(beamVal.mul(lightVec.w).mul(max(float(0), dot(lightVec.xyz, nrm))))).mul(float(0.62).add(sand.a.mul(0.72)))
  })

  material.fragmentNode = Fn((builder) => {
    // TSL expressions are lazy. Capture gradients while the whole pixel quad
    // is active, before water, ice, gravel and bed visibility diverge. The
    // bed shares world XZ with the surface, so differentiate it only once.
    const depth = vChannel.z
    const bedPoint = vec4(vWorld.x, vWorld.y.sub(depth), vWorld.z, depth)
    const bedPointDx = dFdx(bedPoint).toVar()
    const bedPointDy = dFdy(bedPoint).toVar()
    const pDx = bedPointDx.xz
    const pDy = bedPointDy.xz
    const depthGrad = vec2(bedPointDx.w, bedPointDy.w)
    const depthPixel = min(float(0.6), abs(depthGrad.x).add(abs(depthGrad.y))).toVar()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const mirrorPixel = vMirror.xy.div(max(float(0.001), vMirror.w)).mul(vec2(textureSize(reflTex, int(0)) as any))
    const mx = dFdx(mirrorPixel)
    const my = dFdy(mirrorPixel)
    const mirrorSpread = dot(mx, mx).add(dot(my, my)).toVar()

    // The bed, sediment, foam and ice see the same sky as the bank.
    // The planar reflection has already been lit. Never dim it a second time.
    const skyLight = params.wx
      ? min(vec3(1), params.wx.uniforms.light.rgb.add(params.wx.uniforms.solarScale.mul(0.26)))
      : vec3(1)
    const eye = cameraPosition.sub(vWorld)
    const dist = length(eye).toVar()
    const view = eye.div(max(float(0.001), dist))
    const frozen = vFlags.x
    const stage = vFlags.y
    const tributary = vFlags.z
    const lake = vFlags.w

    // Dry triangles and the fully faded gravel apron still write depth.
    // Neither needs a colour or shadow sample.
    const shoreVisible = vChannel.w.lessThan(0).and(dist.lessThan(64))
    const waterVisible = vChannel.w.greaterThanEqual(0).and(depth.greaterThan(0))
    const reach = vec4(0).toVar()
    const beam = uDirect.toVar()
    If(shoreVisible.or(waterVisible), () => {
      reach.assign(fieldTex.sample(vWorld.xz.div(156)).grad(pDx.div(156), pDy.div(156)))
      const wx = params.wx
      if (wx) {
        // cloudDirect fades to unit transmission at and below the horizon.
        If(uDirect.greaterThan(0).and(wx.uniforms.sun.y.greaterThan(0)), () => {
          beam.mulAssign(wx.cloudDirect(vWorld))
        })
      }
    })
    // Wind is uniform over this mesh. No interpolation is needed.
    const knots = length(uWindMean).mul(1.94384)
    const swash = (current: FloatNode) => max(smoothstep(float(2), float(18), knots), current.mul(0.78))
      .mul(float(1).sub(smoothstep(float(0), float(0.5), frozen)))
      .mul(float(0.54).add(sin(uTime.mul(2.65).add(reach.b.mul(14))).mul(0.46)))

    const outCol = vec4(0, 0, 0, 0).toVar()
    const wxReflW = float(0).toVar()
    const wxReflCol = vec3(0).toVar()

    If(shoreVisible, () => {
      // Wet gravel shoreline apron decal
      const sw = swash(smoothstep(float(0.28), float(1.9), length(vChannel.xy.mul(uDischarge))))
      const wet = float(1).sub(smoothstep(float(0.02), float(0.46).add(min(float(0.02), depthPixel.mul(0.5))), vWorld.y.sub(stage).add(reach.b.sub(0.5).mul(0.34)).sub(sw.mul(0.14))))
      const alpha = wet.mul(smoothstep(float(-0.18), float(-0.02), vWorld.y.sub(stage))).mul(float(1).sub(smoothstep(float(16), float(64), dist)))
      If(alpha.greaterThan(0), () => {
        const shore = gravelBed(vWorld.xz, pDx, pDy, vec4(uSun, float(1)), beam).mul(mix(float(1.43), float(0.74), wet))
        outCol.assign(vec4(shore.mul(skyLight), alpha))
      })
    }).ElseIf(waterVisible.and(frozen.greaterThan(float(0.5))), () => {
      // Winter frozen alpine lake surface
      const frost = mix(vec3(0.24, 0.37, 0.43), vec3(0.63, 0.74, 0.77), smoothstep(float(0.27), float(0.72), reach.r))
      outCol.assign(vec4(frost.mul(skyLight).mul(float(0.47).add(beam.mul(0.53))), smoothstep(float(0), float(0.06), depth)))
    }).ElseIf(waterVisible, () => {
      const p = vWorld.xz
      const dPos = depth
      const velocity = vChannel.xy.mul(uDischarge).toVar()
      const speed = length(velocity).toVar() // channel speed before curl bends the advected UVs
      const river = smoothstep(float(0.03), float(0.34), vChannel.w).mul(smoothstep(float(0), float(0.23), speed))
      const wake = max(float(0), vChannel.w.sub(0.35))
      const shallow = float(1).sub(smoothstep(float(0.75), float(2.85), dPos))

      // Bind these in the common water path. Otherwise the catspaw, current
      // and lighting branches each issue their own texture reads.
      const swell = fieldTex.sample(p.sub(uWindDrift.mul(0.17)).mul(0.024)).grad(pDx.mul(0.024), pDy.mul(0.024)).toVar()
      const q = p.sub(uWindDrift.mul(0.074))
      const stretch = vec2(0.034, 0.0036)
      const laneA = fieldTex.sample(along(q, uAxes.xy).mul(stretch)).grad(along(pDx, uAxes.xy).mul(stretch), along(pDy, uAxes.xy).mul(stretch)).b
      const laneB = fieldTex.sample(along(q, uAxes.zw).mul(stretch)).grad(along(pDx, uAxes.zw).mul(stretch), along(pDy, uAxes.zw).mul(stretch)).b
      // Exact sector headings need only the leading wave train. At zero
      // wind even that sample is unused where catspaws cannot form.
      const puffGain = min(float(1), uWindScale).mul(float(1).sub(river)).mul(smoothstep(float(0.35), float(1.8), dPos))
      const lanes = float(0).toVar()
      If(knots.greaterThan(0).or(puffGain.greaterThan(0)), () => {
        lanes.assign(laneA)
        If(uSector.notEqual(0), () => { lanes.assign(mix(lanes, laneB, uSector)) })
        lanes.subAssign(0.5)
      })
      const gust = swell.b.sub(0.5).mul(0.65).add(lanes.mul(0.7)).add(reach.b.sub(0.5).mul(0.42))
      const breeze = smoothstep(float(0.2), float(20), knots.mul(float(1).add(gust)))
      const gale = smoothstep(float(13), float(32), knots)
      const energy = smoothstep(float(0.02), float(0.85), dPos).mul(float(1).sub(river.mul(0.34)))
      const white = smoothstep(float(12), float(19), knots).mul(energy)

      // Past the swash band, shelf is fully saturated even at the lowest
      // shoal sample. Its remaining contributions all require a current.
      const shoal = vec4(0.5).toVar()
      If(river.greaterThan(0).or(dPos.lessThan(0.65)), () => {
        shoal.assign(fieldTex.sample(p.div(61)).grad(pDx.div(61), pDy.div(61)))
      })
      const riffle = float(0).toVar()
      const shear = river.mul(min(float(1), wake.add(smoothstep(float(0.45), float(1.8), dPos).mul(float(1).sub(smoothstep(float(2), float(4), dPos))))))

      const stream = float(0).toVar()
      const standing = vec3(0).toVar()
      const wave = vec4(0).toVar()
      const chop = vec4(0).toVar()
      const ripplePhase = uTime.mul(0.31).add(reach.b.mul(0.48))
      // Use the angle to the mean plane. Basing this on the moving normal
      // would change the filter itself every time a crest passes the eye.
      const glancing = float(1).sub(smoothstep(float(0.06), float(0.5), abs(view.y))).toVar()

      If(river.greaterThan(float(0)), () => {
        riffle.assign(river.mul(rapidEnergy(speed, dPos, vFall, wake)))
        const curl = vec2(shoal.g.sub(0.5).negate(), shoal.r.sub(0.5))
        velocity.addAssign(curl.mul(shear).mul(min(uDischarge.mul(1.4), speed.mul(1.6))))
        const headings = currentAxes(velocity)
        const { axis, diagonal, blend } = headings
        const phase = parcelCycle(uTime.mul(0.19).add(reach.b.mul(0.35)))
        const qFlow = p.add(curl.mul(shear).mul(0.83))
        const sc = vec2(0.089, 0.014)
        // Reuse all three channels of each blend for direction and speed.
        const parcelA = driftTex(fieldTex, along(qFlow, axis).mul(sc), along(pDx, axis).mul(sc), along(pDy, axis).mul(sc), along(velocity, axis).mul(sc.div(0.19)), phase).rgb.toVar()
        const parcelB = driftTex(fieldTex, along(qFlow, diagonal).mul(sc), along(pDx, diagonal).mul(sc), along(pDy, diagonal).mul(sc), along(velocity, diagonal).mul(sc.div(0.19)), phase).rgb.toVar()
        const threadA = vec2(axis.y, axis.x.negate()).mul(parcelA.r).add(axis.mul(parcelA.g.mul(0.16)))
        const threadB = vec2(diagonal.y, diagonal.x.negate()).mul(parcelB.r).add(diagonal.mul(parcelB.g.mul(0.16)))
        const threadXY = mix(threadA as Vec2Node, threadB as Vec2Node, blend) as Vec2Node
        stream.assign(mix(parcelA.b, parcelB.b, blend).mul(river))
        const footprint = max(dot(pDx, pDx), dot(pDy, pDy))
        If(riffle.greaterThan(float(0)).and(footprint.lessThan(12)), () => {
          const warpP = p.add(shoal.rg.sub(0.5).mul(9.5)).add(reach.rg.sub(0.5).mul(14))
          standing.assign(standingTrain(warpP, headings).mul(float(1).sub(smoothstep(float(1), float(12), footprint))))
        })
        const ripples = p.add(threadXY.mul(0.21))
        // A crest must resolve in time as well as space. At grazing angles
        // the same slope sweeps more of the reflected bank across a pixel.
        // Even at native resolution a small ripple can move several
        // pixels between frames. Keep a temporal floor on its texture
        // footprint, from 2½ to 6½ ticks of the 60 Hz current.
        const travel = velocity.mul(glancing.mul(4 / 60).add(2.5 / 60))
        const rippleDx = dot(pDx, pDx).lessThan(dot(travel, travel)).select(travel, pDx)
        wave.assign(driftTex(wavesTex, ripples.mul(0.114), rippleDx.mul(0.114), pDy.mul(0.114), velocity.mul(0.114 / 0.31), parcelCycle(ripplePhase)))
        If(dist.lessThan(float(1400)), () => {
          const rP = ripples.add(wave.rg.mul(0.053))
          const rotP = vec2(rP.x.mul(0.8).sub(rP.y.mul(0.6)), rP.x.mul(0.6).add(rP.y.mul(0.8)))
          const rotDx = vec2(rippleDx.x.mul(0.8).sub(rippleDx.y.mul(0.6)), rippleDx.x.mul(0.6).add(rippleDx.y.mul(0.8)))
          const rotDy = vec2(pDy.x.mul(0.8).sub(pDy.y.mul(0.6)), pDy.x.mul(0.6).add(pDy.y.mul(0.8)))
          const rotVel = vec2(velocity.x.mul(0.8).sub(velocity.y.mul(0.6)), velocity.x.mul(0.6).add(velocity.y.mul(0.8)))
          chop.assign(
            driftTex(wavesTex, rotP.mul(0.53), rotDx.mul(0.53), rotDy.mul(0.53), rotVel.mul(0.53 / 0.31), parcelCycle(ripplePhase.add(0.27))).mul(
              float(1).sub(smoothstep(float(550), float(1400), dist)),
            ),
          )
        })
        wave.mulAssign(river)
        chop.mulAssign(river)
      })

      // Catspaws & WebGPU Compute Spectral Wave Slopes (64x64 dual-band FFT)
      const catspaw = float(0).toVar()
      If(puffGain.greaterThan(0), () => {
        const sc = vec2(0.0021, 0.0036)
        const cUv = p.sub(vec2(uTime.mul(0.9), uTime.mul(-0.45))).mul(sc).add(swell.rg.sub(0.5).mul(0.16))
        const puff = fieldTex.sample(cUv).grad(pDx.mul(sc), pDy.mul(sc)).b
        catspaw.assign(
          puffGain.mul(smoothstep(float(0.42), float(0.64), float(0.5).add(puff.sub(0.5).mul(0.95)).add(swell.b.sub(0.5).mul(0.42)).add(lanes.mul(0.38)))),
        )
      })
      const force = min(float(1.65), uWindScale.mul(0.32).add(catspaw.mul(0.55)).add(breeze.mul(0.82)).add(gale.mul(0.41)))
        .mul(float(0.55).add(energy.mul(0.45)))
        .mul(float(1).sub(river.mul(0.32)))

      // Sample both FFT spectral wave bands (26.4 m swell + 5.82 m capillary chop)
      const sLong = windMapTex.sample(p.div(26.4)).grad(pDx.div(26.4), pDy.div(26.4))
      // The short slope fades completely by 1200 m. Its only other use is
      // the near-bed caustic below 320 m, which needs the same sample.
      const sShort = vec4(0.5).toVar()
      const shortFade = float(1).sub(smoothstep(float(180), float(1200), dist))
      If(shortFade.greaterThan(0), () => {
        sShort.assign(windMapTex.sample(p.div(5.82)).grad(pDx.div(5.82), pDy.div(5.82)))
      })
      const longSlope = sLong.rg.sub(0.5).mul(force.mul(1.15))
      const shortSlope = sShort.ba.sub(0.5).mul(force.mul(0.85)).mul(shortFade)
      const tilt = longSlope.add(shortSlope).toVar()
      const unrotChop = vec2(chop.r.mul(0.8).add(chop.g.mul(0.6)), chop.r.mul(-0.6).add(chop.g.mul(0.8)))
      tilt.addAssign(wave.rg.mul(0.235).add(unrotChop.mul(0.21)).mul(clamp(speed.mul(0.36).add(riffle.mul(0.82)).add(stream.mul(0.72)), float(0), float(2.3))))
      tilt.addAssign(standing.xy.mul(riffle.mul(0.17)))

      const variance = smoothstep(float(280), float(4200), dist.div(max(float(0.28), abs(view.y))))
      tilt.mulAssign(float(1).sub(variance.mul(0.38)))
      const n = normalize(vec3(tilt.x, float(1), tilt.y))
      const nv = clamp(dot(n, view), float(0), float(1))

      // Snell refraction & Fresnel
      const transmitted = refract(view.negate(), n, float(1 / 1.333))
      const path = dPos.div(max(float(0.4), transmitted.y.negate()))
      const creek = tributary.mul(float(1).sub(smoothstep(float(0.4), float(1.4), dPos)))
      const openWater = float(1).sub(creek.mul(float(0.82).sub(smoothstep(float(0), float(0.4), dPos).mul(0.32))))
      const f0 = float(0.02)
      const grazing = float(1).sub(nv)
      const grazing2 = grazing.mul(grazing)
      const fresnel = f0.add(float(1).sub(f0).mul(grazing2.mul(grazing2).mul(grazing))).mul(smoothstep(float(0.01), float(0.18), path)).mul(openWater)

      // Planar mirror reflection with oblique depth parallax reprojection
      const reflected = reflect(view.negate(), n)
      const knee = max(float(0), float(0.016).sub(abs(reflected.y.sub(0.007))))
      const upward = vec3(reflected.x, max(reflected.y, float(0.007)).add(knee.mul(knee).mul(15.625)), reflected.z)
      const deltaRefl = upward.sub(vec3(view.x.negate(), view.y, view.z.negate()))
      const offsetRefl = uTextureMatrix.mul(vec4(deltaRefl.x, deltaRefl.y, deltaRefl.z, float(0)))
      const lever = min(dist, float(260)).mul(0.52).add(max(float(0), dist.sub(260)).mul(0.15))
      const ray = vMirror.add(offsetRefl.mul(lever))
      const uv0 = ray.xy.div(max(float(0.001), ray.w))
      const mDepth = mirrorDepth.sample(clamp(uv0, vec2(0.001), vec2(0.999))).level(float(0)).r
      const ndc = vec4(uv0.x.mul(2).sub(1), float(1).sub(uv0.y.mul(2)), mDepth, float(1))
      // The oblique inverse already expects raw device depth. Only the
      // clear-value test changes when the far plane is at zero.
      const skyDepth = builder.renderer.reversedDepthBuffer
        ? mDepth.lessThanEqual(float(0.000001))
        : mDepth.greaterThanEqual(float(0.999999))
      const hitRange = skyDepth.select(float(1), clamp(float(1).sub(ray.w.mul(dot(uInverseRow, ndc))), float(0), float(1)))
      const rayReproj = ray.add(uEyeOffset.mul(hitRange))
      const reflUv = clamp(rayReproj.xy.div(max(float(0.001), rayReproj.w)), vec2(0.001), vec2(0.999))

      const fast = smoothstep(float(0.28), float(1.9), speed).toVar()
      const surfaceRough = clamp(catspaw.mul(0.28).add(breeze.mul(0.75)).add(riffle.mul(0.7)).add(river.mul(fast).mul(0.35)), float(0), float(1))
      // Integrate the swept reflection in the same lookup. Leave still
      // lakes and the overhead view alone, including the refracted bed.
      const sweep = glancing.mul(river).mul(fast).mul(0.9)
      const spreadLod = log2(float(1).add(mirrorSpread.mul(0.32))).mul(0.5).add(sweep)
      const blur = min(float(3.6), spreadLod.add(float(0.4).add(hitRange.mul(0.6)).mul(riffle.mul(0.58).add(breeze.mul(0.82)).add(catspaw.mul(0.46)).add(surfaceRough.mul(0.32))))).add(variance.mul(0.4))
      const rawSky = reflTex.sample(reflUv).level(blur).rgb
      const escape = smoothstep(float(-0.067), float(0.072), reflected.y)
      const sky = rawSky.mul(float(0.56).add(escape.mul(0.44))).mul(float(1).sub(catspaw.mul(0.12).mul(float(1).sub(fresnel))))

      // Two-leg spectral Beer-Lambert optics (glacial rock flour vs emerald/cobalt alpine lakes)
      const load = clamp(river.mul(float(0.42).add(smoothstep(float(0.2), float(1.8), speed).mul(0.48)).add(stream.mul(0.22))).mul(float(1).sub(tributary.mul(0.78))), float(0), float(1))
      const riffleClear = float(1).sub(riffle.mul(0.36).mul(float(1).sub(smoothstep(float(0.12), float(1.3), dPos))))
      const invCosSun = float(1).div(sqrt(float(0.43722).add(uSun.y.mul(uSun.y).mul(0.56278))))
      const clearSun = clamp(beam, float(0), float(1)).mul(uSunWater.w).mul(smoothstep(float(0), float(0.16), uSun.y))
      const downPath = min(path.mul(1.95), dPos.mul(mix(float(1.193), invCosSun, clearSun)))
      const flourLoss = vec3(2.85, 1.8, 1.65).mul(riffleClear).div(max(float(0.1), uClimate.z))
      const lakeExt = vec3(0.46, 0.135, 0.088).div(max(float(0.1), uClimate.z))
      const tannin = lake.mul(float(1).sub(smoothstep(float(80), float(320), vWorld.y)))
      const tau = lakeExt.mul(path.add(downPath)).add(vec3(0.03, 0.085, 0.24).mul(tannin).mul(path.add(downPath)).div(max(float(0.1), uClimate.z)))
      const transmission = exp(mix(tau, flourLoss.mul(path.add(downPath)), load).negate())
      const veil = vec3(1).sub(exp(mix(lakeExt, flourLoss, load).mul(path).negate()))

      const plume = smoothstep(float(0.19), float(0.79), reach.b.mul(0.65).add(shoal.b.mul(0.35)).add(stream.mul(0.55)).add(wave.b.mul(0.12)))
      const emerald = vec3(0.0032, 0.0195, 0.0175).add(vec3(0.009, 0.026, 0.019).mul(exp(dPos.mul(-0.85))))
      const openLake = float(1).sub(load).mul(smoothstep(float(0.35), float(1.9), dPos))
      const sunward = clamp(float(0.66).add(dot(n.xz, uSun.xz).mul(1.65)), float(0.22), float(1.24))
      const aperture = float(0.18).add(smoothstep(float(0.065), float(0.52), nv).mul(0.82))
      const basin = vec3(0.0024, 0.0165, 0.015).add(vec3(0.0035, 0.013, 0.009).mul(clearSun).mul(sunward)).mul(float(0.32).add(aperture.mul(0.78)))
        .add(vec3(0.0075, 0.026, 0.056).mul(aperture).mul(float(0.35).add(clearSun.mul(0.65))))
      const poolCol = emerald.mul(mix(vec3(0.22, 0.32, 0.4), vec3(1, 1.05, 0.98), clearSun))
        .add(basin.mul(openLake).mul(float(1).sub(uClimate.x.mul(0.59))).mul(float(1).sub(uClimate.y.mul(0.64))))
        .mul(mix(vec3(1), vec3(0.94, 0.79, 0.46), tannin))
      const flour = mix(vec3(0.036, 0.112, 0.103), vec3(0.126, 0.258, 0.207), plume)
      const outwash = mix(vec3(0.076, 0.106, 0.09), vec3(0.168, 0.178, 0.152), plume)
      const riverBody = mix(flour, outwash, shallow.mul(0.47)).mul(float(0.43).add(clearSun.mul(0.45)))
      const body = mix(poolCol, riverBody, load).mul(veil).toVar()

      // Submerged cobble bed refraction + sunlight caustics
      const bedLight = max(transmission.r, max(transmission.g, transmission.b))
      If(bedLight.greaterThan(float(0.008)), () => {
        const face = cross(bedPointDx.xyz, bedPointDy.xyz)
        const grade = length(face.xz).div(max(float(1e-6), abs(face.y)))
        const shelf = float(1).sub(smoothstep(float(0.08), float(0.52), grade)).mul(float(1).sub(fast))
        const sediment = float(0.16).add(shelf.mul(0.54).mul(float(1).sub(load.mul(0.6))))
        const settle = smoothstep(float(0.04).sub(depthPixel.mul(0.5)), sediment.add(depthPixel.mul(0.5)), dPos).mul(float(1).sub(fast)).mul(mix(float(0.34), float(1), load))
        const sand = vec3(0.235, 0.2, 0.118).mul(float(0.52).add(beam.mul(0.48)))
        const meanStone = vec3(0.24, 0.2, 0.17).mul(0.55).mul(float(0.52).add(beam.mul(max(float(0), uSun.y))))
        const bottom = mix(meanStone.mul(0.72), sand.mul(float(0.78).add(dot(meanStone, vec3(0.3, 0.4, 0.3)).mul(0.9))), settle).mul(0.98).toVar()
        If(dist.lessThan(float(320)), () => {
          const bed = p.add(transmitted.xz.mul(path))
          const raySlope = transmitted.xz.div(max(float(0.4), transmitted.y.negate()))
          const bedDx = pDx.add(raySlope.mul(depthGrad.x)).toVar()
          const bedDy = pDy.add(raySlope.mul(depthGrad.y)).toVar()
          const lens = smoothstep(float(0.09), float(0.32), wave.b.add(chop.b.mul(0.57)).add(sShort.r.sub(0.5))).sub(0.16)
          const caustic = float(1).add(lens.mul(clearSun).mul(float(1).sub(load)).mul(0.62).mul(smoothstep(float(0.04), float(0.35), dPos)).mul(float(1).sub(smoothstep(float(1.5), float(4.2), dPos))))
          const stone = gravelBed(bed, bedDx, bedDy, uBedSun, beam)
          const nearBed = mix(stone.mul(0.74), sand.mul(float(0.78).add(dot(stone, vec3(0.3, 0.4, 0.3)).mul(0.9))), settle).mul(mix(float(1), caustic, float(1).sub(settle.mul(0.55))))
          bottom.assign(mix(nearBed, bottom, smoothstep(float(210), float(320), dist)))
        })
        const emerge = mix(float(0.56278).mul(mix(float(0.934), float(1).sub(uSunWater.y), clearSun)), float(1), load).mul(smoothstep(float(0.008), float(0.024), bedLight))
        body.addAssign(bottom.mul(vec3(1.02, 1.015, 0.955)).mul(transmission).mul(emerge))
      })

      // A shallow run of wet gravel breaks up the near-bank contour.
      // Reuse the shoal sample so this does not need another noise lookup.
      const shelf = smoothstep(float(0.035), float(0.49), dPos.add(shoal.b.sub(0.5).mul(0.23)))
      const waterCol = mix(body.mul(skyLight).mul(shelf.mul(0.4).add(0.6)), sky, fresnel).toVar()

      // No direct GGX lobe at night or under a fully obscured sun.
      If(clearSun.greaterThan(0), () => {
        const roughW = float(0.014).add(float(0.016).add(breeze.mul(0.052)).add(catspaw.mul(0.016)).mul(smoothstep(float(6), float(110), dist))).add(riffle.mul(0.018)).add(variance.mul(0.036))
        const halfVec = normalize(view.add(uSun))
        const ndh = max(float(0), dot(n, halfVec))
        const ndl = max(float(0), dot(n, uSun))
        const a2 = roughW.mul(roughW)
        const denomD = ndh.mul(ndh).mul(a2.sub(1)).add(1)
        const ggxD = a2.div(max(float(1e-5), denomD.mul(denomD).mul(3.14159265)))
        waterCol.addAssign(vec3(1.0, 0.88, 0.72).mul(ggxD).mul(ndl).mul(fresnel).mul(clearSun).mul(0.35).mul(openWater))
      })

      // Both shoreline fades reach full opacity within the swash band.
      // Only the submerged hull can show through deeper water.
      const opacity = float(1).toVar()
      const wash = float(0).toVar()
      If(dPos.lessThan(0.65), () => {
        // The depth grid resolves the bar but not the tops of individual
        // cobbles. Expose their crowns first on the high parts of the shoal.
        // Both scales come from the same stationary, mip-filtered field.
        // Only colour coverage moves. The surveyed surface stays pinned.
        const crown = clamp(shoal.a.mul(0.045).sub(shoal.b.mul(0.23)).add(0.13), float(0), float(0.07)).toVar()
        const edge = min(float(0.17), crown.add(0.084).add(depthPixel.mul(0.5)))
        const ripple = clamp(chop.b.mul(0.055).add(wave.b.mul(0.074)), float(-0.06), float(0.06))
        opacity.assign(mix(
          smoothstep(crown, edge, dPos.add(min(float(1), dPos.div(0.068)).mul(ripple))),
          smoothstep(float(0), float(0.24).add(depthPixel.mul(0.5)), dPos),
          creek,
        ))
        const sw = swash(river.mul(fast))
        const edgeDepth = dPos.sub(sw.mul(0.14)).add(wave.b.mul(0.09)).add(chop.b.mul(0.04))
        const bankEdge = float(1).sub(smoothstep(float(0.016), float(0.094).add(depthPixel.mul(0.5)), edgeDepth))
        wash.assign(bankEdge.mul(sw))
      })
      const wakeFoam = wake.mul(river)
      const caps = white.mul(smoothstep(float(0.08), float(0.31), lanes).mul(0.28).add(smoothstep(float(0.22), float(0.45), sLong.b.add(gust)).mul(0.55)))
      // Bubbles modulate these four nonnegative sources. Smooth water can
      // flow without breaking, in which case both froth reads contribute zero.
      const foamCover = float(0).toVar()
      If(riffle.add(wakeFoam).add(wash).add(caps).greaterThan(0), () => {
        const bubbles = float(0).toVar()
        If(dist.lessThan(320), () => {
          const driftUV = velocity.add(uWindMean.mul(0.05)).mul(0.87 / 0.31)
          const grainF = driftTex(frothTex, p.mul(0.87).add(tilt.mul(0.06)), pDx.mul(0.87), pDy.mul(0.87), driftUV, parcelCycle(ripplePhase)).rgb
          bubbles.assign(dot(grainF, vec3(0.42, 0.27, 0.16)).mul(float(1).sub(smoothstep(float(150), float(320), dist))))
        })
        const far = smoothstep(float(25), float(420), dist).mul(0.16)
        const clump = smoothstep(float(0.38).sub(far), float(0.58).add(far), float(0.5).add(shoal.r.sub(0.5).mul(1.15)).add(reach.g.sub(0.5).mul(0.75)).add(stream.sub(0.14).mul(0.42)))
        const broken = wave.b.mul(0.8).add(chop.b.mul(0.67)).add(chop.a.mul(0.15)).add(swell.b.sub(0.5).mul(0.52))
        const crest = smoothstep(float(0.43).sub(far), float(0.84).add(far), standing.z.mul(shoal.b.mul(0.48)).add(broken.mul(0.76)).add(bubbles))
        const line = float(1).sub(smoothstep(float(0.006), float(0.048).add(far), abs(stream.add(bubbles.mul(0.16)).sub(0.11))))
        const seam = smoothstep(float(0.1).sub(far), float(0.28).add(far), stream.add(swell.b.sub(0.5).mul(0.26)))
        const trail = smoothstep(float(-0.11), float(0.27), broken.add(bubbles).add(swell.b.sub(0.5).mul(0.45)))
        const churn = riffle.mul(float(0.32).add(clump.mul(0.68)))
        const airFoam = churn.mul(crest).mul(1.34)
          .add(trail.mul(line.mul(0.63).add(seam.mul(0.37))).mul(churn.mul(0.59).add(wakeFoam.mul(0.44))))
          .add(wash.mul(smoothstep(float(-0.14).sub(far), float(0.19).add(far), broken.add(bubbles).add(shoal.b.sub(0.5).mul(0.35)))).mul(0.78))
          .add(caps)
        foamCover.assign(clamp(airFoam.mul(float(1).add(bubbles)), float(0), float(1)).mul(float(1).sub(smoothstep(float(0), float(0.5), frozen))))
      })

      const windGain = float(1).add(breeze.mul(lanes.mul(0.48).add(gust.mul(0.21))))
      waterCol.mulAssign(windGain)
      waterCol.assign(mix(waterCol, vec3(0.79, 0.85, 0.83).mul(skyLight).mul(float(0.48).add(clearSun.mul(0.52))), foamCover))

      wxReflW.assign(fresnel.mul(float(1).sub(foamCover)))
      wxReflCol.assign(rawSky)

      const rangeSq = hullRangeSq()
      If(rangeSq.lessThan(hullRadius ** 2), () => {
        const drop = max(float(0.12), dPos.sub(1.5))
        const hullPath = drop.div(max(float(0.4), transmitted.y.negate()))
        const hullTrans = exp(lakeExt.b.mul(hullPath.add(drop.mul(invCosSun))).negate())
        opacity.mulAssign(float(1).sub(float(1).sub(smoothstep(float(7), float(hullRadius), sqrt(rangeSq))).mul(float(1).sub(fresnel)).mul(hullTrans)))
      })
      outCol.assign(vec4(waterCol, opacity))
    })

    // Scatter and attenuate only the unreflected share. The mirror already
    // includes the air between it and the reflected terrain.
    if (params.wx) {
      // Only the colour pass consumes this varying. Both passes share
      // the exact displaced position, including the near-camera waves.
      const vAir = varying(params.wx.vertexAir(positionLocal), 'vWatAir')
      const scatter = vAir.rgb.mul(float(1).sub(wxReflW))
      const reflected = wxReflCol.mul(wxReflW).mul(float(1).sub(vAir.a))
      outCol.rgb.assign(outCol.rgb.mul(vAir.a).add(scatter).add(reflected))
    }

    return outCol
  })()

  const uniforms: WaterUniforms = {
    textureMatrix: uTextureMatrix,
    inverseRow: uInverseRow,
    eyeOffset: uEyeOffset,
    sun: uSun,
    time: uTime,
    direct: uDirect,
    stageM: uStageM,
    discharge: uDischarge,
    freeze: uFreeze,
    submergedSite: uSubmergedSite,
    windScale: uWindScale,
    headSea: uHeadSea,
    climate: uClimate,
    sunWater: uSunWater,
    bedSun: uBedSun,
    windDrift: uWindDrift,
    axes: uAxes,
    sector: uSector,
    windMean: uWindMean,
    pebblesReady: uPebblesReady,
    setWindMap(tex: T.Texture) {
      windMapTex.value = tex
    },
    setFrothMap(tex: T.Texture) {
      frothTex.value = tex
    },
    setStones(tex: T.Texture, normal: T.Texture, ready: boolean) {
      stonesTex.value = tex
      stoneNormalTex.value = normal
      uPebblesReady.value = ready ? 1 : 0
    },
  }

  material.userData.uniforms = uniforms
  return { material, uniforms, occluder }
}
