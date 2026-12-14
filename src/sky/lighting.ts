import * as T from 'three'
import { blend, clamp, smooth } from '../land'
import type { SkyClock } from './clock'
import { skyRadiance } from './scattering'
import { environment } from './environment'

export function daylight(scene: T.Scene, clock: SkyClock, sun: T.DirectionalLight, hemi: T.HemisphereLight) {
  const sky = skyRadiance()
  const probe = environment(scene, sky)
  const direction = new T.Vector3(), ground = new T.Color()
  const blue = new T.Color(0.54, 0.72, 1), grey = new T.Color(0.73, 0.79, 0.84)
  const soil = new T.Color(0.51, 0.36, 0.24), wet = new T.Color(0.18, 0.16, 0.13)
  const moonlight = new T.Color(0.53, 0.73, 1)
  const light = new T.Color(), gain = { value: 1 }
  const uniforms = {
    skyView: { value: sky.map },
    solar: { value: new T.Vector3() },
    lunar: { value: clock.moon },
    pole: { value: clock.pole },
    disc: { value: sky.direct },
    sidereal: { value: 0 },
    aurora: { value: 0 },
    seconds: { value: 0 },
    gain,
    wxLight: { value: light },
  }
  let last = NaN, previous = NaN
  function update(camera: T.Camera, seconds: number, shade: number, wetness: number, rain: number, snow: number, visibility: number) {
    const y = clock.sun.y
    sky.update(y)
    const solar = uniforms.solar.value.copy(clock.sun)
    solar.y += 0.009 * smooth(0.12, 0, Math.abs(y))
    solar.normalize()
    uniforms.sidereal.value = clock.sidereal
    uniforms.aurora.value = clock.aurora
    uniforms.seconds.value = seconds

    // Meter the sky dome, directional light and the forward field of view
    // together. Apply gain to radiance before the renderer's tone curve so
    // lamps, GPS and the post-processing exposure retain their own units.
    camera.getWorldDirection(direction)
    const facing = Math.max(0, direction.dot(solar))
    const meter = sky.diffuse.g * (1 + 0.55 * direction.y + 0.55 * facing ** 10) +
      Math.max(0, y) * sky.direct.g * 0.32
    const target = clamp((0.37 / (meter + 0.001)) ** 0.42, 0.83, 6)
    const dt = clamp(seconds - last, 0, 0.2)
    const jump = !Number.isFinite(last) || Math.abs(clock.time - previous) > 0.25
    gain.value = jump ? target : blend(gain.value, target, 1 - Math.exp(-dt * (target < gain.value ? 3.6 : 1.1)))
    last = seconds
    previous = clock.time
    const moon = smooth(0, 0.28, clock.moon.y) * (0.5 - 0.5 * clock.moon.dot(clock.sun)) ** 2
    if (y < -0.015) {
      sun.color.copy(moonlight)
      sun.intensity = 0.029 * moon * smooth(-0.015, -0.15, y)
    } else {
      sun.color.copy(sky.direct).multiplyScalar(1 / Math.max(0.001, sky.direct.r))
      sun.intensity = sky.direct.r * 4.4
    }
    // Below the deck a shorter optical range also removes the solar
    // beam. Above it the local visibility and clear sky recover together.
    const fog = 1 - smooth(140, 1350, visibility)
    const cloud = 1 - (1 - shade) * (1 - fog)
    const transmission = (1 - .48 * shade) * (1 - .39 * fog) * (1 - .24 * rain)
    sun.intensity *= (1 - .985 * cloud) * gain.value

    // The fog/cloud shaders use a daylight palette. Convert that palette
    // to current incident radiance once, for sky, terrain and surfaces.
    const ambient = sky.diffuse
    light.copy(ambient).multiplyScalar(2.6)
    light.r += 0.71 * ambient.g + 0.37 * sky.direct.g
    light.g += 1.02 * ambient.g
    light.b *= 0.85
    light.r += 0.002 * moon
    light.g += 0.003 * moon
    light.b += 0.004 * moon
    light.multiplyScalar(gain.value)
    const warm = smooth(-0.12, 0, y) * smooth(0.34, 0.02, y)
    light.r += 0.32 * warm
    light.b *= 1 - 0.31 * warm
    // Thick decks scatter the incident field towards neutral grey.
    const neutral = 0.28 * light.r + 0.56 * light.g + 0.16 * light.b
    light.r = blend(light.r, neutral, 0.76 * cloud)
    light.b = blend(light.b, neutral, 0.76 * cloud)
    // Use one incident field for shaded geometry, fixed reflection maps,
    // weather and the radiance cube. Preserve the sky probe's clear-air
    // values so exposure and transmission are applied only once.
    light.multiplyScalar(transmission)
    hemi.color.copy(blue).lerp(grey, cloud).multiply(light)
    hemi.groundColor.copy(soil).lerp(wet, wetness).lerp(grey, snow * 0.8).multiply(light)
    hemi.intensity = blend(1.25, 1.18 + 0.32 * snow, cloud)
    ground.copy(hemi.groundColor).multiplyScalar(0.44 / (gain.value * transmission))
    probe.update(clock.time, clock.sun, cloud, ground, gain.value * transmission)
  }
  function dispose() {
    probe.dispose()
    sky.map.dispose()
  }
  return { uniforms, update, dispose }
}
