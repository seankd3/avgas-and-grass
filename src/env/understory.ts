import * as T from 'three'
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  dFdx,
  dFdy,
  distance,
  dot,
  float,
  Fn,
  fract,
  If,
  int,
  length,
  max,
  min,
  mix,
  normalize,
  positionLocal,
  pow,
  sin,
  smoothstep,
  texture,
  textureSize,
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
import type { PbrTerrain } from './pbrTerrain'

// Pure TSL low brush, snag debris, and granite boulders static plot material.
export function understory(branches: T.Texture, shadows: T.Texture, scene?: T.Scene, pbr?: PbrTerrain) {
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
  const rock = pbr ? texture(pbr.normal.value) : undefined
  if (rock && pbr) void pbr.ready.then(ok => { if (ok) rock.value = pbr.normal.value })
  const uWxSun = wx ? wx.uniforms.sun : uniform(sunlight)
  const uWxSolar = wx ? wx.uniforms.solarScale : uniform(1)
  const uWxLight = wx ? wx.uniforms.light : uniform(new T.Color(1, 1, 1))
  const uWxSnow = wx ? wx.uniforms.snow : uniform(0)
  const wetness = wx ? wx.uniforms.haze.z : float(0)

  const vCoverFade = varying(float(1), 'vUndFade')
  const vWPos = varying(vec3(0), 'vUndPos')
  const vCol = varying(vec3(1), 'vUndCol')
  const vLeafGlow = varying(vec3(0), 'vUndGlow')
  const vUv = varying(vec2(0), 'vUndUv')
  const vNormal = varying(vec3(0, 1, 0), 'vUndNormal')

  // Only solid debris occludes direct light. Positive U belongs to
  // transparent willow and grass cards, whose quads would cast rectangles.
  mat.maskShadowNode = uv().x.lessThanEqual(0)
  mat.castShadowPositionNode = positionLocal
  mat.positionNode = Fn(() => {
    const pos = positionLocal
    const d = distance(cameraPosition, pos)
    const fade = float(1).sub(smoothstep(float(185), float(285), d)).toVar()
    const shade = shadeTex.sample(pos.xz.div(float(shadeSpan))).level(float(0)).rg
    const sun = mix(shade.g, shade.r, uWxSolar.mul(0.57))
    const col = vertexColor().rgb.mul(float(0.29).add(sun.mul(0.71))).toVar()

    const normal = attribute('normal', 'vec3')
    const uvIn = uv().toVar()
    const glow = vec3(0).toVar()
    If(uvIn.x.greaterThan(0), () => {
      // The second atlas cell has both grass cards and marked tussocks.
      // Hand them off to individual blades as the camera approaches.
      If(uvIn.x.lessThan(0.5), () => {
        const band = smoothstep(14, 24, d).mul(float(1).sub(smoothstep(75, 120, d)))
        fade.assign(normal.y.lessThan(0.9).select(band, fade.mul(smoothstep(2.4, 7.2, d))))
      })
      const warmth = sin(dot(pos.xz, vec2(1.29, 0.71))).mul(0.5).add(0.5)
      col.mulAssign(mix(vec3(0.72, 0.88, 0.77), vec3(1.06, 0.94, 0.8), warmth))
      If(uvIn.y.greaterThan(0.25), () => {
        uvIn.y.mulAssign(float(1.11).add(sin(dot(pos.xz, vec2(-1.42, 2.18))).mul(0.12)))
        const sunCos = dot(pos.sub(cameraPosition), uWxSun).div(max(float(0.001), d))
        const through = leafTransmissionNode(uWxSun.y, sunCos).mul(smoothstep(float(0), float(0.12), uWxSun.y))
        glow.assign(vec3(0.89, 0.68, 0.31).mul(through).mul(shade.r))
      })
    })

    vCoverFade.assign(fade)
    vNormal.assign(normal)
    vWPos.assign(pos)
    vCol.assign(col)
    vLeafGlow.assign(glow)
    vUv.assign(uvIn)
    return pos
  })()

  const evalUnder = Fn(() => {
    const rgb = vCol.toVar()
    const alpha = float(1).toVar()
    const ray = cameraPosition.sub(vWPos)
    const dist = length(ray)
    const view = ray.div(max(float(0.001), dist))
    // Pin both footprints before the card/solid split and alpha discard.
    // Leaving them as lazy expressions puts derivatives inside those branches.
    const dx = vec3(0).toVar(), dy = vec3(0).toVar(), footprintUV = vec4(0).toVar()
    dx.assign(dFdx(vWPos))
    dy.assign(dFdy(vWPos))
    footprintUV.assign(vec4(dFdx(vUv), dFdy(vUv)))
    const du = footprintUV.xy, dv = footprintUV.zw
    const cloud = wx ? wx.cloudDirect(vWPos) : float(1)
    If(vUv.x.greaterThan(0), () => {
      const spray = branchTex.sample(vec2(vUv.x, min(vUv.y, float(0.49)))).grad(du, dv)
      // Straight alpha leaves lose colour in the mips. Correct that loss
      // only when a pixel covers multiple texels of the atlas.
      const footprint = abs(du).add(abs(dv)).mul(vec2(textureSize(branchTex, int(0)) as unknown as Node<'uvec2'>))
      const filtered = smoothstep(1, 6, max(footprint.x, footprint.y))
      rgb.mulAssign(spray.rgb.div(mix(float(1), max(float(0.38), spray.a), filtered)))
      const edge = abs(fract(vUv.x.mul(4)).sub(0.5))
      const root = smoothstep(0.018, 0.105, vUv.y.add(spray.g.sub(0.1).mul(0.28)))
      alpha.assign(smoothstep(0.06, 0.69, spray.a).mul(mix(float(0.15), float(1), root))
        .mul(float(1).sub(smoothstep(0.446, 0.488, vUv.y)))
        .mul(float(1).sub(smoothstep(0.36, 0.452, edge)))
        .mul(smoothstep(0.48, 1.18, dist)))
    })
    alpha.mulAssign(vCoverFade)
    discardHashedAlpha(alpha, 0.25, 0.65, vCoverFade)

    if (wx) {
      // Negative U identifies solid objects. Zero is a moss mound with
      // baked lighting. Only the stones and wood need the sun applied.
      const field = wx.textures.field
      If(vUv.x.lessThan(-0.5), () => {
        const face = normalize(vNormal).toVar()
        const span = abs(vUv.y)
        const oblique = vec2(-0.7, 0.58)
        const patina = field.sample(vWPos.xz.add(oblique.mul(vWPos.y)).mul(0.18))
          .grad(dx.xz.add(oblique.mul(dx.y)).mul(0.18), dy.xz.add(oblique.mul(dy.y)).mul(0.18)).b
        const film = max(wetness, float(1).sub(smoothstep(0.15, 0.62, vWPos.y.add(patina.sub(0.5).mul(0.14)))))
        const grain = float(0.8).add(patina.mul(0.4)).toVar()
        const gloss = float(24).toVar()
        If(vUv.x.greaterThan(-1.5), () => {
          // Fractured granite from the parent cliff, in metres. Project
          // all three planes so that a vertical face keeps its fissures.
          const round = vUv.y.lessThan(0).select(float(1), float(0))
          const fade = float(1).sub(smoothstep(span.mul(5).add(25), span.mul(18).add(65), dist))
          gloss.assign(mix(float(36), float(72), round))
          if (rock) If(fade.greaterThan(0), () => {
            const s = float(1).div(clamp(span.mul(1.65), float(0.58), float(3.2)))
            const squared = face.mul(face)
            const planes = squared.mul(squared)
            const w = planes.div(dot(planes, vec3(1))).toVar()
            // The two frequencies share projection weights but have different
            // origins, keeping the little chips independent of the slabs.
            function stratum(scale: Node<'float'>, seed: number) {
              const q = vWPos.mul(scale).add(seed), qx = dx.mul(scale), qy = dy.mul(scale)
              const a = rock!.sample(q.zy).depth(float(0)).grad(qx.zy, qy.zy)
              const b = rock!.sample(q.xz).depth(float(0)).grad(qx.xz, qy.xz)
              const c = rock!.sample(q.xy).depth(float(0)).grad(qx.xy, qy.xy)
              const mineral = a.ba.mul(w.x).add(b.ba.mul(w.y)).add(c.ba.mul(w.z))
              const bump = vec3(0, a.g.sub(0.5), a.r.sub(0.5)).mul(w.x)
                .add(vec3(b.r.sub(0.5), 0, b.g.sub(0.5)).mul(w.y))
                .add(vec3(c.r.sub(0.5), c.g.sub(0.5), 0).mul(w.z))
              return { mineral, bump }
            }
            const { mineral, bump } = stratum(s, 0)
            const chips = stratum(float(2.9), 0.412)
            const fleck = chips.mineral
            const relief = bump.add(chips.bump.mul(0.46))
            const tangent = relief.sub(face.mul(dot(face, relief)))
            face.assign(normalize(face.add(tangent.mul(fade).mul(mix(float(1.8), float(0.82), round)))))
            const cracks = clamp(mineral.x.mul(0.64).add(mineral.y.mul(2.3)).add(0.36), float(0.25), float(1.68))
            const grit = clamp(fleck.x.mul(0.46).add(fleck.y.mul(1.48)).add(0.55), float(0.56), float(1.42))
            grain.mulAssign(mix(float(1), cracks.mul(grit), fade))
            const lichen = smoothstep(0.59, 0.79, patina.add(mineral.x.sub(0.5).mul(0.28)).add(fleck.x.sub(0.5).mul(0.37)))
              .mul(fade).mul(max(float(0), face.y)).mul(float(1).sub(round.mul(0.77)))
            rgb.assign(mix(rgb, rgb.mul(vec3(1.04, 1.12, 0.76)).add(vec3(0.012, 0.018, 0.005)), lichen))
          })
        }).ElseIf(dist.lessThan(65), () => {
          const fade = float(1).sub(smoothstep(25, 65, dist))
          // Split ends use their cross-section. The length and arc packed
          // along the trunk keep checks and fibres aligned to the bark.
          If(vUv.x.lessThan(-17), () => {
            const end = vec2(vUv.x.negate().sub(20), vUv.y)
            const pixel = length(abs(du).add(abs(dv)))
            const radius = length(end)
            const rings = sin(radius.mul(420).add(patina.mul(6)))
            const split = abs(dot(end, vec2(0.77, 0.64)).add(patina.sub(0.5).mul(0.016)))
            const crack = smoothstep(0.03, 0.14, radius).mul(float(1).sub(smoothstep(0.002, 0.008, split)))
            const cut = rings.mul(0.24).mul(float(1).sub(smoothstep(0.003, 0.009, pixel))).sub(crack.mul(0.56))
            grain.mulAssign(float(1).add(cut.mul(fade)))
            rgb.mulAssign(vec3(1.6, 1.28, 1.07))
          }).Else(() => {
            const scale = vec2(0.43, 2.2)
            const warp = vec2(0.05, -0.19).mul(patina)
            const fiber = field.sample(vUv.mul(scale).add(warp)).grad(du.mul(scale), dv.mul(scale))
            const fine = scale.mul(vec2(3.6, 4.1))
            const line = field.sample(vUv.mul(fine).add(warp).add(vec2(0.12, -0.06).mul(fiber.b))).grad(du.mul(fine), dv.mul(fine))
            const checks = float(1).sub(smoothstep(0.28, 0.49, line.b))
            const furrow = fiber.b.sub(0.5).mul(1.25).add(line.b.sub(0.5).mul(1.1)).sub(checks.mul(0.30))
            grain.mulAssign(float(1).add(clamp(furrow, float(-0.78), float(0.84)).mul(fade)))
            const exposed = smoothstep(0.43, 0.78, fiber.b.add(face.y.mul(0.11)))
            const wood = mix(vec3(0.68, 0.41, 0.25), vec3(1.56, 1.34, 1.12), exposed)
            rgb.mulAssign(mix(vec3(1), wood, fade))
            If(dist.lessThan(9), () => {
              // U runs along the bole. Recover the tangent at constant U,
              // reversing it on the folded side of the bark and letting
              // relief vanish where the two sides meet at the crown.
              const across = dy.mul(du.x).sub(dx.mul(dv.x))
              const span = max(float(1e-9), length(across))
              const turn = clamp(du.x.mul(dv.y).sub(du.y.mul(dv.x)).div(span), float(-1), float(1))
              const detail = float(1).sub(smoothstep(3, 9, dist))
                .mul(float(1).sub(smoothstep(0.0015, 0.005, max(length(dx), length(dy)))))
              // Surface noise already carries height gradients in RG and
              // fine grain in A. Use both without another texture read.
              const slope = fiber.g.sub(0.5).mul(1.22).add(line.g.sub(0.5).mul(0.65))
              face.assign(normalize(face.sub(across.mul(turn.mul(slope).mul(detail).div(span)))))
              // Light the lip on one side of a check and shade the other.
              // Darkening a whole contour would outline each flake in ink.
              const rind = line.b.sub(0.39).add(fiber.r.sub(0.5).mul(0.07))
              const edge = float(1).sub(smoothstep(0.008, 0.048, abs(rind)))
              const lip = clamp(line.g.sub(0.5).mul(5.8).sub(0.09), float(-0.52), float(0.3))
              const fleck = fiber.a.sub(0.5).mul(0.46).add(line.r.sub(0.5).mul(0.35))
              grain.mulAssign(float(1).add(fleck.add(edge.mul(lip)).mul(detail)))
              const worn = mix(vec3(1.09, 0.95, 0.87), vec3(1.03, 1.03, 1.18), smoothstep(-0.04, 0.07, rind))
              rgb.mulAssign(mix(vec3(1), worn, detail))
            })
          })
        })

        const sky = face.y.mul(0.26).add(0.62)
        const incidence = max(float(0), dot(face, uWxSun))
        const sunlit = face.y.mul(0.24).add(0.48).add(incidence.mul(1.16))
        grain.mulAssign(mix(sky, sunlit, uWxSolar.mul(cloud)).mul(float(1).sub(film.mul(0.24))))
        rgb.mulAssign(mix(float(1), grain, vCoverFade))
        If(film.greaterThan(0.01), () => {
          const edge = float(1).sub(clamp(dot(face, view), float(0), float(1)))
          const fresnel = edge.mul(edge).mul(edge).mul(edge).mul(0.27).add(0.021)
          const colour = mix(vec3(0.17, 0.22, 0.28), vec3(0.52, 0.6, 0.7), face.y.mul(0.5).add(0.5))
          const half = normalize(view.add(uWxSun).add(vec3(0, 0.0001, 0)))
          const shine = pow(max(float(0), dot(face, half)), gloss).mul(incidence).mul(uWxSolar).mul(cloud)
          const glaze = mix(rgb, colour, fresnel).add(vec3(0.74, 0.69, 0.61).mul(shine))
          rgb.assign(mix(rgb, glaze, film.mul(vCoverFade)))
        })
      })
    }

    If(uWxSnow.greaterThan(float(0)), () => {
      rgb.assign(foliageSnowNode(rgb, uWxSnow))
    })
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
