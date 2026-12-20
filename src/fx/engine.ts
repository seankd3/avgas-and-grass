import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  Fn,
  abs,
  atan,
  cos,
  float,
  length,
  max,
  mix,
  pow,
  sin,
  smoothstep,
  texture as tslTexture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl'
import { setSurfaceMaterial } from '../weather/sky'
import { smooth } from '../land'
import { propeller } from '../sim/gear'

// Outlet of the curved pipe in airframe/engine.ts.
export const outlet = new T.Vector3(0.343, -0.56, -1.012)

// Reuse the disc and hub authored by the airframe. Keep the original
// material alive for the pose callback and restore it on a hot swap.
export function rotation(root: T.Group) {
  const disc = root.children.find(
    (o): o is T.Mesh =>
      o instanceof T.Mesh &&
      o.geometry instanceof T.CircleGeometry &&
      o.geometry.parameters.radius === propeller.radius,
  )
  const hub = disc && root.children.find((o) => o instanceof T.Group && o.position.equals(disc.position))
  const blades = hub?.children[0]
  if (!disc || !hub || !blades) return
  const original = disc.material, rest = blades.scale.clone()

  const uCabin = uniform(0)
  const uPhase = uniform(0)
  const uSpeed = uniform(0)
  const uStrength = uniform(0)
  const uGlint = uniform(0)

  const material = new MeshBasicNodeMaterial({
    fog: true,
    side: T.DoubleSide,
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
  })
  disc.userData.precompile = 'both'
  material.userData.uniforms = {
    cabin: uCabin,
    phase: uPhase,
    speed: uSpeed,
    strength: uStrength,
    glint: uGlint,
  }

  const disk = uv().mul(2).sub(1)
  const r = length(disk)
  const theta = atan(disk.y, disk.x).sub(uPhase).add(r.mul(0.075))
  const passage = pow(abs(sin(theta)), mix(float(8), float(2), uSpeed))
  const chord = smoothstep(0.06, 0.38, r).mul(float(1).sub(smoothstep(0.58, 1.0, r).mul(0.47)))
  // The two projected chords cover ~9% of a turn at half radius and
  // ~3% near the tips. Spread that paint across the disc as speed rises.
  const exposure = mix(float(0.006).add(passage.mul(0.19)), float(0.057).add(passage.mul(0.002)), uSpeed)
  const opacity = exposure.mul(float(0.16).add(chord.mul(0.54))).div(max(0.34, r))
  const tip = smoothstep(0.908, 0.921, r)
  const stripe = float(1).sub(smoothstep(0.003, 0.009, abs(r.sub(0.902))))
  const paintBase = mix(vec3(0.043, 0.047, 0.048), vec3(0.89, 0.51, 0.046), tip)
  const paint = mix(paintBase, vec3(0.76, 0.76, 0.76), stripe)
  const shimmer = uGlint.mul(pow(abs(cos(theta.add(0.34))), 24)).mul(r)
  // From the seat, average the tip and stripe over the exposure so a hard
  // disc silhouette does not read as a halo against bright fog.
  const edge = float(1).sub(smoothstep(mix(float(0.986), float(0.34), uCabin), float(1), r))

  material.colorNode = paint.add(shimmer)
  material.opacityNode = uStrength.mul(opacity.add(shimmer.mul(0.06))).mul(edge)

  setSurfaceMaterial(disc, material)
  let phase = hub.rotation.z
  function update(dt: number, rpm: number, seated: boolean, walking: boolean, starting: number) {
    if (walking) hub!.rotation.z -= (dt * rpm * Math.PI) / 30
    // Keep the full alloy blades at starter speed (~240 rpm). Trade
    // their projected width and shadow for a sweep of the same span.
    const speed = smooth(255, 455, rpm)
    blades!.visible = speed < 1
    disc!.visible = speed > 0
    if (blades!.visible) {
      blades!.scale.set(rest.x * (1 - speed), rest.y, rest.z * (1 - speed))
      // A second, slipping phase here would briefly draw four blades.
      phase = hub!.rotation.z
    } else {
      // Only a trace of motion remains. Limit apparent travel to avoid
      // reversing at exact 30 and 60 fps aliases.
      phase -= Math.min(1.04, dt * (12 + rpm * 0.009))
    }
    uSpeed.value = speed
    uPhase.value = phase
    uCabin.value = seated ? speed : 0
    uStrength.value = (seated ? 0.44 : 1) * speed
    uGlint.value = Math.max(starting, 0.5) * (1 - speed)
    // Only the opaque blades cast a shadow. A parked airframe can
    // change its silhouette during start or shutdown without moving.
    root.userData.bladeShadowAngle = blades!.visible ? hub!.rotation.z : undefined
  }
  function dispose() {
    blades!.scale.copy(rest)
    delete root.userData.bladeShadowAngle
    delete disc!.userData.precompile
    setSurfaceMaterial(disc!, original)
    material.dispose()
  }
  return { update, dispose }
}

// Exhaust heat plume in pure TSL without splitting the main render pass
// for a framebuffer readback. Animated warm turbulence reads cleanly against
// the cowling and snow without MSAA resolve overhead.
export function heat(root: T.Group, field: T.Texture) {
  const uSeconds = uniform(0)
  const uIntensity = uniform(0)

  const material = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    forceSinglePass: true,
    fog: true,
  })

  const point = uv()
  const plumeMask = float(1)
    .sub(smoothstep(0.05, 0.5, abs(point.y.sub(0.5))))
    .mul(smoothstep(0.0, 0.17, point.x))
    .mul(float(1).sub(smoothstep(0.18, 1.0, point.x)))

  const flow = vec2(point.x.mul(1.45).sub(uSeconds.mul(1.8)), point.y.mul(0.63).add(uSeconds.mul(0.41)))
  const n1 = tslTexture(field, flow).r
  const n2 = tslTexture(field, vec2(flow.y, flow.x).add(0.31)).r
  const ripple = abs(n1.sub(n2))

  material.colorNode = mix(vec3(0.56, 0.54, 0.51), vec3(0.84, 0.78, 0.70), smoothstep(0.1, 0.55, ripple))
  material.opacityNode = Fn(() => plumeMask.mul(uIntensity).mul(float(0.06).add(ripple.mul(0.14))))()

  const geometry = new T.PlaneGeometry(1.52, 0.58)
  const mesh = new T.Mesh(geometry, material)
  mesh.position.copy(outlet).add(new T.Vector3(0.13, -0.16, 0.72))
  mesh.rotation.set(0.2, -1.4, 0, 'YXZ')
  mesh.raycast = () => {}
  mesh.userData.precompile = 'exterior'
  mesh.visible = false
  root.add(mesh)

  return {
    update(time: number, rpm: number, seated: boolean) {
      const power = smooth(340, 1800, rpm)
      uSeconds.value = time
      uIntensity.value = power
      mesh.visible = !seated && power > 0.01
    },
    dispose() {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    },
  }
}
