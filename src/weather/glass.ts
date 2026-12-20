import * as T from 'three'
import { NodeMaterial } from 'three/webgpu'
import {
  abs,
  cameraPosition,
  clamp,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  If,
  max,
  min,
  mix,
  normalLocal,
  normalize,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { Atmosphere } from './atmosphere'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any

// Custom alpha blend for weather glass and precipitation overlays.
export const weatherBlend = {
  blending: T.CustomBlending,
  blendSrc: T.SrcAlphaFactor,
  blendDst: T.OneMinusSrcAlphaFactor,
  blendSrcAlpha: T.OneFactor,
  depthWrite: false,
}

// Extract flat window sheets (unit UV quads) from the baked glazing mesh,
// skipping cylindrical fuel sight tubes.
function windows(source: T.BufferGeometry) {
  const uvAttr = source.getAttribute('uv')
  const indices: number[] = []
  for (let k = 0; k < uvAttr.count; k += 3) {
    const u = uvAttr.getX(k)
    const v = uvAttr.getY(k)
    const area =
      (uvAttr.getX(k + 1) - u) * (uvAttr.getY(k + 2) - v) -
      (uvAttr.getX(k + 2) - u) * (uvAttr.getY(k + 1) - v)
    if (Math.abs(area) === 1) indices.push(k, k + 1, k + 2)
  }
  const panes = source.clone()
  panes.setIndex(indices)
  return panes
}

/**
 * Pure TSL Windshield Weather Overlay: animated rain beads with inverted sky glints,
 * wind-driven rivulets, granular rime & feather frost from seals, slush, and condensation.
 */
export function windshield(field: T.Texture, weather: Atmosphere, incident = new T.Color()) {
  const uIncident = uniform(incident)
  const uWet = uniform(new T.Vector4())
  const uFlow = uniform(new T.Vector4())
  const uStreak = uniform(new T.Vector2())
  const grainTex = texture(field)

  const vPane = varying(vec2(0), 'vGlassPane')
  const vLocal = varying(vec3(0), 'vGlassLocal')
  const vFace = varying(vec3(0), 'vGlassFace')
  const vWorld = varying(vec3(0), 'vGlassWorld')

  const hash2 = (id: Vec2Node) => {
    const a = fract(vec3(id.x, id.y, id.x).mul(vec3(0.1031, 0.103, 0.0973))).toVar()
    a.addAssign(dot(a, vec3(a.y, a.z, a.x).add(33.33)))
    return fract(vec3(a.x.add(a.x), a.x.add(a.y), a.y.add(a.z)).mul(vec3(a.z, a.y, a.x)))
  }

  const beads = (st: Vec2Node, run: FloatNode, strength: FloatNode, size: FloatNode) => {
    const out = vec3(0).toVar()
    const id = floor(st)
    const seed = hash2(id)
    const mask = smoothstep(seed.x.mul(0.88), seed.x.mul(0.88).add(0.12), strength)
    If(mask.greaterThan(float(0)), () => {
      const phase = fract(uFlow.x.mul(float(0.12).add(seed.y.mul(0.37))).add(seed.z))
      const mass = seed.z.mul(seed.z).mul(smoothstep(float(0), float(0.46), phase))
      const p = fract(vec2(st)).sub(0.5).sub(seed.xy.sub(0.5).mul(0.5)).toVar()
      p.y.subAssign(run.mul(phase.mul(phase).sub(0.25)).mul(float(0.08).add(mass.mul(0.16))))
      p.x.addAssign(sin(p.y.mul(7).add(seed.z.mul(28))).mul(0.035))
      const radius = float(0.028).add(mass.mul(0.147)).mul(size)
      p.y.divAssign(float(1).add(abs(run).mul(mass).mul(0.62)))
      const pr = p.div(radius)
      const d2 = dot(pr, pr)
      const a = d2
        .lessThan(float(1.393))
        .select(
          float(1)
            .sub(smoothstep(float(0.74), float(1.18), sqrt(max(float(0), d2))))
            .mul(smoothstep(float(0), float(0.11), phase))
            .mul(float(1).sub(smoothstep(float(0.74), float(1), phase))),
          float(0),
        )
      const spec = pr.sub(vec2(-0.31, 0.37))
      const glint = float(1).sub(smoothstep(float(0.012), float(0.125), dot(spec, spec)))
      const rim = smoothstep(float(0.38), float(0.92), d2).mul(max(float(0), pr.y.negate()))
      const reflectance = clamp(float(0.32).sub(pr.y.mul(0.48)).add(rim.mul(0.37)).add(glint), float(0), float(1))
      const trail = float(0).toVar()
      const runF = float(run)
      If(abs(p.x).lessThan(float(0.034)).and(abs(p.y).lessThan(float(0.43))).and(p.y.mul(runF).lessThan(float(0))), () => {
        const tail = float(1).sub(smoothstep(float(0.12), float(0.43), abs(p.y)))
        const width = float(0.015).add(mass.mul(0.019)).mul(float(0.35).add(tail.mul(0.65)))
        trail.assign(
          float(1)
            .sub(smoothstep(float(0.002), width, abs(p.x)))
            .mul(smoothstep(float(0), float(0.11), p.y.mul(run).negate()))
            .mul(mass)
            .mul(tail)
            .mul(float(1).sub(smoothstep(float(0.76), float(1), phase))),
        )
      })
      out.assign(vec3(reflectance, a, trail).mul(mask))
    })
    return out
  }

  const material = new NodeMaterial()
  Object.assign(material, weatherBlend)
  material.side = T.DoubleSide
  material.userData.uniforms = {
    incident: uIncident,
    wet: uWet,
    flow: uFlow,
    streak: uStreak,
  }
  material.fog = false
  material.toneMapped = false

  material.positionNode = Fn(() => {
    vPane.assign(uv())
    vLocal.assign(positionLocal)
    vFace.assign(normalLocal)
    vWorld.assign(positionWorld)
    return positionLocal
  })()

  material.fragmentNode = Fn(() => {
    const side = abs(vFace.x).greaterThan(float(0.8))
    const roof = abs(vFace.y).greaterThan(float(0.85))
    const st = roof.select(vLocal.xz, side.select(vec2(vLocal.z, vLocal.y), vLocal.xy)).toVar()
    If(side.and(vLocal.x.lessThan(float(0))), () => {
      st.x.addAssign(2.73)
    })
    const ram = uFlow.z
    const speed = roof.or(side).select(ram, mix(float(-0.48), float(1.15), ram)).mul(float(0.76).add(uStreak.x.mul(0.48)))
    const coarse = grainTex.sample(st.mul(0.87))
    const fine = grainTex.sample(st.mul(4.7))
    const water = uWet.x.add(uWet.y.mul(0.48))

    const border = min(min(vPane.x, float(1).sub(vPane.x)), min(vPane.y, float(1).sub(vPane.y)))
    const edge = border.add(coarse.b.sub(0.5).mul(0.21)).add(fine.b.sub(0.5).mul(0.085))
    const tint = mix(vec3(0.74, 0.85, 0.9), vec3(0.98), fine.a).toVar()
    const crust = float(0).toVar()
    const liquid = float(0).toVar()

    // Granular rime & inward-growing frost feathers
    const sill = vec2(min(vPane.x, float(1).sub(vPane.x)), min(vPane.y, float(1).sub(vPane.y)))
    const warp = coarse.rg.mul(0.09)
    const uvH = vec2(vPane.x.mul(23), sill.y.mul(4.6)).add(warp)
    const uvV = vec2(vPane.y.mul(23), sill.x.mul(4.6)).add(warp)
    const dHx = dFdx(uvH)
    const dHy = dFdy(uvH)
    const dVx = dFdx(uvV)
    const dVy = dFdy(uvV)

    If(uWet.z.greaterThan(float(0.001)), () => {
      const meet = smoothstep(float(-0.11), float(0.11), sill.y.sub(sill.x).add(coarse.b.sub(0.5).mul(0.14)))
      const fH = grainTex.sample(uvH).grad(dHx, dHy).b
      const fV = grainTex.sample(uvV).grad(dVx, dVy).b
      const normW = sqrt(meet.mul(meet).add(float(1).sub(meet).mul(float(1).sub(meet))))
      const feathers = clamp(float(0.5).add(mix(fH, fV, meet).sub(0.5).div(max(float(0.001), normW))), float(0), float(1))
      const reach = float(0.03).add(uWet.z.mul(0.4)).mul(float(0.3).add(smoothstep(float(0.28), float(0.72), coarse.r).mul(1.55)))
      const front = edge.div(max(reach, float(0.001))).add(feathers.sub(0.5).mul(0.9))
      const frost = float(1).sub(smoothstep(float(0.55), float(1.15), front)).mul(float(0.42).add(feathers.mul(0.62)))
      const rime = float(1)
        .sub(smoothstep(float(0.006), float(0.022).add(uWet.z.mul(0.03)), border.add(fine.b.sub(0.5).mul(0.012))))
        .mul(float(0.62).add(smoothstep(float(0.3), float(0.62), fine.a).mul(0.38)))
      crust.assign(sqrt(uWet.z).mul(max(rime, frost)))
      tint.assign(
        mix(vec3(0.77, 0.84, 0.89), vec3(0.97, 0.98, 1.0), clamp(feathers.mul(0.35).add(rime.mul(0.65)).add(fine.a.mul(0.3)), float(0), float(1))),
      )
    })

    const fog = uWet.w
      .greaterThan(float(0.001))
      .select(uWet.w.mul(float(1).sub(smoothstep(float(0.01), float(0.48), edge.add(coarse.b.sub(0.5).mul(0.12))))), float(0))

    // Animated raindrops, wind streamlines, rivulets, and slush
    If(water.greaterThan(float(0.001)), () => {
      const path = st.toVar()
      If(side, () => {
        path.assign(vec2(st.y.add(uFlow.x.mul(0.048)), st.x.sub(uFlow.w)))
      }).Else(() => {
        const height = st.y.sub(roof.select(float(0), float(0.55)))
        path.x.assign(st.x.mul(exp(ram.mul(height).mul(-0.78))).add(uStreak.y))
        path.y.subAssign(roof.select(uFlow.w, uFlow.y))
      })
      path.x.addAssign(coarse.b.sub(0.5).mul(0.013).add(fine.b.sub(0.5).mul(0.003)))
      const exposure = side.select(float(0.48), roof.select(float(0.73), float(1)))
      const damp = smoothstep(float(0.3), float(0.7), coarse.b)
      const strength = min(float(1), water.mul(exposure).mul(float(0.55).add(damp.mul(0.75))).mul(float(0.84).add(uStreak.x.mul(0.32))))
      const size = float(0.72).add(damp.mul(0.5))
      const drops = beads(st.mul(side.select(float(38), float(61))), speed, strength, size)
      const moving = beads(path.mul(vec2(side.select(float(23), float(33)), float(18))), speed, strength, size.mul(1.05)).toVar()
      const rivulet = float(0).toVar()

      const streams = grainTex.sample(path.mul(vec2(3.8, 0.29))).level(float(0)).b
      If(strength.mul(float(0.2).add(ram.mul(0.8))).greaterThan(float(0.001)), () => {
        const gather = coarse.b.mul(0.7).add(coarse.a.mul(0.3))
        const width = float(0.008).add(gather.mul(0.054)).mul(strength)
        const ridge = abs(streams.sub(0.61))
        rivulet.assign(
          float(1)
            .sub(smoothstep(width.mul(0.32), width.add(0.012), ridge))
            .mul(smoothstep(float(0.46), float(0.68), gather))
            .mul(strength)
            .mul(float(0.2).add(ram.mul(0.8))),
        )
        moving.y.assign(clamp(moving.y.add(rivulet.mul(max(moving.z, float(0.22)))), float(0), float(1)))
        moving.x.assign(mix(moving.x, smoothstep(float(-0.85), float(0.65), streams.sub(0.61).div(max(width, float(0.001)))), rivulet))
      })
      If(uWet.y.greaterThan(float(0.001)), () => {
        const low = float(1).sub(smoothstep(float(0.05), float(0.62), vPane.y.add(coarse.b.sub(0.5).mul(0.18))))
        const packed = uWet.y.mul(float(1).sub(smoothstep(float(0.01), float(0.23), edge))).mul(float(1).sub(ram.mul(0.35)))
        const slush = uWet.y.mul(smoothstep(float(0.54), float(0.76), streams.add(fine.b.sub(0.5).mul(0.38)).add(low.mul(0.22))))
        const milk = uWet.y.mul(low).mul(float(0.35).add(fine.a.mul(0.3))).mul(float(1).sub(ram.mul(0.4)))
        crust.addAssign(packed.add(slush).add(milk))
      })

      const bead = max(drops.y, moving.y)
      const lightVal = drops.y.greaterThan(moving.y).select(drops.x, moving.x)
      const skyOpen = smoothstep(float(-0.1), float(0.18), normalize(vWorld.sub(cameraPosition)).y)
      const quiet = mix(float(0.5), float(1), skyOpen)
      tint.assign(mix(tint, mix(vec3(0.055, 0.095, 0.12), vec3(mix(float(0.62), float(1), skyOpen)), lightVal), bead))
      liquid.assign(
        rivulet.mul(0.14).add(drops.z.add(moving.z).mul(0.24)).mul(quiet).add(bead.mul(mix(float(0.42).add(lightVal.mul(0.27)), float(0.69), skyOpen))),
      )
    })

    const opacity = fog.mul(0.29).add(clamp(crust, float(0), float(1)).mul(0.89)).add(liquid)
    tint.mulAssign(sqrt(clamp(uIncident, vec3(0), vec3(1))))
    return vec4(tint, clamp(opacity, float(0), float(0.96)))
  })()

  let aircraft: T.Object3D | undefined
  const panes: T.Mesh[] = []
  const opaque = new Map<T.Mesh, number>()
  let masked = false
  function mask(active: boolean) {
    if (active === masked) return
    for (const [mesh, order] of opaque) mesh.renderOrder = active ? 8 + order : order
    masked = active
  }
  let last = weather.time
  function update(root?: T.Object3D) {
    if (root && aircraft !== root) {
      mask(false)
      opaque.clear()
      aircraft = root
      for (const pane of panes) {
        pane.geometry.dispose()
        pane.removeFromParent()
      }
      panes.length = 0
      const glazing: T.Mesh[] = []
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        const m = o.material
        if (!m.transparent) opaque.set(o, o.renderOrder)
        if ((m instanceof T.MeshStandardMaterial || (m as { isMeshStandardNodeMaterial?: boolean }).isMeshStandardNodeMaterial) && m.transparent && m.envMap && m.map && m.forceSinglePass) {
          glazing.push(o)
        }
      })
      for (const sheet of glazing) {
        const pane = new T.Mesh(windows(sheet.geometry), material)
        panes.push(pane)
        pane.renderOrder = 7
        sheet.add(pane)
      }
    }
    const dt = Math.max(0, weather.time - last)
    last = weather.time
    uWet.value.set(weather.film, weather.slush, weather.icing, weather.condensation)
    const visible = !!root && uWet.value.lengthSq() > 0.00001
    mask(visible || (!!root && weather.conditions.rain + weather.conditions.snow > 0.002))
    if (panes.length && panes[0].visible !== visible) {
      for (const pane of panes) pane.visible = visible
    }
    if (!visible || uWet.value.x + uWet.value.y <= 0.001) return
    const ram = T.MathUtils.clamp(weather.speed / 34, 0, 1)
    const rain = T.MathUtils.clamp(weather.localRain, 0, 1)
    const travel = dt * (0.74 + 0.52 * rain)
    const cross = ram * T.MathUtils.clamp(Math.sin(weather.slip) * 1.6, -0.65, 0.65)
    uFlow.value.set(weather.time, uFlow.value.y + travel * (0.49 * ram - 0.095), ram, uFlow.value.w + travel * ram * 0.58)
    uStreak.value.set(rain, uStreak.value.y + travel * cross * 0.49)
  }
  function dispose() {
    mask(false)
    opaque.clear()
    aircraft = undefined
    for (const pane of panes) {
      pane.geometry.dispose()
      pane.removeFromParent()
    }
    panes.length = 0
    material.dispose()
  }
  return Object.assign(update, { dispose })
}
