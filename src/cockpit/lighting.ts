import * as T from 'three'
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu'
import {
  abs,
  cameraViewMatrix,
  clamp,
  dot,
  float,
  Fn,
  length,
  mat3,
  max,
  min,
  mix,
  normalView,
  normalize,
  positionLocal,
  positionView,
  positionViewDirection,
  pow,
  reflect,
  sign,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { clamp as clampNum, smooth } from '../land'
import type { Atmosphere } from '../weather/atmosphere'

// Area-averaged transmission through the side panes, skylight and screen.
export function transmission(w: Pick<Atmosphere, 'icing' | 'slush' | 'film' | 'condensation'>) {
  const frost = Math.sqrt(w.icing) * (0.35 + 0.65 * w.icing)
  const scatter = frost + 0.55 * w.slush + 0.26 * w.condensation + 0.08 * w.film
  return {
    direct: 0.91 * Math.exp(-3.9 * scatter),
    diffuse: Math.exp(-1.22 * scatter),
    cold: clampNum(frost + 0.62 * w.slush + 0.4 * w.condensation),
  }
}

function cabinMaterial(src: T.MeshStandardMaterial): MeshStandardNodeMaterial {
  // The enamel reflects a narrow strip of sky over a much rougher base.
  // Keep that second lobe on painted steel without adding it to the panel.
  const dst = src instanceof T.MeshPhysicalMaterial && src.clearcoat > 0
    ? new MeshPhysicalNodeMaterial({
        clearcoat: src.clearcoat,
        clearcoatRoughness: src.clearcoatRoughness,
      })
    : new MeshStandardNodeMaterial()
  dst.name = src.name
  dst.color.copy(src.color)
  dst.roughness = src.roughness
  dst.metalness = src.metalness
  dst.map = src.map
  dst.normalMap = src.normalMap
  dst.normalScale.copy(src.normalScale)
  dst.roughnessMap = src.roughnessMap
  dst.metalnessMap = src.metalnessMap
  dst.aoMap = src.aoMap
  dst.aoMapIntensity = src.aoMapIntensity
  dst.emissive.copy(src.emissive)
  dst.emissiveIntensity = src.emissiveIntensity
  dst.emissiveMap = src.emissiveMap
  dst.envMap = src.envMap
  dst.envMapIntensity = src.envMapIntensity
  dst.transparent = src.transparent
  dst.opacity = src.opacity
  dst.alphaTest = src.alphaTest
  dst.depthWrite = src.depthWrite
  dst.depthTest = src.depthTest
  dst.side = src.side
  dst.shadowSide = src.shadowSide
  dst.vertexColors = src.vertexColors
  dst.fog = src.fog
  dst.forceSinglePass = src.forceSinglePass
  dst.polygonOffset = src.polygonOffset
  dst.polygonOffsetFactor = src.polygonOffsetFactor
  dst.polygonOffsetUnits = src.polygonOffsetUnits
  dst.userData = { ...src.userData }
  return dst
}

/**
 * Pure TSL Cabin Lighting: upgrades cabin paints, backlit instrument faces, convex
 * anti-reflective instrument covers, and translucent acrylic glazing onto unified
 * WebGPU NodeMaterials with zero onBeforeCompile string-injection.
 */
export function cabinLighting(root: T.Group, glass: T.MeshStandardMaterial) {
  const uToCabin = uniform(new T.Matrix4())
  const uCabinSky = uniform(new T.Vector3(1, 1, 1))
  const uCabinBeam = uniform(new T.Vector4(1, 0, 1, 0))
  const uPanelLamps = uniform(new T.Vector3(0, 0, 0))
  const uSunViewDir = uniform(new T.Vector3(0, 1, 0))
  const uSunGreen = uniform(1)

  const upgraded = new Map<T.MeshStandardMaterial, MeshStandardNodeMaterial>()
  const meshesToSwap: { mesh: T.Mesh; index: number; src: T.MeshStandardMaterial }[] = []

  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    mats.forEach((m, idx) => {
      if (m instanceof T.MeshStandardMaterial && (m.envMap === glass.envMap || m.emissive.getHex())) {
        meshesToSwap.push({ mesh: o, index: idx, src: m })
      }
    })
  })

  for (const { mesh, index, src } of meshesToSwap) {
    let dst = upgraded.get(src)
    if (!dst) {
      dst = cabinMaterial(src)
      const isPane = src === glass
      const isLens = src.name === 'Instrument cover'
      if (isPane || isLens || src.emissive.getHex() !== 0) {
        dst.fog = false
      }

      const vFill = varying(vec3(1), 'vCabFill')
      const vDirect = varying(float(1), 'vCabDir')
      const vLamp = varying(float(0), 'vCabLamp')

      // Compute cabin-space fill, direct transmission, and instrument-panel spill
      dst.positionNode = Fn(() => {
        const at = uToCabin.mul(vec4(positionView, float(1))).xyz
        const edge = abs(at.sub(vec3(0, 0.33, 0.04))).sub(vec3(0.41, 0.71, 0.96))
        const inside = uCabinBeam.w.mul(float(1).sub(smoothstep(float(0), float(0.065), max(edge.x, max(edge.y, edge.z)))))
        const windowLight = smoothstep(float(-0.28), float(0.76), at.y)
        const panel = float(1).sub(smoothstep(float(0), float(0.85), abs(at.z.add(0.55))))
        const bounce = vec3(0.26, 0.14, 0.036).mul(float(0.36).add(abs(at.x).mul(1.28))).add(vec3(0.055, 0.044, 0.034).mul(panel))
        vFill.assign(mix(vec3(1), uCabinSky.mul(float(0.29).add(windowLight.mul(0.51))).add(bounce.mul(uCabinBeam.y)), inside))
        vDirect.assign(mix(float(1), uCabinBeam.x, inside))
        vLamp.assign(panel.mul(inside))
        return positionLocal
      })()

      if (isPane) {
        // Translucent acrylic glazing with smooth sunlit cabin haze scattering
        const baseMap = src.map ? texture(src.map) : null
        dst.fragmentNode = Fn(() => {
          const texCol = baseMap ? baseMap.sample(uv()) : vec4(1, 1, 1, 1)
          const baseRgb = texCol.rgb.mul(vec3(src.color.r, src.color.g, src.color.b))
          const baseAlpha = texCol.a.mul(src.opacity)
          const baseOut = baseRgb.mul(uCabinSky).mul(uCabinBeam.z)
          const viewDir = normalize(positionViewDirection)
          const forward = max(float(0), dot(viewDir.negate(), uSunViewDir))
          const rayLen = min(float(0.95), length(positionView))
          const haze = uCabinBeam.w
            .mul(rayLen)
            .mul(float(0.008).add(pow(forward, float(8)).mul(0.038)))
            .mul(uCabinBeam.x)
            .mul(uSunGreen)
          const alpha = min(float(1), baseAlpha.add(haze))
          const col = baseOut.mul(baseAlpha).add(vec3(1, 0.91, 0.74).mul(haze)).div(max(float(0.001), alpha))
          return vec4(col, alpha)
        })()
      } else if (isLens) {
        // Convex anti-reflective instrument dial cover reflecting side windows & roof rail
        dst.fragmentNode = Fn(() => {
          const cabRot = mat3(uToCabin)
          const eye = normalize(cabRot.mul(positionViewDirection)).toVar()
          // These covers all tilt about the aircraft's lateral axis.
          // Curve them in the panel frame so turning the pilot's head
          // cannot rotate a highlight around a stationary instrument.
          const uvC = uv().sub(0.5)
          const n = cabRot.mul(normalView).toVar()
          const tangent = vec3(uvC.x, uvC.y.mul(n.z), uvC.y.mul(n.y).negate())
          const curved = normalize(n.add(tangent.mul(0.32))).toVar()
          const ray = reflect(eye.negate(), curved).toVar()
          const at = uToCabin.mul(vec4(positionView, float(1))).xyz
          const pane = at.add(ray.mul(float(0.397).sub(sign(ray.x).mul(at.x)).div(max(float(0.001), abs(ray.x)))))
          const side = smoothstep(float(0.3), float(0.35), pane.y)
            .mul(float(1).sub(smoothstep(float(0.97), float(1.03), pane.y)))
            .mul(float(1).sub(smoothstep(float(0.79), float(0.86), pane.z)))
            .mul(smoothstep(float(0.012), float(0.037), abs(pane.z.sub(0.36))))
          const roof = at.add(ray.mul(float(1.036).sub(at.y).div(max(float(0.001), ray.y))))
          const top = float(1).sub(smoothstep(float(0.28), float(0.32), abs(roof.x))).mul(float(1).sub(smoothstep(float(0.62), float(0.68), roof.z)))
          const f = float(0.04).add(pow(float(1).sub(clamp(dot(eye, curved), float(0), float(1))), float(5)).mul(0.96))
          const rim = smoothstep(float(0.27), float(0.5), length(uvC))
          const alpha = min(float(0.16), f.mul(float(0.045).add(max(top, side).mul(float(0.42).add(rim.mul(1.16))))))
          const sunHalf = normalize(eye.add(cabRot.mul(uSunViewDir)))
          const specGlint = pow(max(float(0), dot(curved, sunHalf)), float(96)).mul(uSunGreen).mul(0.55)
          const outRgb = uCabinSky.mul(uCabinBeam.z).mul(vec3(0.58, 0.76, 1.0)).add(min(vec3(0.85), vec3(specGlint)).mul(vDirect))
          return vec4(outRgb, alpha)
        })()
      } else {
        // Cabin structure, yellow fabric, instrument panel, and backlit printed gauges
        const baseMap = src.map ? texture(src.map) : null
        const emMap = src.emissiveMap ? texture(src.emissiveMap) : null
        const baseCol = vec3(src.color.r, src.color.g, src.color.b)
        const emCol = vec3(src.emissive.r, src.emissive.g, src.emissive.b).mul(src.emissiveIntensity)

        dst.colorNode = Fn(() => {
          const c = baseMap ? baseMap.sample(uv()).rgb.mul(baseCol) : baseCol
          return c.mul(mix(vec3(1), vFill, float(0.55)))
        })()

        dst.emissiveNode = Fn(() => {
          const c = baseMap ? baseMap.sample(uv()).rgb.mul(baseCol) : baseCol
          const emBase = emMap ? emMap.sample(uv()).rgb.mul(emCol) : emCol
          const gaugeGlow = emBase.mul(vFill.mul(min(float(1), uCabinBeam.z)).add(uPanelLamps))
          const lampBounce = uPanelLamps.mul(c).mul(vLamp).mul(0.045)
          return gaugeGlow.add(lampBounce)
        })()
      }

      dst.userData.uniforms = {
        cabinSky: uCabinSky,
        cabinBeam: uCabinBeam,
        panelLamps: uPanelLamps,
      }
      upgraded.set(src, dst)
    }

    if (Array.isArray(mesh.material)) mesh.material[index] = dst
    else mesh.material = dst
  }

  let gain = 1
  let last = 0
  const direction = new T.Vector3()
  const sunDirW = new T.Vector3()

  return (
    camera: T.Camera,
    weather: Atmosphere & { sun: T.DirectionalLight; incident: T.Color },
    seated: boolean,
    powered: boolean,
  ) => {
    uCabinBeam.value.w = seated ? 1 : 0
    const dt = clampNum(weather.time - last, 0, 0.2)
    last = weather.time
    const ambient = weather.incident.g
    uPanelLamps.value.set(0.31, 0.19, 0.09).multiplyScalar(powered ? 1 - 0.76 * smooth(0.05, 0.85, ambient) : 0)
    root.updateMatrix()
    camera.updateMatrix()
    uToCabin.value.copy(root.matrix).invert().multiply(camera.matrix)

    sunDirW.subVectors(weather.sun.position, weather.sun.target.position).normalize()
    uSunViewDir.value.copy(sunDirW).transformDirection(camera.matrixWorldInverse)
    uSunGreen.value = weather.sun.color.g * weather.sun.intensity

    if (!seated) {
      uCabinSky.value.setScalar(1)
      uCabinBeam.value.z = ambient
      gain = 1
      return
    }
    const { direct, diffuse, cold } = transmission(weather)
    direction.set(0, 0, -1).transformDirection(uToCabin.value)
    const panel = smooth(0.12, 0.76, -direction.y)
    const target = 1 + panel * (0.53 + 0.3 * cold)
    gain += (target - gain) * (1 - Math.exp(-dt * (target < gain ? 4 : 1.35)))
    const sunInt = weather.sun.intensity
    const grey = 1 - smooth(0.08, 1.8, sunInt)
    uCabinSky.value
      .set(1 - 0.32 * cold - 0.13 * grey, 1 - 0.12 * cold, 1 + 0.35 * cold + 0.06 * grey)
      .multiplyScalar(diffuse * gain)
    uCabinBeam.value.set(direct * gain, direct * gain * Math.min(1, sunInt / 3), ambient, 1)
  }
}
