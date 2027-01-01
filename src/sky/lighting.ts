import * as T from 'three'
import { blend, clamp, smooth } from '../land'
import type { SkyClock } from './clock'
import { skyRadiance, sunlight } from './scattering'
import { environment } from './environment'
import { Below } from './below'

// Display key relative to the original meter (a sunlit 18% card reads about
// 130 in 8-bit sRGB at clear 14:00 when the key is 0.86), and the share of a deck's or fog's loss
// that exposure wins back, in log terms.
const key = 1.18, recovery = 0.84
// The clear beam against the sky it leaves behind, and a high full moon as dark-adapted eyes take it.
const sunBeam = 5.8, moonBeam = 0.62

export function daylight(scene: T.Scene, clock: SkyClock, sun: T.DirectionalLight, hemi: T.HemisphereLight) {
  const sky = skyRadiance()
  const probe = environment(scene, sky)
  const direction = new T.Vector3(), ground = new T.Color()
  // The sky's light is blue already. Bend it only a little further, or woods in shade turn navy.
  const blue = new T.Color(0.67, 0.75, 0.86), grey = new T.Color(0.73, 0.79, 0.84)
  const moonlight = new T.Color(0.47, 0.68, 1)
  // What lights the air and what lights the things standing in it.
  const light = new T.Color(), fill = new T.Color(), gain = { value: 1 }
  const below = new Below(), incident = new T.Color()
  const uniforms = {
    skyView: { value: sky.map },
    solar: { value: new T.Vector3() },
    lunar: { value: clock.moon },
    pole: { value: clock.pole },
    disc: { value: sky.direct },
    aloft: { value: new T.Color() },
    sidereal: { value: 0 },
    starLight: { value: 0 },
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
    // High ice cloud stands 8 km up and sees the sun a while longer.
    sunlight(8, y, uniforms.aloft.value)
    uniforms.sidereal.value = clock.sidereal
    uniforms.seconds.value = seconds

    // Below the deck a shorter optical range also removes the solar
    // beam. Above it the local visibility and clear sky recover together.
    const fog = 1 - smooth(140, 1350, visibility)
    const cloud = 1 - (1 - shade) * (1 - fog)
    // Only the dome resolves point sources. Keep them out of the diffuse
    // table and fog, and let local cloud transmittance cut individual holes.
    const dark = smooth(-0.24, -0.32, y)
    // The brightest stars are out long before the last of the twilight.
    uniforms.starLight.value = smooth(-0.16, -0.30, y) * smooth(0.90, 0.32, cloud)
    uniforms.aurora.value = clock.aurora * dark * smooth(0.56, 0.08, cloud)
    const transmission = (1 - .42 * shade) * (1 - .34 * fog) * (1 - .17 * rain)

    // Meter one sky, as a light meter held level reads the dome and the sun.
    // The eye recovers part of what a deck or fog takes away, and stops down
    // when the view crosses the sun. Nothing else follows the gaze, so a
    // glance at the footwell or panel never pumps the world outside. Gain
    // scales radiance before the tone curve, so lamps, GPS and the
    // post-processing exposure keep their own units.
    camera.getWorldDirection(direction)
    const facing = Math.max(0, direction.dot(solar))
    const open = sky.diffuse.g * 0.92 + Math.max(0, y) * sky.direct.g * 0.32
    const reaching = sky.diffuse.g * 0.92 * transmission +
      Math.max(0, y) * sky.direct.g * 0.32 * (1 - .985 * cloud)
    const meter = open * (reaching / (open + 1e-6)) ** recovery + sky.diffuse.g * 0.55 * facing ** 10
    const target = clamp(key * (0.37 / (meter + 0.001)) ** 0.42, 0.7, 6)
    const dt = clamp(seconds - last, 0, 0.2)
    const jump = !Number.isFinite(last) || Math.abs(clock.time - previous) > 0.25
    gain.value = jump ? target : blend(gain.value, target, 1 - Math.exp(-dt * (target < gain.value ? 3.6 : 1.1)))
    last = seconds
    previous = clock.time
    const moon = smooth(0, 0.28, clock.moon.y) * (0.5 - 0.5 * clock.moon.dot(clock.sun)) ** 2
    if (y < -0.015) {
      sun.color.copy(moonlight)
      sun.intensity = moonBeam * moon * smooth(-0.015, -0.15, y)
    } else {
      sun.color.copy(sky.direct).multiplyScalar(1 / Math.max(0.001, sky.direct.r))
      sun.intensity = sky.direct.r * sunBeam * gain.value
    }
    sun.intensity *= 1 - .985 * cloud

    // The fog/cloud shaders use a daylight palette. Convert that palette
    // to current incident radiance once, for sky, haze and cloud. Low sun
    // warms the air it shines through.
    const ambient = sky.diffuse
    light.copy(ambient).multiplyScalar(2.6)
    light.r += 0.71 * ambient.g + 0.37 * sky.direct.g
    light.g += 1.02 * ambient.g
    light.b *= 0.85
    light.multiplyScalar(gain.value)
    const warm = smooth(-0.12, 0, y) * smooth(0.34, 0.02, y)
    light.r += 0.32 * warm
    light.b *= 1 - 0.31 * warm
    // Shade sees only the blue sky, and turns bluer as the beam reddens.
    fill.copy(ambient).multiplyScalar(2.6)
    fill.r += 1.4 * ambient.g
    fill.g += 1.02 * ambient.g
    fill.b *= 0.85
    fill.multiplyScalar(gain.value)
    fill.r *= 1 - 0.05 * warm
    fill.b *= 1 + 0.10 * warm
    // Eyes go on opening through the dusk until only starlight, airglow and
    // the aurora are left. The land keeps enough to tell gravel from trees and
    // snow from both. Cloud and haze keep less, so the sky stays night.
    const night = smooth(0.10, -0.02, y), stars = 1 + 0.6 * clock.aurora * night
    const dusk = smooth(-0.15, -0.04, y) * smooth(0.10, 0, y)
    fill.r += (0.078 * stars + 0.032 * moon) * night + 0.125 * dusk
    fill.g += (0.115 * stars + 0.048 * moon) * night + 0.15 * dusk
    fill.b += (0.145 * stars + 0.062 * moon) * night + 0.185 * dusk
    light.r += (0.018 * stars + 0.022 * moon) * night
    light.g += (0.030 * stars + 0.036 * moon) * night
    light.b += (0.048 * stars + 0.054 * moon) * night
    // Thick decks scatter the incident field towards neutral grey. Keep
    // the sky probe's clear-air values, so that their loss of light is applied once.
    for (const c of [light, fill]) {
      const neutral = 0.28 * c.r + 0.56 * c.g + 0.16 * c.b
      c.r = blend(c.r, neutral, 0.76 * cloud)
      c.b = blend(c.b, neutral, 0.76 * cloud)
      c.multiplyScalar(transmission)
    }
    hemi.color.copy(blue).lerp(grey, cloud).multiply(fill)
    // A deck lights from the whole dome, so the sill and footwell keep a
    // readable fill once the sun is gone.
    hemi.intensity = blend(1.25, 1.36 + 0.32 * snow, cloud)
    // The ground returns the sun and sky that reach it, in its own colour. Bright sun on gravel
    // or snow lifts the yellow underside; dark water, or a low, clouded or set sun, leaves it and
    // the wing shadow cool. Down-facing surfaces receive the hemisphere's ground
    // term plus the probe's lower half, which is this same colour at 0.44.
    const exposure = gain.value * transmission
    const beam = sun.intensity * Math.max(0, solar.y), zenith = Math.PI * 0.36 * exposure
    incident.setRGB(
      beam * sun.color.r + hemi.intensity * hemi.color.r + zenith * sky.diffuse.r,
      beam * sun.color.g + hemi.intensity * hemi.color.g + zenith * sky.diffuse.g,
      beam * sun.color.b + hemi.intensity * hemi.color.b + zenith * sky.diffuse.b,
    )
    hemi.groundColor.copy(incident).multiply(below.update(camera.position, wetness, snow, dt))
      .multiplyScalar(1 / (hemi.intensity + Math.PI * 0.36 * 0.44))
    ground.copy(hemi.groundColor).multiplyScalar(0.44 / exposure)
    probe.update(clock.time, clock.sun, cloud, ground, exposure)
  }
  function dispose() {
    probe.dispose()
    sky.map.dispose()
  }
  return { uniforms, update, dispose }
}
