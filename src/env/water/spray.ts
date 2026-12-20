import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  dot,
  float,
  Fn,
  fract,
  length,
  max,
  positionLocal,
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
import { bank } from '../../land'
import { tidalResponse } from '../../wilderness/water'
import type { WaterHandle } from '../river'

export type SprayParams = {
  field: T.Texture
  waves: T.Texture
  windDrift: T.Vector2
  windMean: T.Vector2
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  time: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  direct: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  stageM: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  discharge: any
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  freeze: any
}

// Pure TSL wind-crest and rapid hydraulic spray cards.
export function crestSpray(scene: T.Scene, params: SprayParams) {
  const quad = new T.PlaneGeometry(1, 1)
  const geometry = new T.InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.attributes = quad.attributes
  const sources = new T.InstancedBufferAttribute(new Float32Array(20 * 20 * 4 * 3), 3)
  geometry.setAttribute('source', sources)
  const rapid = new T.InstancedBufferAttribute(new Float32Array(sources.count * 4), 4)
  geometry.setAttribute('rapid', rapid)

  const fieldTex = texture(params.field)
  const wavesTex = texture(params.waves)
  const uWindMean = uniform(params.windMean)
  const uWindDrift = uniform(params.windDrift)

  const vUv = varying(vec2(0), 'vSprayUv')
  const vSt = varying(vec2(0), 'vSpraySt')
  const vDensity = varying(float(0), 'vSprayDens')

  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
  })
  material.name = 'Crest spray (TSL)'

  material.vertexNode = Fn(() => {
    const src = attribute('source', 'vec3')
    const rap = attribute('rapid', 'vec4')
    const seed = fract(dot(src.xy, vec2(0.37217, 0.18463)))
    const age = fract(params.time.mul(1.67).add(seed))

    const isRapid = rap.z.greaterThan(float(0))
    const rapSpeed = length(rap.xy)
    const froude = rapSpeed.div(sqrt(max(float(0.15), rap.z.mul(9.81))))
    const rapEnergy = clamp(smoothstep(float(0.28), float(0.95), froude).mul(0.75).add(smoothstep(float(0.02), float(0.16), rap.w).mul(0.65)), float(0), float(1))
    const rapBreak = rapEnergy.mul(0.42)
    const rapPos = src.xy.add(rap.xy.mul(0.36).add(uWindMean.mul(0.065)).mul(age))

    const crestSample = wavesTex.sample(src.xy.add(uWindMean.mul(age).mul(0.144)).sub(uWindDrift.mul(0.2)).mul(0.08)).level(float(0))
    const windBreak = smoothstep(float(0.35), float(0.72), crestSample.b).mul(smoothstep(float(10), float(16), length(uWindMean)))
    const windPos = src.xy.add(uWindMean.mul(age.mul(0.26).add(uv().y.mul(0.052))))

    const breaking = isRapid.select(rapBreak, windBreak)
    const p = isRapid.select(rapPos, windPos)
    const srcWorld = vec3(src.x, src.z, src.y)
    const dist = length(srcWorld.sub(cameraPosition))
    const density = breaking.mul(float(1).sub(smoothstep(float(31), float(58), dist))).mul(float(1).sub(age)).mul(smoothstep(float(0), float(0.12), age))
    const h = src.z.add(0.15).add(float(0.32).add(seed.mul(0.31)).mul(age).mul(float(2).sub(age))).add(uv().y.mul(float(0.3).add(age.mul(0.52))))

    const mv = cameraViewMatrix.mul(vec4(p.x, h, p.y, float(1))).toVar()
    mv.x.addAssign(positionLocal.x.mul(float(0.88).add(age.mul(1.5))))
    vUv.assign(uv())
    vSt.assign(uv().add(vec2(float(0), seed.mul(3))))
    vDensity.assign(density)

    const clip = cameraProjectionMatrix.mul(mv)
    return density.lessThan(float(0.002)).select(vec4(2, 2, 2, 1), clip)
  })()

  material.colorNode = Fn(() => {
    const light = float(0.48).add(clamp(params.direct, float(0), float(1)).mul(0.52))
    return vec3(0.81, 0.89, 0.94).mul(light)
  })()

  material.opacityNode = Fn(() => {
    const spray = fieldTex.sample(vSt.mul(0.72).sub(vec2(0.12, 0.39).mul(params.time)))
    const rim = length(vUv.sub(0.5).mul(2))
    const mist = smoothstep(float(0.1), float(0.82), spray.b.add(spray.a.mul(0.39)).sub(rim.mul(0.54)))
    return vDensity.mul(mist).mul(float(1).sub(smoothstep(float(0.5), float(1), rim)))
  })()

  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 4
  scene.add(mesh)

  let lastX = Infinity, lastY = Infinity, lastZ = Infinity
  let lastFreeze = 0, lastStage = 0, lastFlow = 0, lastWind = false
  const runs = new Set<WaterHandle>()
  const rapidLimit = 96
  const nearest = new Float32Array(rapidLimit)
  const slots = new Uint8Array(rapidLimit)

  function track(handle: WaterHandle, visible: boolean) {
    if (!visible) {
      if (runs.delete(handle)) lastX = Infinity
      return
    }
    if (handle.sphere.radius > 64) return
    const { lane, flow } = handle.chunk.arrays
    for (let i = 0; i < handle.chunk.vertCount; i++) {
      if (lane[2 * i + 1] <= 0 || flow[4 * i + 3] <= 0) continue
      runs.add(handle)
      lastX = Infinity
      break
    }
  }

  function update(eye: T.Vector3, strong: boolean) {
    const windy = strong && eye.y <= 58
    if (!windy && !runs.size) {
      mesh.visible = false
      return
    }
    const cx = Math.round(eye.x / 6)
    const cy = Math.round(eye.y / 6)
    const cz = Math.round(eye.z / 6)
    const frozen = params.freeze.value
    const stage = params.stageM.value
    const discharge = params.discharge.value
    if (
      cx !== lastX ||
      cy !== lastY ||
      cz !== lastZ ||
      frozen !== lastFreeze ||
      lastStage !== stage ||
      lastFlow !== discharge ||
      lastWind !== windy
    ) {
      lastStage = stage
      lastFreeze = frozen
      lastFlow = discharge
      lastWind = windy
      lastX = cx
      lastY = cy
      lastZ = cz
      let count = 0
      rapid.array.fill(0)
      nearest.fill(Infinity)
      for (const { chunk, sphere } of runs) {
        if (sphere.distanceToPoint(eye) > 64) continue
        const { position, flow, lane, response } = chunk.arrays
        for (let i = 0; i < chunk.vertCount; i++) {
          const fall = lane[2 * i + 1] - 1
          if (fall < 0 || response[i] < 0 || flow[4 * i + 3] <= 0) continue
          const vx = flow[4 * i] * discharge
          const vz = flow[4 * i + 1] * discharge
          const depth = flow[4 * i + 2] + Math.max(0, response[i]) * stage
          if (depth <= 0.06) continue
          const speed2 = vx * vx + vz * vz
          if (speed2 < 1.6 || (fall < 0.04 && speed2 < Math.min(7.8, 2.6 * depth))) continue
          const x = position[3 * i]
          const z = position[3 * i + 2]
          const y = position[3 * i + 1] + Math.max(0, response[i]) * stage
          const d2 = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2
          const bucket = i % rapidLimit
          if (d2 > 64 ** 2 || d2 >= nearest[bucket]) continue
          if (nearest[bucket] === Infinity) slots[bucket] = count++
          nearest[bucket] = d2
          const slot = slots[bucket]
          sources.setXYZ(slot, x, z, y)
          rapid.setXYZW(slot, vx, vz, depth, fall)
        }
      }
      if (windy) {
        for (let i = -10; i < 10; i++) {
          for (let j = -10; j < 10 && count + 4 <= sources.count; j++) {
            const x = (i + cx) * 6 + 3
            const z = (j + cz) * 6 + 3
            if (bank(x, z) > -7) continue
            const resp = frozen || stage ? tidalResponse(x, z) : 0
            if (frozen > 0.5 && resp < 0) continue
            const height = Math.max(0, resp) * stage
            sources.setXYZ(count++, x - 1.5, z - 1.5, height)
            sources.setXYZ(count++, x + 1.5, z - 1.5, height)
            sources.setXYZ(count++, x - 1.5, z + 1.5, height)
            sources.setXYZ(count++, x + 1.5, z + 1.5, height)
          }
        }
      }
      geometry.instanceCount = count
      // Motion is in the shader. Only a new source list needs an upload,
      // and in calm air the river uses at most 96 of the 1600 slots.
      if (count) for (const attr of [sources, rapid]) {
        attr.clearUpdateRanges()
        attr.addUpdateRange(0, count * attr.itemSize)
        attr.needsUpdate = true
      }
    }
    mesh.visible = geometry.instanceCount > 0
  }

  return Object.assign(update, {
    track,
    clear() {
      runs.clear()
      lastX = Infinity
    },
    dispose() {
      runs.clear()
      mesh.removeFromParent()
      geometry.dispose()
      quad.dispose()
      material.dispose()
    },
  })
}
