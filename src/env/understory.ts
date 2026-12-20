import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  cameraPosition,
  Discard,
  distance,
  dot,
  float,
  floor,
  Fn,
  fract,
  If,
  max,
  mix,
  positionLocal,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
  vertexColor,
} from 'three/tsl'
import {
  discardHashedAlpha,
  foliageSnowNode,
  getSceneWeather,
  leafTransmissionNode,
  type WeatherTSL,
} from '../tsl/atmosphere'
import { shadeSpan } from './shade'
import { sunlight } from './weather'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any

// Pure TSL low brush, snag debris, and granite boulders static plot material.
export function understory(branches: T.Texture, shadows: T.Texture, scene?: T.Scene) {
  const wx: WeatherTSL | undefined = scene ? getSceneWeather(scene) : undefined
  const mat = new MeshBasicNodeMaterial({
    side: T.DoubleSide,
    alphaToCoverage: true,
    fog: true,
    blending: T.CustomBlending,
    blendSrc: T.OneFactor,
    blendDst: T.ZeroFactor,
    blendSrcAlpha: T.ZeroFactor,
    blendDstAlpha: T.OneFactor,
  })

  const branchTex = texture(branches)
  const shadeTex = texture(shadows)
  const uWxSun = wx ? wx.uniforms.sun : uniform(sunlight)
  const uWxSolar = wx ? wx.uniforms.solarScale : uniform(1)
  const uWxLight = wx ? wx.uniforms.light : uniform(new T.Color(1, 1, 1))
  const uWxSnow = wx ? wx.uniforms.snow : uniform(0)

  const vCoverFade = varying(float(1), 'vUndFade')
  const vWPos = varying(vec3(0), 'vUndPos')
  const vCol = varying(vec3(1), 'vUndCol')
  const vLeafGlow = varying(vec3(0), 'vUndGlow')
  const vUv = varying(vec2(0), 'vUndUv')

  mat.positionNode = Fn(() => {
    const pos = positionLocal
    const d = distance(cameraPosition, pos)
    const fade = float(1).sub(smoothstep(float(185), float(285), d))
    const shade = shadeTex.sample(pos.xz.div(float(shadeSpan))).level(float(0)).rg
    const sun = mix(shade.g, shade.r, uWxSolar.mul(0.57))
    const col = vertexColor().rgb.mul(float(0.29).add(sun.mul(0.71)))

    const uvIn = uv()
    const glow = vec3(0).toVar()
    If(uvIn.y.greaterThan(float(0.25)), () => {
      const sunCos = dot(pos.sub(cameraPosition), uWxSun).div(max(float(0.001), d))
      const through = leafTransmissionNode(uWxSun.y, sunCos).mul(smoothstep(float(0), float(0.12), uWxSun.y))
      glow.assign(vec3(0.89, 0.68, 0.31).mul(through).mul(shade.r))
    })

    vCoverFade.assign(fade)
    vWPos.assign(pos)
    vCol.assign(col)
    vLeafGlow.assign(glow)
    vUv.assign(uvIn)
    return pos
  })()

  const rockGrain = (p: Vec3Node) => {
    const pv = vec3(p)
    const i = floor(pv)
    const f0 = fract(pv)
    const f = f0.mul(f0).mul(vec3(3).sub(f0.mul(2)))
    const n = dot(i, vec3(1, 57, 113))
    const a = fract(sin(vec4(0, 57, 113, 170).add(n)).mul(43758.5453))
    const b = fract(sin(vec4(0, 57, 113, 170).add(n.add(1))).mul(43758.5453))
    const m = mix(a, b, f.x)
    const k = mix(m.xy, m.zw, f.y)
    return mix(k.x, k.y, f.z)
  }

  const evalUnder = Fn(() => {
    const spray = branchTex.sample(vUv)
    const rgb = vCol.toVar()
    const alpha = float(1).toVar()
    If(vUv.x.greaterThan(float(0)), () => {
      rgb.mulAssign(spray.rgb.div(max(float(0.38), spray.a)))
      alpha.mulAssign(smoothstep(float(0.18), float(0.72), spray.a))
    }).Else(() => {
      const fine = rockGrain(vWPos.mul(5.5))
      const coarse = rockGrain(vWPos.mul(1.4).add(vec3(3.1, 1.7, 5.3)))
      const grain = float(0.74).add(coarse.mul(0.32)).add(fine.sub(0.5).mul(0.2))
      rgb.mulAssign(mix(float(1), grain, vCoverFade))
    })
    alpha.mulAssign(vCoverFade)
    discardHashedAlpha(alpha, 0.25, 0.65)

    If(uWxSnow.greaterThan(float(0)), () => {
      rgb.assign(foliageSnowNode(rgb, uWxSnow))
    })
    const cloud = wx ? wx.cloudDirect(vWPos) : float(1)
    rgb.mulAssign(vec3(1).add(vLeafGlow.mul(uWxSolar).mul(cloud)))
    rgb.mulAssign(mix(float(0.45), float(1), cloud))
    rgb.mulAssign(uWxLight.rgb)
    return vec4(rgb, alpha)
  })

  const out = evalUnder().toVar('underOut')
  mat.colorNode = out.rgb
  mat.opacityNode = out.a
  return mat
}
