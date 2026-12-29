import * as T from 'three'
import { blend, clamp, smooth } from '../land'
import type { SkyClock } from './clock'
import { skyRadiance, sunlight } from './scattering'
import { environment } from './environment'

// Display key relative to the original meter (a sunlit 18% card reads about
// 130 in 8-bit sRGB at clear 14:00 when the key is 0.86), and the share of a deck's or fog's loss
// that exposure wins back, in log terms.
const key = 1.18, recovery = 0.84

export function daylight(scene: T.Scene, clock: SkyClock, sun: T.DirectionalLight, hemi: T.HemisphereLight) {
  const sky = skyRadiance()
  const probe = environment(scene, sky)
  const direction = new T.Vector3(), ground = new T.Color()
  // The sky's light is blue already. Bend it only a little further, or woods in shade turn navy.
  const blue = new T.Color(0.65, 0.75, 0.9), grey = new T.Color(0.73, 0.79, 0.84)
  const soil = new T.Color(0.51, 0.36, 0.24), wet = new T.Color(0.18, 0.16, 0.13)
  const moonlight = new T.Color(0.53, 0.73, 1)
  const light = new T.Color(), gain = { value: 1 }
  const albedo = new T.Color(), incident = new T.Color()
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
    uniforms.starLight.value = dark * smooth(0.90, 0.32, cloud)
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
      sun.intensity = 0.029 * moon * smooth(-0.015, -0.15, y)
    } else {
      sun.color.copy(sky.direct).multiplyScalar(1 / Math.max(0.001, sky.direct.r))
      sun.intensity = sky.direct.r * 4.4
    }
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
    // Starlight, airglow and the aurora. Enough for dark-adapted eyes to
    // find the runway edge and the treeline without the landing light.
    const night = smooth(-.1, -.26, y) * (1 + .8 * clock.aurora)
    light.r += 0.0064 * night
    light.g += 0.0101 * night
    light.b += 0.0150 * night
    light.multiplyScalar(gain.value)
    const warm = smooth(-0.12, 0, y) * smooth(0.34, 0.02, y)
    light.r += 0.32 * warm
    light.b *= 1 - 0.31 * warm
    // At civil twilight the blue overhead sky still illuminates upward
    // faces even though direct sunlight has disappeared below the ridge.
    // Keep this diffuse contribution out of the solar beam and moonlight.
    const twilight = smooth(-.135, -.04, y) * (1 - smooth(.005, .11, y))
    light.r += .065 * twilight
    light.g += .13 * twilight
    light.b += .19 * twilight
    // Thick decks scatter the incident field towards neutral grey.
    const neutral = 0.28 * light.r + 0.56 * light.g + 0.16 * light.b
    light.r = blend(light.r, neutral, 0.76 * cloud)
    light.b = blend(light.b, neutral, 0.76 * cloud)
    // Use one incident field for shaded geometry, fixed reflection maps,
    // weather and the radiance cube. Preserve the sky probe's clear-air
    // values so exposure and transmission are applied only once.
    light.multiplyScalar(transmission)
    hemi.color.copy(blue).lerp(grey, cloud).multiply(light)
    // A deck lights from the whole dome, so the sill and footwell keep a
    // readable fill once the sun is gone.
    hemi.intensity = blend(1.25, 1.36 + 0.32 * snow, cloud)
    // The ground returns the sun and sky that reach it. Bright sun on gravel
    // lifts the yellow underside; a low, clouded or set sun leaves it and the
    // wing shadow cool. Down-facing surfaces receive the hemisphere's ground
    // term plus the probe's lower half, which is this same colour at 0.44.
    const exposure = gain.value * transmission
    const beam = sun.intensity * Math.max(0, solar.y), zenith = Math.PI * 0.36 * exposure
    incident.setRGB(
      beam * sun.color.r + hemi.intensity * hemi.color.r + zenith * sky.diffuse.r,
      beam * sun.color.g + hemi.intensity * hemi.color.g + zenith * sky.diffuse.g,
      beam * sun.color.b + hemi.intensity * hemi.color.b + zenith * sky.diffuse.b,
    )
    albedo.copy(soil).lerp(wet, wetness).lerp(grey, snow * 0.8).multiplyScalar(0.52)
    hemi.groundColor.copy(incident).multiply(albedo)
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
