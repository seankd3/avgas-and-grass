import * as T from 'three'
import { bank } from '../../land'
import { tidalResponse } from '../../wilderness/water'
import { localWind, windSea } from './wind'

// Spawn in world coordinates, independently of streamed tile LOD and
// batching. The same signed bank distance also defines the submerged bed.
export function crestSpray(scene: T.Scene, water: T.ShaderMaterial) {
  const quad = new T.PlaneGeometry(1, 1)
  const geometry = new T.InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.attributes = quad.attributes
  const sources = new T.InstancedBufferAttribute(new Float32Array(20 * 20 * 4 * 3), 3)
  sources.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('source', sources)
  const { field, waves, winds, windDrift, axes, sector, time, direct } = water.uniforms
  const material = new T.ShaderMaterial({
    name: 'Crest spray',
    uniforms: { field, waves, winds, windDrift, axes, sector, time, direct },
    transparent: true, depthWrite: false, fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec3 source;
      uniform sampler2D waves, field;
      uniform float time;
      varying vec2 st, vUv;
      varying float density;
      ${localWind}
      ${windSea}
      void main(){
        vec2 wind = windAt(source.xy);
        float seed = fract(dot(source.xy,vec2(.37217,.18463)));
        float age = fract(time*1.67 + seed);
        // Launch from the crest's position at emission, then travel
        // downwind faster than the wave. Each puff lives 0.6 seconds.
        vec4 crest = breakers(source.xy + wind*age*.144);
        float breaking = smoothstep(.12,.29,crest.b+.34*crest.g);
        float distanceToEye = length(source.xzy-cameraPosition);
        density = breaking * smoothstep(10.,16.,length(wind))
                * (1.-smoothstep(31.,58.,distanceToEye)) * (1.-age) * smoothstep(.0,.12,age);
        vec2 p = source.xy + wind*(age*.26 + uv.y*.052);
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
        gl_FragColor = vec4(vec3(.81,.89,.94)*(.62+.38*direct),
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
  let lastX = Infinity, lastZ = Infinity, lastFreeze = false, lastStage = 0
  function update(eye: T.Vector3, strong: boolean) {
    if (!strong || eye.y > 58) {
      mesh.visible = false
      return
    }
    const cx = Math.round(eye.x / 6), cz = Math.round(eye.z / 6)
    const frozen = water.uniforms.freeze?.value ?? false
    const stage = water.uniforms.stageM?.value ?? 0
    if (cx !== lastX || cz !== lastZ || frozen !== lastFreeze || lastStage !== stage) {
      lastStage = stage
      lastFreeze = frozen
      lastX = cx
      lastZ = cz
      let count = 0
      // Four emitters per six-metre cell. Leave a margin for the wind
      // to blow each plume downwind without spraying dry gravel.
      for (let i = -10; i < 10; i++) {
        for (let j = -10; j < 10; j++) {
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
    }
    mesh.visible = geometry.instanceCount > 0
  }
  return Object.assign(update, {
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      quad.dispose()
      material.dispose()
    },
  })
}
