import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  abs,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  cos,
  dFdy,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  If,
  length,
  Loop,
  mat3,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  pow,
  screenCoordinate,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { ign, type WeatherTSL } from './atmosphere'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any

/**
 * Native TSL Sky Dome Material: smooth Rayleigh/Mie scattering LUT, crisp solar disc
 * & corona, lunar disc with maria & earthshine, Polaris-centered starfield, flowing
 * 12-layer Alaskan aurora curtains, and quarter-res volumetric cloud map composite.
 */
export function createSkyDomeMaterial(wx: WeatherTSL) {
  const { solar, lunar, pole, disc, sidereal, starLight, aurora, seconds, gain, useCloudMap } = wx.uniforms
  const fieldTex = wx.textures.field
  const skyCloudTex = wx.textures.skyCloud

  const rayVar = varying(vec3(0), 'vSkyRay')

  // Lambert equal-area star catalog around the celestial pole (singularity below horizon at 62 N).
  const stars = Fn(([d, pixel]: [Vec3Node, FloatNode]) => {
    const out = vec3(0).toVar()
    const c = cos(sidereal)
    const s = sin(sidereal)
    const latitude = dot(pole, d)
    const q = vec2(d.x, d.y.mul(pole.z).sub(d.z.mul(pole.y)))
    const scale = float(82).mul(sqrt(float(2).div(max(float(0.01), float(1).add(latitude)))))
    const p = vec2(c.mul(q.x).sub(s.mul(q.y)), s.mul(q.x).add(c.mul(q.y))).mul(scale)
    const fl = floor(p)
    const r = fract(vec3(fl.x, fl.y, fl.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar()
    r.addAssign(dot(r, vec3(r.y, r.z, r.x).add(33.33)))
    r.assign(fract(vec3(r.x.add(r.x), r.x.add(r.y), r.y.add(r.z)).mul(vec3(r.z, r.y, r.x))))
    // Exact hash match: (r.xxy + r.yzz) * r.zyx
    If(r.z.lessThanEqual(float(0.12)), () => {
      const delta = fract(p).sub(vec2(0.19).add(r.xy.mul(0.62)))
      const radial = dot(delta, p).div(sqrt(max(float(1e-6), dot(p, p))))
      const k = float(0.5).mul(float(1).add(latitude))
      const dist2 = dot(delta, delta).mul(k).add(radial.mul(radial).mul(float(1).div(k).sub(k)))
      const sigma = clamp(pixel.mul(56), float(0.037), float(0.11))
      const flux = min(float(1.8), float(0.0018).mul(pow(max(r.z, float(0.0001)), float(-1.12))))
      const air = exp(float(0.184).sub(float(0.184).div(d.y.add(0.025))))
      const intensity = exp(dist2.negate().div(sigma.mul(sigma))).mul(float(0.0036).div(sigma.mul(sigma))).mul(flux).mul(air)
      const warm = fract(r.x.mul(37).add(r.y.mul(19)))
      const color = mix(vec3(0.71, 0.84, 1.0), vec3(1.0, 0.79, 0.58), warm)
      out.assign(color.mul(mix(vec3(1.0, 0.72, 0.5), vec3(1.0), air)).mul(intensity))
    })
    return out
  })

  // 12-layer east-west auroral curtain at 100 km altitude.
  const curtains = Fn(([d]: [Vec3Node]) => {
    const out = vec3(0).toVar()
    const x = d.x.div(max(float(0.05), d.y))
    const north = d.z.negate().div(max(float(0.05), d.y))
    const t = seconds.mul(0.045)
    const bend = sin(x.mul(2.6).add(t)).mul(0.24).add(sin(x.mul(6.8).sub(t.mul(0.7))).mul(0.13)).add(sin(x.mul(14).add(t)).mul(0.05))
    const fold = fieldTex.sample(vec2(x.mul(0.16).add(t.mul(0.017)), t.mul(0.025))).level(float(1)).b.sub(0.5)
    const arc = float(1.05).add(bend).add(fold.mul(0.65)).add(x.mul(0.11))
    const slice = north.mul(0.085)
    const variance = float(0.0025).add(slice.mul(slice).div(12))
    const sheet = north.mul(0.94).sub(arc)
    const activity = smoothstep(float(-0.21), float(0.09), fold)
      .mul(smoothstep(float(0.16), float(0.44), north))
      .mul(float(1).sub(smoothstep(float(1.42), float(2.1), north)))
      .mul(float(1).sub(smoothstep(float(1.0), float(2.3), abs(x))))

    If(activity.greaterThan(float(0)), () => {
      const light = vec3(0).toVar()
      Loop(12, ({ i }) => {
        const fi = i.toFloat()
        const h = float(0.94).add(fi.mul(0.085))
        const u = x.mul(0.84).mul(float(0.78).add(h.mul(0.22))).sub(t.mul(0.038)).add(fold.mul(0.08))
        const rays = smoothstep(float(0.29), float(0.72), fieldTex.sample(vec2(u, t.mul(0.026))).level(float(0.7)).b)
        const fringe = smoothstep(float(0.91), float(1.04), h.add(rays.mul(0.065)))
        const s = sheet.add(slice.mul(fi))
        const emission = exp(s.mul(s).mul(-0.5).div(variance).sub(max(float(0), h.sub(1)).mul(2.55)))
        const band = mix(vec3(0.045, 0.42, 0.19), vec3(0.26, 0.072, 0.39), smoothstep(float(1.13), float(1.68), h))
        light.addAssign(band.mul(emission).mul(fringe).mul(float(0.08).add(rays.mul(rays).mul(0.92))))
      })
      out.assign(light.mul(activity).mul(sqrt(float(0.0025).div(variance))))
    })
    return out
  })

  const radiance = Fn(([d]: [Vec3Node]) => {
    const sky = wx.skyScatter(d).toVar()
    const pixel = length(dFdy(d))
    const edge = clamp(pixel.mul(0.6), float(0.00004), float(0.002))
    const angle = length(d.sub(solar))
    const sunDisc = float(1).sub(smoothstep(float(0.00465).sub(edge), float(0.00465).add(edge), angle))
    sky.addAssign(disc.mul(sunDisc.mul(45).add(float(0.008).div(float(0.001).add(angle.mul(angle).mul(38))))))
    const clear = smoothstep(float(0), float(0.17), d.y)
    const delta = d.sub(lunar).div(float(0.00452))
    const r2 = dot(delta, delta)
    If(starLight.greaterThan(float(0)).and(d.y.greaterThan(float(0))).and(r2.greaterThan(float(1))), () => {
      sky.addAssign(stars(d, pixel).mul(starLight.mul(0.32)))
      If(aurora.greaterThan(float(0)).and(d.z.lessThan(float(0))).and(d.y.greaterThan(float(0.22))), () => {
        sky.addAssign(curtains(d).mul(aurora.mul(0.16)))
      })
    })
    const phase = float(0.5).sub(dot(lunar, solar).mul(0.5))
    sky.addAssign(vec3(0.004, 0.006, 0.009).mul(phase).mul(clear).div(float(1).add(r2.mul(0.002))))
    If(r2.lessThan(float(2.5)), () => {
      const normal = delta.sub(lunar.mul(sqrt(max(float(0), float(1).sub(r2)))))
      const maria = fieldTex.sample(normal.xy.mul(0.1)).level(float(1)).b
      const lit = max(float(0), dot(normal, solar)).mul(float(0.8).add(maria.mul(0.6)))
      const moonMask = float(1).sub(
        smoothstep(float(0.00452).sub(edge), float(0.00452).add(edge), sqrt(max(float(0), r2)).mul(0.00452)),
      )
      sky.addAssign(vec3(1.0, 0.94, 0.82).mul(lit).mul(moonMask))
    })
    return sky.mul(gain)
  })

  const material = new MeshBasicNodeMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false,
  })
  material.userData.isSkyDome = true

  // Keep z exactly equal to w. A one-millionth inset in clip depth puts
  // the sky at 18 km with the chase camera, in front of distant ridges.
  // The default less-or-equal test accepts the cleared depth of 1.
  material.vertexNode = Fn(() => {
    rayVar.assign(positionLocal)
    const viewDir = mat3(cameraViewMatrix).mul(positionLocal)
    const clip = cameraProjectionMatrix.mul(vec4(viewDir, float(1)))
    return vec4(clip.x, clip.y, clip.w, clip.w)
  })()

  material.colorNode = Fn(() => {
    const d = normalize(rayVar)
    const skyCol = radiance(d)
    const outCol = vec3(0).toVar()
    const { postCloud, skyProjection, deck } = wx.uniforms
    If(postCloud.greaterThan(float(0.5)), () => {
      // Sample pre-integrated quarter-res volumetric cloud map in one hardware bilinear tap.
      const c = skyCloudTex.sample(screenUV).level(float(0))
      outCol.assign(skyCol.mul(c.a).add(c.rgb))
    }).Else(() => {
      const fogged = wx.integrateSurfaceAir(skyCol, d, float(26000))
      outCol.assign(fogged.rgb)
      If(useCloudMap.greaterThan(float(0.5)), () => {
        // Meet the reflected ray at the cloud deck, then look up that
        // point from the real camera (+eye height). A straight UV flip
        // would make clouds slide as the aircraft pitches or banks.
        const height = deck.x.add(deck.y.mul(0.42))
        const slope = d.y.mul(height.add(cameraPosition.y)).div(max(float(1), height.sub(cameraPosition.y)))
        const clip = skyProjection.mul(vec4(d.x, slope, d.z, float(0)))
        const uv = clip.xy.div(max(float(0.001), clip.w)).mul(vec2(0.5, -0.5)).add(0.5)
        const edge = min(uv, vec2(1).sub(uv))
        const fade = smoothstep(float(0), float(0.06), min(edge.x, edge.y))
          .mul(smoothstep(float(0), float(0.08), clip.w))
          .mul(smoothstep(float(0), float(60), height.add(cameraPosition.y)))
        const c = skyCloudTex.sample(clamp(uv, vec2(0), vec2(1))).level(float(0))
        outCol.assign(mix(outCol, skyCol.mul(c.a).add(c.rgb), fade))
      })
    })
    // Subtle blue-noise / IGN dither prevents 8-bit sky banding at twilight.
    const dither = ign(screenCoordinate.yx).sub(0.5).div(255)
    return outCol.add(dither)
  })()

  return material
}
