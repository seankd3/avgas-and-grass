import * as T from 'three'
import { NodeMaterial } from 'three/webgpu'
import {
  acesFilmicToneMapping,
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  Discard,
  dot,
  float,
  Fn,
  fract,
  If,
  length,
  mat3,
  max,
  min,
  mix,
  mod,
  normalize,
  positionLocal,
  screenUV,
  sin,
  smoothstep,
  sRGBTransferOETF,
  sqrt,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { random } from '../land'
import { worldDepthMax } from '../render/depth'
import type { Atmosphere } from './atmosphere'
import { weatherBlend } from './glass'

// Wrap a world-locked volume around the observer in a single instanced TSL draw.
export function precipitation(scene: T.Scene, weather: Atmosphere) {
  const count = 28000
  const size = 37
  const rng = random(481)
  const geometry = new T.InstancedBufferGeometry()
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const seeds = Float32Array.from({ length: count * 4 }, rng)
  geometry.setAttribute('seed', new T.InstancedBufferAttribute(seeds, 4))

  const center = new T.Vector3()
  const travel = new T.Vector3()
  const velocity = new T.Vector3()
  const incident = (weather as Atmosphere & { incident?: T.Color }).incident ?? new T.Color(1, 1, 1)

  const uOffset = uniform(new T.Vector3())
  const uRelative = uniform(new T.Vector3())
  const uFallen = uniform(new T.Vector2())
  const uSeconds = uniform(0)
  const uFrozen = uniform(0)
  const uDensity = uniform(0)
  const uLight = uniform(incident)
  const vXY = varying(vec2(0), 'vPrecipXY')
  const vOpacity = varying(float(0), 'vPrecipOp')
  const vShade = varying(vec3(1), 'vPrecipShade')

  // The finishing quad uses its own orthographic camera. Keep the real lens
  // and rotation for the same world-locked particles in either draw target.
  const uView = uniform(new T.Matrix4())
  const uProjection = uniform(new T.Matrix4())
  const uExposure = uniform(1)
  const vDepth = varying(float(0), 'vPrecipDepth')

  const vertex = (overlay: boolean) => Fn((builder) => {
    const seed = attribute('seed', 'vec4')
    const span = float(size)
    const own = fract(vec3(seed.y, seed.z, seed.x).mul(vec3(7.31, 5.17, 3.93)))
    const rain = vec3(own.x.sub(0.5).mul(0.9), float(0.5).sub(seed.w).mul(3.4), own.z.sub(0.5).mul(0.9))
    const snow = vec3(own.x.sub(0.5).mul(1.5), float(0.5).sub(seed.w).mul(0.7), own.z.sub(0.5).mul(1.5))
    const drift = mix(rain, snow, uFrozen)
    const rawP = seed.xyz.mul(span).add(uOffset).add(rain.mul(uFallen.x)).add(snow.mul(uFallen.y))
    const p = mod(rawP, span).sub(span.mul(0.5)).toVar()
    p.xz.addAssign(uFrozen.mul(0.32).mul(sin(vec2(2.1, 1.6).mul(uSeconds).add(seed.xz.mul(423)))))

    const r = length(p)
    const scale = float(0.48).add(seed.w.mul(0.85))
    const viewRot = mat3(overlay ? uView : cameraViewMatrix)
    const eye = viewRot.mul(p).toVar()
    const motion = viewRot.mul(uRelative.add(drift))
    const trail = motion.xy
      .sub(eye.xy.mul(motion.z).div(min(float(-0.1), eye.z)))
      .mul(mix(float(0.011), float(0.005), uFrozen))
      .mul(float(0.75).add(own.y.mul(0.5)))
    const width = scale.mul(mix(float(0.004), float(0.018), uFrozen))
    const reach = length(trail).mul(0.5)
    const smear = min(float(1), sqrt(width.add(0.05).div(width.add(reach))))
    const open = smoothstep(float(-0.12), float(0.2), p.y.div(max(r, float(0.001))))
    const opacity = uDensity
      .mul(smoothstep(float(1.15), float(2), r))
      .mul(float(1).sub(smoothstep(float(11), float(18), r)))
      .mul(smear)
      .mul(mix(mix(float(0.72), float(1), open), float(1), uFrozen))

    const shade = sqrt(clamp(uLight, vec3(0), vec3(1))).mul(vec3(0.88, 0.94, 1.0))
    const along = normalize(trail.add(vec2(0.00001, 0)))
    eye.xy.addAssign(
      along.mul(positionLocal.y).mul(reach.add(width)).add(vec2(along.y.negate(), along.x).mul(positionLocal.x).mul(width)),
    )

    vXY.assign(positionLocal.xy)
    vOpacity.assign(opacity)
    vShade.assign(shade)

    const culled = eye.z.greaterThan(float(-0.25)).or(opacity.lessThanEqual(float(0.001)))
    const clip = (overlay ? uProjection : cameraProjectionMatrix).mul(vec4(eye, float(1)))
    const projected = culled.select(vec4(2, 2, 2, 1), clip)
    if (overlay) {
      // Only the post target partitions world and cockpit depth. Preserve
      // the actual clip position for the full-screen overlay's rasterizer.
      const ndc = projected.z.div(projected.w)
      vDepth.assign(builder.renderer.reversedDepthBuffer ? ndc.mul(worldDepthMax) : ndc)
    }
    return projected
  })()

  function makeParticles(depth?: T.DepthTexture) {
    const material = new NodeMaterial()
    Object.assign(material, weatherBlend)
    material.side = T.DoubleSide
    material.userData.uniforms = {
      light: uLight,
      fallen: uFallen,
      offset: uOffset,
      relative: uRelative,
      seconds: uSeconds,
      frozen: uFrozen,
      density: uDensity,
    }
    material.fog = false
    material.toneMapped = false
    material.depthTest = !depth
    material.vertexNode = vertex(!!depth)
    material.fragmentNode = Fn((builder) => {
      const a = float(1).sub(smoothstep(float(0.04), float(1), dot(vXY, vXY)))
      const opacity = a.mul(vOpacity).mul(mix(float(0.47), float(0.96), uFrozen))
      if (!depth) return vec4(vShade, opacity)

      // Match the world depth test, including the compressed cockpit range.
      // Only covered fragments pay for a depth read and display conversion.
      const surface = texture(depth).sample(screenUV).level(float(0)).r
      const hidden = builder.renderer.reversedDepthBuffer ? vDepth.lessThan(surface) : vDepth.greaterThan(surface)
      If(hidden, () => { Discard() })
      const shade = sRGBTransferOETF(acesFilmicToneMapping(vShade, uExposure)) as typeof vShade
      return vec4(shade, opacity)
    })()

    const mesh = new T.Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 6
    return mesh
  }

  const particles = makeParticles()
  scene.add(particles)

  // Clouds and whiteout use the opaque geometry behind each drop. Move
  // this draw after those effects while post is active, retaining one owner.
  let wet = false
  let active: { dispose(): void } | undefined
  function overlay(depth: T.DepthTexture) {
    active?.dispose()
    const mesh = makeParticles(depth)
    particles.visible = false
    const binding = {
      mesh,
      update(camera: T.PerspectiveCamera, exposure: number) {
        mesh.visible = wet && particles.material.visible
        if (!mesh.visible) return
        uView.value.copy(camera.matrixWorldInverse)
        uProjection.value.copy(camera.projectionMatrix)
        uExposure.value = exposure
      },
      dispose() {
        if (active !== binding) return
        active = undefined
        mesh.removeFromParent()
        mesh.material.dispose()
        particles.visible = wet
      },
    }
    active = binding
    return binding
  }

  let last = -1
  const update = (camera: T.Camera) => {
    const { rain, snow } = weather.sample(camera.position)
    const amount = rain + snow
    wet = amount > 0.002
    particles.visible = wet && !active
    const dt = last < 0 ? 0 : weather.time - last
    last = weather.time
    const frozen = snow / Math.max(0.001, amount)
    uFallen.value.x += dt * (1 - frozen)
    uFallen.value.y += dt * frozen
    velocity.copy(weather.wind)
    velocity.y -= 9 - 7.6 * frozen
    travel.addScaledVector(velocity, dt)
    travel.x %= size
    travel.y %= size
    travel.z %= size
    if (dt > 0 && center.distanceTo(camera.position) < dt * 120) {
      velocity.addScaledVector(center.sub(camera.position), 1 / dt)
    }
    center.copy(camera.position)
    uOffset.value.copy(travel).sub(center)
    uRelative.value.copy(velocity)
    uSeconds.value = weather.time
    uFrozen.value = frozen
    uDensity.value = Math.min(1, amount * 4)
    geometry.instanceCount = Math.min(count, Math.ceil(count * amount))
  }

  return Object.assign(update, { overlay })
}
