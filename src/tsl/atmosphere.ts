import * as T from 'three'
import { StorageTexture } from 'three/webgpu'
import {
  abs,
  cameraPosition,
  clamp,
  Discard,
  dot,
  exp,
  float,
  Fn,
  fract,
  If,
  length,
  Loop,
  max,
  min,
  mix,
  output,
  positionWorld,
  pow,
  renderGroup,
  screenCoordinate,
  sin,
  smoothstep,
  texture,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec4Node = any

// Placeholder textures ensure every TSL shader compiles cleanly even before
// dynamic weather targets (cloud shadow, volumetric sky) are populated.
function make1x1Texture(r: number, g: number, b: number, a: number): T.DataTexture {
  const tex = new T.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, T.RGBAFormat)
  tex.minFilter = T.LinearFilter
  tex.magFilter = T.LinearFilter
  tex.needsUpdate = true
  return tex
}

function make1x1Volume(): T.Data3DTexture {
  const tex = new T.Data3DTexture(new Uint8Array([128, 128, 128, 255]), 1, 1, 1)
  tex.format = T.RGBAFormat
  tex.minFilter = T.LinearFilter
  tex.magFilter = T.LinearFilter
  tex.needsUpdate = true
  return tex
}

export const CLOUD_SHADOW_SPAN = 32000

/**
 * Single source of truth for all sky, weather, lighting, and atmosphere uniforms
 * shared across terrain, water, foliage, buildings, aircraft, clouds, and post.
 */
export type WeatherTSL = ReturnType<typeof createWeatherTSL>

const sceneWeather = new WeakMap<T.Scene, WeatherTSL>()

export function setSceneWeather(scene: T.Scene, wx: WeatherTSL) {
  sceneWeather.set(scene, wx)
}

export function getSceneWeather(scene: T.Scene): WeatherTSL | undefined {
  return sceneWeather.get(scene)
}

/**
 * Interleaved gradient noise (Jorge Jimenez) for banding-free sky dither and cloud ray jitter.
 */
export const ign = Fn(([coord]: [Vec2Node]) => {
  return fract(float(52.9829189).mul(fract(dot(coord, vec2(0.06711056, 0.00583715)))))
}).setLayout({
  name: 'ggIgn',
  type: 'float',
  inputs: [{ name: 'coord', type: 'vec2' }],
})

/**
 * Screen-space IGN-hashed alpha cutout for foliage, undergrowth, and treeline cards.
 * Eliminates opaque semi-transparent quad fringes on 1x HDR targets while keeping
 * smooth distance fades and crisp silhouettes at native 3.5K/4K resolution.
 */
export function discardHashedAlpha(alpha: FloatNode, minAlpha = 0.28, maxAlpha = 0.62, fade?: FloatNode) {
  const spread =
    fade === undefined
      ? float(maxAlpha - minAlpha)
      : float(maxAlpha - minAlpha).mul(smoothstep(float(1), float(0.75), fade))
  const mid = float((minAlpha + maxAlpha) * 0.5)
  const threshold = mid.add(ign(screenCoordinate.xy).sub(0.5).mul(spread))
  If(alpha.lessThan(threshold), () => {
    Discard()
  })
}

/**
 * Backlit translucent foliage transmission term (shared by birch crowns and understory sprays).
 */
export const leafTransmissionNode = Fn(([sunDotNormal, viewDotSun]: [FloatNode, FloatNode]) => {
  const forward = smoothstep(float(0.08), float(0.96), viewDotSun)
  const back = smoothstep(float(0.28), float(-0.35), sunDotNormal)
  return forward.mul(forward).mul(float(0.28).add(float(0.72).mul(back)))
}).setLayout({
  name: 'ggLeafTrans',
  type: 'float',
  inputs: [
    { name: 'sunDotNormal', type: 'float' },
    { name: 'viewDotSun', type: 'float' },
  ],
})

/**
 * Fresh wet snow settling on pale grey-green upper faces of conifer fans while
 * leaving dark inner needles, warm bark, and autumn birch leaves mostly untouched.
 */
