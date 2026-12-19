import * as T from 'three'
import { bank } from '../../land'
import { tidalResponse } from '../../wilderness/water'
import type { WaterHandle } from '../river'
import { hydraulics } from './hydraulics'
import { localWind, windSea } from './wind'

// Wind spray uses the signed bank. The nearest hydraulic crests share
// that instance budget and take their elevation from the pooled grid.
export function crestSpray(scene: T.Scene, water: T.ShaderMaterial) {
  const quad = new T.PlaneGeometry(1, 1)
  const geometry = new T.InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.attributes = quad.attributes
  const sources = new T.InstancedBufferAttribute(new Float32Array(20 * 20 * 4 * 3), 3)
  sources.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('source', sources)
  const rapid = new T.InstancedBufferAttribute(new Float32Array(sources.count * 4), 4)
  rapid.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('rapid', rapid)
  const { field, waves, winds, windDrift, axes, sector, time, direct } = water.uniforms
  const material = new T.ShaderMaterial({
    name: 'Crest spray',
    uniforms: { field, waves, winds, windDrift, axes, sector, time, direct },
    transparent: true, depthWrite: false, fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec3 source;
      attribute vec4 rapid;
      uniform sampler2D waves, field;
      uniform float time;
      varying vec2 st, vUv;
      varying float density;
      ${localWind}
      ${windSea}
      ${hydraulics}
      void main(){
        vec2 wind = windAt(source.xy);
        float seed = fract(dot(source.xy,vec2(.37217,.18463)));
        float age = fract(time*1.67 + seed);
        float breaking;
        vec2 p;
        if(rapid.z>0.){
          vec2 axis, diagonal;
          float blend;
          currentAxes(rapid.xy,axis,diagonal,blend);
          float reach = textureLod(field,source.xy/156.,0.).b;
          float crest = standingTrain(source.xy,axis,diagonal,blend,reach,0.).z;
          float energy = rapidEnergy(length(rapid.xy),rapid.z,rapid.w,0.);
          breaking = .47*smoothstep(.28,.85,energy)*smoothstep(.35,.82,crest);
          p = source.xy + (.36*rapid.xy+.065*wind)*age;
        }else{
          // Launch from the wind crest's position at emission.
          vec4 crest = breakers(source.xy + wind*age*.144);
          breaking = smoothstep(.12,.29,crest.b+.34*crest.g)*smoothstep(10.,16.,length(wind));
          p = source.xy + wind*(age*.26 + uv.y*.052);
        }
        float distanceToEye = length(source.xzy-cameraPosition);
        density = breaking*(1.-smoothstep(31.,58.,distanceToEye))*(1.-age)*smoothstep(.0,.12,age);
        float h = source.z+.15+(.32+seed*.31)*age*(2.-age)+uv.y*(.3+age*.52);
        vec4 mvPosition = viewMatrix*vec4(p.x,h,p.y,1.);
        mvPosition.x += position.x*(.88+age*1.5);
        gl_Position = density<.002 ? vec4(2.,2.,2.,1.) : projectionMatrix*mvPosition;
        vUv = uv;
        st = uv + vec2(0.,seed*3.);
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform sampler2D field;
      uniform float time, direct;
      varying vec2 st, vUv;
      varying float density;
      void main(){
        vec4 spray = texture2D(field, st*.72-vec2(.12,.39)*time);
        float rim = length((vUv-.5)*2.);
        float mist = smoothstep(.1,.82,spray.b+.39*spray.a-.54*rim);
        float light = clamp(direct,0.,1.);
        #ifdef WX_CLOUD_LIGHT
          light = .48+.52*light;
        #endif
        gl_FragColor = vec4(vec3(.81,.89,.94)*light,
                            density*mist*(1.-smoothstep(.5,1.,rim)));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })
  Object.assign(material.uniforms, T.UniformsUtils.clone(T.UniformsLib.fog))
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 4
  scene.add(mesh)
  let lastX = Infinity, lastY = Infinity, lastZ = Infinity
  let lastFreeze = false, lastStage = 0, lastFlow = 0, lastWind = false
  const runs = new Set<WaterHandle>()
  const rapidLimit = 96
  const nearest = new Float32Array(rapidLimit)
  const slots = new Uint8Array(rapidLimit)
  function track(handle: WaterHandle, visible: boolean) {
    if (!visible) {
      if (runs.delete(handle)) lastX = Infinity
      return
    }
    // Large streaming tiles cannot be part of the near grid.
    if (handle.sphere.radius > 64) return
    const { lane, flow } = handle.chunk.arrays
    // Only the two-metre grid has positive lane.y. Ignore other tiles
    // and avoid retaining the wind-only lake and ocean patches.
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
    const cx = Math.round(eye.x / 6), cy = Math.round(eye.y / 6), cz = Math.round(eye.z / 6)
    const frozen = water.uniforms.freeze?.value ?? false
    const stage = water.uniforms.stageM?.value ?? 0
    const discharge = water.uniforms.discharge?.value ?? 1
    if (cx !== lastX || cy !== lastY || cz !== lastZ || frozen !== lastFreeze ||
        lastStage !== stage || lastFlow !== discharge || lastWind !== windy) {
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
      // Reserve at most 96 of the original 1600 cards for fast reaches.
      // Never query the bed or resample runoff on the render thread.
      for (const { chunk, sphere } of runs) {
        if (sphere.distanceToPoint(eye) > 64) continue
        const { position, flow, lane, response } = chunk.arrays
        for (let i = 0; i < chunk.vertCount; i++) {
          const fall = lane[2 * i + 1] - 1
          if (fall < 0 || response[i] < 0 || flow[4 * i + 3] <= 0) continue
          const vx = flow[4 * i] * discharge, vz = flow[4 * i + 1] * discharge
          const depth = flow[4 * i + 2] + Math.max(0, response[i]) * stage
          if (depth <= .06) continue
          const speed2 = vx * vx + vz * vz
          if (speed2 < 1.6 || (fall < .04 && speed2 < Math.min(7.8, 2.6 * depth))) continue
          const x = position[3 * i], z = position[3 * i + 2], y = position[3 * i + 1] + Math.max(0, response[i]) * stage
          const d2 = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2
          // Keep the closer emitter on collisions so the first distant
          // tile streamed in cannot consume the whole budget.
          const bucket = i % rapidLimit
          if (d2 > 64 ** 2 || d2 >= nearest[bucket]) continue
          if (nearest[bucket] === Infinity) slots[bucket] = count++
          nearest[bucket] = d2
          const slot = slots[bucket]
          sources.setXYZ(slot, x, z, y)
          rapid.setXYZW(slot, vx, vz, depth, fall)
        }
      }
      // Four emitters per six-metre cell. Leave a margin for the wind
      // to blow each plume downwind without spraying dry gravel.
      if (windy) for (let i = -10; i < 10; i++) {
        for (let j = -10; j < 10 && count + 4 <= sources.count; j++) {
          const x = (i + cx) * 6 + 3, z = (j + cz) * 6 + 3
          if (bank(x, z) > -7) continue
          const response = frozen || stage ? tidalResponse(x, z) : 0
          if (frozen && response < 0) continue
          const height = Math.max(0, response) * stage
          sources.setXYZ(count++, x - 1.5, z - 1.5, height)
          sources.setXYZ(count++, x + 1.5, z - 1.5, height)
          sources.setXYZ(count++, x - 1.5, z + 1.5, height)
          sources.setXYZ(count++, x + 1.5, z + 1.5, height)
        }
      }
      geometry.instanceCount = count
      sources.needsUpdate = true
      rapid.needsUpdate = true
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