export const foliageSnowNode = Fn(([color, snow]: [Vec3Node, FloatNode]) => {
  const value = dot(color, vec3(0.25, 0.65, 0.1))
  const warm = color.x.sub(color.z).div(max(value, float(1e-4)))
  const shelf = smoothstep(float(0.045), float(0.085), value).mul(
    float(1).sub(smoothstep(float(0.35), float(0.8), warm)),
  )
  return mix(color.mul(float(1).sub(float(0.22).mul(snow))), vec3(0.8, 0.85, 0.9), snow.mul(shelf))
}).setLayout({
  name: 'ggFoliageSnow',
  type: 'vec3',
  inputs: [
    { name: 'color', type: 'vec3' },
    { name: 'snow', type: 'float' },
  ],
})

export function createWeatherTSL(field: T.Texture, skyView: T.Texture, volume?: T.Data3DTexture) {
  const defaultShadow = make1x1Texture(255, 0, 0, 255)
  const defaultSkyCloud = make1x1Texture(0, 0, 0, 255)
  const defaultVolume = volume ?? make1x1Volume()

  // Live uniform nodes updated once per frame by skyDome / pipeline.
  const solar = uniform(new T.Vector3(0, 1, 0))
  const lunar = uniform(new T.Vector3(0, -1, 0))
  const pole = uniform(new T.Vector3(0, 0.88, -0.47))
  const disc = uniform(new T.Color(1, 1, 1))
  const sidereal = uniform(0)
  const starLight = uniform(0)
  const aurora = uniform(0)
  const seconds = uniform(0)
  const gain = uniform(1)

  const light = uniform(new T.Color(1, 1, 1))
  const sun = uniform(new T.Vector3(0, 1, 0))
  const sunRadiance = uniform(new T.Color(3, 3, 3))
  const nearSunRadiance = uniform(new T.Color(3, 3, 3))
  const solarScale = uniform(0)
  const air = uniform(new T.Color(0xa5bbcd))
  const airColumn = uniform(new T.Vector4(0.157, 0.227, 0.323, 0))
  const deck = uniform(new T.Vector4(1200, 500, 0.3, 0))
  const haze = uniform(new T.Vector4(0, 0, 0, 0))
  const drift = uniform(new T.Vector2(0, 0))
  const snow = uniform(0)
  const fall = uniform(new T.Vector4(0, 0, 0, 0))
  const shadowOrigin = uniform(new T.Vector4(0, 0, 0, 0))
  const jitter = uniform(0)
  const postCloud = uniform(0)
  const useCloudMap = uniform(0)
  const skyProjection = uniform(new T.Matrix4())
  const invRes = uniform(new T.Vector2(1, 1))
  const aircraftPos = uniform(new T.Vector3(0, 0, 0)).setGroup(renderGroup)
  const debugFog = uniform(0)

  // Texture nodes (swappable via .value without recompiling shaders!).
  const skyViewNode = texture(skyView)
  const fieldNode = texture(field)
  const volumeNode = texture3D(defaultVolume)
  const cloudShadowNode = texture(defaultShadow)
  const skyCloudNode = texture(defaultSkyCloud)

  function setCloudShadowTexture(tex: T.Texture | StorageTexture) {
    cloudShadowNode.value = tex
  }

  function setSkyCloudTexture(tex: T.Texture) {
    skyCloudNode.value = tex
  }

  function setVolumeTexture(tex: T.Data3DTexture) {
    volumeNode.value = tex
  }

  // A high summit or cloud top can still see the sun after the valley
  // floor has lost it. The horizon dips by roughly sqrt(2 h / R), plus
  // the same near-horizon refraction as the solar disc. Hand illumination
  // back to the ordinary direct light as the sun clears the horizon.
  const highLight = (height: FloatNode) => {
    const dip = max(float(0), height).mul(2 / 6371000).sqrt()
    // The upper limb of the refracted disc and forward-scattered light
    // reach the snow a few minutes before the centre clears the ridge.
    const limb = smoothstep(float(-0.016), float(0.008), solar.y.add(dip))
    const altitude = smoothstep(float(300), float(1550), height)
    return limb.mul(altitude).mul(float(1).sub(smoothstep(float(-0.008), float(0.067), sun.y)))
      .mul(float(1).sub(haze.w))
  }

  // Smooth sky scattering LUT lookup (32x32, sqrt-mapped elevation & solar azimuth).
  const skyScatter = (d: Vec3Node) => {
    const dXZ = d.xz
    const sXZ = solar.xz
    const denom = max(float(1e-8), dot(dXZ, dXZ).mul(dot(sXZ, sXZ)))
    const az = dot(dXZ, sXZ).div(denom.sqrt())
    const uvCoord = max(vec2(0, 0), vec2(float(0.5).sub(float(0.5).mul(az)), d.y)).sqrt()
    const mapped = uvCoord.mul(float(31 / 32)).add(float(0.5 / 32))
    return skyViewNode.sample(mapped).level(float(0)).rgb
  }

  // Cloud shadow map sampling: (R = direct transmission, G = dense shower core).
  const wxColumn = (worldXZ: Vec2Node) => {
    const uvCoord = worldXZ.sub(shadowOrigin.xy).div(float(CLOUD_SHADOW_SPAN))
    const edge = abs(vec2(worldXZ.sub(shadowOrigin.zw))).div(float(CLOUD_SHADOW_SPAN))
    const radius = max(edge.x, edge.y)
    const weight = float(1).sub(smoothstep(float(0.38), float(0.48), radius))
    const sampleRG = cloudShadowNode.sample(uvCoord.add(0.5)).level(float(0)).rg
    return mix(vec2(1, 0), sampleRG, weight)
  }

  // Direct solar beam transmission through the cloud deck at a world position.
  const cloudDirect = (worldPos: Vec3Node) => {
    const height = deck.x.sub(worldPos.y)
    const rise = clamp(height.div(max(float(0.18), sun.y)), float(0), float(14000))
    const projected = worldPos.xz.add(sun.xz.mul(rise))
    const below = float(1).sub(smoothstep(float(0), deck.y, height.negate()))
    const direct = wxColumn(projected).x
    return mix(float(1), direct, below.mul(smoothstep(float(0), float(0.06), sun.y)))
  }

  // Slab ray-interval intersection along vertical slope.
  const wxInterval = Fn(([eyeY, lo, hi, slope, limit]: [FloatNode, FloatNode, FloatNode, FloatNode, FloatNode]) => {
    const dy = abs(slope).lessThan(float(1e-6)).select(float(1e-6), slope)
    const t0 = lo.sub(eyeY).div(dy)
    const t1 = hi.sub(eyeY).div(dy)
    return clamp(vec2(min(t0, t1), max(t0, t1)), vec2(0, 0), vec2(limit, limit))
  }).setLayout({
    name: 'ggWxInterval',
    type: 'vec2',
    inputs: [
      { name: 'eyeY', type: 'float' },
      { name: 'lo', type: 'float' },
      { name: 'hi', type: 'float' },
      { name: 'slope', type: 'float' },
      { name: 'limit', type: 'float' },
    ],
  })

  const wxRim = Fn(() => {
    const a = min(float(240), deck.y.mul(0.55))
    const b = max(float(16).add(float(48).mul(haze.y).mul(haze.y)), deck.x.mul(0.28))
    return min(a, b)
  })

  // Analytic integral of exponentially thinning mountain air along one leg.
  const wxAerialDepth = Fn(([y0, len, slope]: [FloatNode, FloatNode, FloatNode]) => {
    const out = float(0).toVar()
    If(len.greaterThan(float(0)), () => {
      const rise = len.mul(slope).div(float(1200))
      const avg = abs(rise).lessThan(float(0.001)).select(float(1), float(1).sub(exp(rise.negate())).div(rise))
      out.assign(len.mul(avg).mul(exp(y0.negate().div(float(1200)))))
    })
    return out
  }).setLayout({
    name: 'ggWxAerialDepth',
    type: 'float',
    inputs: [
      { name: 'y0', type: 'float' },
      { name: 'len', type: 'float' },
      { name: 'slope', type: 'float' },
    ],
  })

  const wxAerial = Fn(([eyeY, distanceM, slope]: [FloatNode, FloatNode, FloatNode]) => {
    const out = float(1).toVar()
    If(distanceM.greaterThan(float(0)).and(haze.w.greaterThan(float(0))), () => {
      const depth = float(0).toVar()
      If(eyeY.greaterThanEqual(float(0)), () => {
        depth.assign(wxAerialDepth(eyeY, distanceM, slope))
      }).Else(() => {
        const h = eyeY.negate()
        const crossLen = slope.greaterThan(float(1e-6)).select(min(distanceM, h.div(slope)), distanceM)
        depth.assign(wxAerialDepth(h, crossLen, slope.negate()).add(wxAerialDepth(float(0), distanceM.sub(crossLen), slope)))
      })
      out.assign(exp(float(-0.00015).mul(haze.w).mul(depth)))
    })
    return out
  })

  const wxClearAir = Fn(([eyeY, limit, slope, layer]: [FloatNode, FloatNode, FloatNode, FloatNode]) => {
    // Mean height along the sightline. Looking down from a pass and up
    // from the valley now measure the same column. The thinner, low layer
    // falls off with height squared and leaves the upper ridges clear.
    const height = abs(eyeY).add(abs(eyeY.add(slope.mul(limit)))).mul(0.5)
    const lift = height.mul(0.004).add(1)
    const density = exp(height.mul(-0.00042)).add(layer.div(lift.mul(lift)))
    const airFactor = exp(limit.mul(-0.000099).mul(density))
    return airFactor.mul(float(1).sub(smoothstep(float(19000), float(23500), limit)))
  }).setLayout({
    name: 'ggWxClearAir',
    type: 'float',
    inputs: [
      { name: 'eyeY', type: 'float' },
      { name: 'limit', type: 'float' },
      { name: 'slope', type: 'float' },
      { name: 'layer', type: 'float' },
    ],
  })

  // 4-step geometric integral of valley mist and precipitation optical depth.
  // Returns vec3(tau, low.x, low.y).
  const wxLowTau = Fn(([eye, eyeY, d, base, rim, path]: [Vec3Node, FloatNode, Vec3Node, FloatNode, FloatNode, FloatNode]) => {
    const lo = eyeY.lessThan(float(0)).select(base.add(rim).negate(), float(-80))
    const low = wxInterval(eyeY, lo, base.add(rim), d.y, path).toVar()
    const tau = float(0).toVar()
    const aboveValley = haze.x.equal(float(0)).and(haze.y.lessThanEqual(float(0.05))).and(
      min(eye.y, eye.y.add(d.y.mul(path))).greaterThan(float(720)),
    )
    const lowLen = low.y.sub(low.x)
    If(aboveValley.not().and(lowLen.greaterThan(float(0))).and(haze.x.add(haze.y).greaterThan(float(1e-5))), () => {
      const start = low.x.toVar()
      const width = float(160).toVar()
      Loop(4, ({ i }) => {
        If(start.lessThan(low.y), () => {
          const remaining = low.y.sub(start)
          const stepM = i.equal(3).select(remaining, min(width, remaining)).toVar()
          const p = eye.add(d.mul(start.add(stepM.mul(0.5)))).toVar()
          const n = fieldNode.sample(p.xz.div(float(2440))).level(float(1)).b
          const h = abs(p.y)
          const mist = exp(h.negate().div(float(23).add(float(66).mul(n))))
            .mul(haze.y)
            .mul(float(0.0004).add(float(0.003).mul(n).mul(n)))
          const shower = haze.x
            .mul(float(0.56).add(float(0.88).mul(n)))
            .mul(float(1).sub(smoothstep(base.sub(rim), base.add(rim), h)))
          tau.addAssign(mist.add(shower).mul(stepM))
          start.addAssign(stepM)
          width.mulAssign(float(2.5))
        })
      })
    })
    return vec3(tau, low.x, low.y)
  })

  /**
   * Unified surface aerial perspective, horizon scatter, dusk bounding, valley mist, and snow scud.
   * Returns vec4(finalRGB, transmittance).
   */
  const integrateSurfaceAir = Fn(([surface, d, limit]: [Vec3Node, Vec3Node, FloatNode]) => {
    const eye = cameraPosition.sub(vec3(drift.x, float(0), drift.y))
    const mu = max(float(0), dot(d, sun))
    // Upgraded dual-lobe Mie forward scatter (tight solar aureole + soft horizon wrap)
    const sunward = pow(mu, float(5))
    const aureole = pow(mu, float(18)).mul(0.35)
    const base = deck.x
    const top = base.add(deck.y)
    const rim = wxRim()
    const hazeCol = air.rgb.mul(vec3(0.75, 0.88, 1.08)).add(vec3(0.16, 0.115, 0.062).mul(sunward.add(aureole))).toVar()
    const aerial = wxAerial(cameraPosition.y, limit, d.y)
    const clearAir = wxClearAir(cameraPosition.y, limit, d.y, airColumn.w)
    // Warm forward scatter towards the low sun. Rays looking down into
    // the shaded forest miss most of the illuminated air along the ridge.
    const horizon = clamp(d.y.mul(3.2).add(1), float(0.16), float(1))
    const forward = mix(mu.mul(mu), sunward, float(0.72)).mul(airColumn.w).mul(horizon)
    const clearTint = airColumn.rgb.add(vec3(0.302, 0.151, 0.058).mul(forward)).toVar()

    // A single long fade to the directional sky. Clamping each channel
    // to the horizon at 2.5-4 km darkened a band across the foothills.
    If(limit.greaterThan(float(4000)), () => {
      const background = skyScatter(d).mul(gain)
      clearTint.assign(mix(clearTint, background, smoothstep(float(4000), float(21000), limit)))
    })

    // Keep these factors independent. TSL evaluates scatter at its use site.
    // Mutating aerial first would replace the horizon tint with flat haze
    // anywhere clearAir reaches zero, including the entire reflected sky.
    const scatter = light.rgb.mul(hazeCol).mul(float(1).sub(aerial)).add(clearTint.mul(float(1).sub(clearAir)).mul(aerial))

    const tauEnd = limit.toVar()
    If(postCloud.greaterThan(float(0.5)).and(deck.z.greaterThan(float(0.001)).or(deck.w.greaterThan(float(0.001)))), () => {
      const pad = deck.w.greaterThan(float(0)).select(rim.mul(1.8), float(0))
      const bound = wxInterval(cameraPosition.y, base.sub(pad), top.add(pad), d.y, float(26000))
      If(min(limit, bound.y).greaterThan(bound.x), () => {
        tauEnd.assign(bound.x)
      })
    })

    const lowInfo = wxLowTau(eye, cameraPosition.y, d, base, rim, tauEnd)
    const tau = lowInfo.x.toVar()
    const lowX = lowInfo.y
    const lowLen = lowInfo.z.sub(lowInfo.y)

    If(snow.greaterThan(float(0)).and(lowLen.greaterThan(float(0))), () => {
      const at = eye.add(d.mul(lowX.add(float(68).mul(float(1).sub(exp(lowLen.negate().div(float(136))))))))
      const flurry = volumeNode.sample(at.mul(vec3(0.0016, 0.0038, 0.0016))).level(float(0.65)).r.sub(float(0.54))
      hazeCol.mulAssign(float(1).add(snow.mul(flurry.mul(0.36).add(d.y.mul(0.075)))))
      tau.mulAssign(float(1).add(snow.mul(0.42).mul(flurry)))
    })

    const lowTrans = exp(tau.negate())
    const trans = aerial.mul(clearAir).mul(lowTrans)
    const rgb = surface.mul(trans).add(mix(light.rgb.mul(hazeCol), scatter, lowTrans))
    return vec4(rgb, trans)
  })

  // For continuous meshes, integrate the column once at each vertex. The
  // scene fog equation is affine in surface radiance. The black-surface
  // result is the light scattered into the view, alpha is transmission.
  // This keeps the terrain and river on the same mist and cloud model as
  // the trees without running a four-step integral at every ground pixel.
  const vertexAir = Fn(([world]: [Vec3Node]) => {
    const ray = world.sub(cameraPosition)
    const dist = length(ray)
    const clear = vec4(0, 0, 0, 1)
    const air = clear.toVar()
    If(dist.greaterThan(float(4)), () => {
      const column = integrateSurfaceAir(vec3(0), ray.div(dist), dist)
      air.assign(mix(clear, column, smoothstep(float(4), float(9), dist)))
    })
    return air
  })

  /**
   * Native Three.js WebGPU `scene.fogNode` applied automatically to every `fog: true`
   * material in the entire scene (opaque world, aircraft exterior, buildings, props,
   * foliage, wildlife, particles) — zero onBeforeCompile string-patching!
   * Stores `fogged` in a single `.toVar()` (and omits the debug branch unless requested)
   * so `integrateSurfaceAir` is never duplicated in generated WGSL.
   */
  const createWorldFogNode = (debug = false) =>
    Fn(() => {
      const ray = positionWorld.sub(cameraPosition)
      const dist = length(ray)
      const outColor = output.rgb.toVar()
      If(dist.greaterThan(float(4)), () => {
        const dir = ray.div(dist)
        const fogged = integrateSurfaceAir(outColor, dir, dist).toVar()
        const blend = smoothstep(float(4), float(9), dist)
        const target = debug ? debugFog.greaterThan(float(0.5)).select(vec3(fogged.a), fogged.rgb) : fogged.rgb
        outColor.assign(mix(outColor, target, blend))
      })
      return vec4(outColor, output.a)
    })()

  function dispose() {
    defaultShadow.dispose()
    defaultSkyCloud.dispose()
    if (!volume) defaultVolume.dispose()
  }

  return {
    // Shared once per view, regardless of the number of terrain tiles.
    undercarriage: {
      right: uniform(new T.Vector3()).setGroup(renderGroup),
      aft: uniform(new T.Vector3()).setGroup(renderGroup),
      leftHub: uniform(new T.Vector4(0, 0, 0, 0)).setGroup(renderGroup),
      rightHub: uniform(new T.Vector4(0, 0, 0, 0)).setGroup(renderGroup),
      tailHub: uniform(new T.Vector4(0, 0, 0, 0)).setGroup(renderGroup),
    },
    uniforms: {
      solar,
      lunar,
      pole,
      disc,
      sidereal,
      starLight,
      aurora,
      seconds,
      gain,
      light,
      sun,
      sunRadiance,
      nearSunRadiance,
      solarScale,
      air,
      airColumn,
      deck,
      haze,
      drift,
      snow,
      fall,
      shadowOrigin,
      jitter,
      postCloud,
      useCloudMap,
      skyProjection,
      invRes,
      aircraftPos,
      debugFog,
    },
    textures: {
      skyView: skyViewNode,
      field: fieldNode,
      volume: volumeNode,
      cloudShadow: cloudShadowNode,
      skyCloud: skyCloudNode,
    },
    setCloudShadowTexture,
    setSkyCloudTexture,
    setVolumeTexture,
    skyScatter,
    highLight,
    wxColumn,
    cloudDirect,
    wxInterval,
    wxRim,
    wxAerialDepth,
    wxAerial,
    wxClearAir,
    wxLowTau,
    integrateSurfaceAir,
    vertexAir,
    createWorldFogNode,
    dispose,
  }
}
