// Scripted flights for listening to the sound offline: each one drives `Sound.update` through
// an OfflineAudioContext and returns the rendered buffer. `tests/audio.mjs` renders them all to
// WAV files in a headless browser.
import { Sound, type AudioState, type Pose } from '../audio'

type Scenario = { seconds: number; running?: boolean; headset?: boolean; state: (t: number) => AudioState }

const ramp = (t: number, t0: number, t1: number, a: number, b: number) =>
  a + (b - a) * Math.min(1, Math.max(0, (t - t0) / (t1 - t0)))
const yawed = (angle: number) => ({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) })
// The airplane parked at the origin facing -z; the camera at the seat turning its head.
const parked: Pose = { position: { x: 0, y: 0, z: 0 }, quaternion: yawed(0) }
const head = (look: number): Pose => ({ position: { x: 0, y: 0.795, z: -0.088 }, quaternion: yawed(look) })
const onStrip = { ground: true, surface: 'gravel' as const, aircraft: parked }

export const scenarios: Record<string, Scenario> = {
  // Cold start: starter, catching, a lumpy idle.
  start: { seconds: 14, state: (t) => ({ ...onStrip, power: 0.06, speed: 0, engine: t > 0.6 }) },
  idle: { seconds: 10, running: true, state: () => ({ ...onStrip, power: 0, speed: 0 }) },
  // Run-up on the brakes: 1700 rpm, carb heat on and off, back to idle.
  runup: {
    seconds: 14,
    running: true,
    state: (t) => ({
      ...onStrip,
      power: t < 2 ? 0 : t < 11 ? 0.47 : 0,
      carbHeat: t > 5.5 && t < 8.5,
      speed: 0,
      brake: 1,
    }),
  },
  // Full power on a gravel strip, tail up at 15 kt, lift off at 45 kt.
  takeoff: {
    seconds: 14,
    running: true,
    state: (t) => {
      const speed = t < 1 ? 0 : Math.min(26, 0.17 * (t - 1) ** 1.6 * 4)
      const air = speed > 23
      return {
        ...onStrip,
        power: ramp(t, 0.5, 2.5, 0, 1),
        speed,
        ground: !air,
        pitch: speed < 8 ? 0.13 : speed < 21 ? 0.02 : 0.1,
        vy: air ? 2 : 0,
        heading: Math.sin(t * 0.9) * 0.03 * Math.min(1, speed / 5),
      }
    },
  },
  climb: {
    seconds: 10,
    running: true,
    state: (t) => ({
      power: 1,
      speed: 26,
      ground: false,
      pitch: 0.16,
      vy: 3.6,
      heading: Math.sin(t * 0.7) * 0.08, // a little yaw from the rudder
      aircraft: parked,
    }),
  },
  // Cruise, head turning left and right, then the door opens.
  cruise: {
    seconds: 14,
    running: true,
    state: (t) => ({
      power: 0.75,
      speed: 46,
      ground: false,
      pitch: 0.02,
      heading: 0,
      door: ramp(t, 9, 10, 0, 1),
      aircraft: parked,
      listener: head(Math.sin(t * 0.8) * 1.4 * Math.min(1, t / 2) * (t < 8.5 ? 1 : 0)),
      inside: true,
    }),
  },
  // The same cruise through a passive headset: the roar drops and dulls.
  cruiseHeadset: {
    seconds: 8,
    running: true,
    headset: true,
    state: () => ({ power: 0.75, speed: 46, ground: false, pitch: 0.02, aircraft: parked, inside: true }),
  },
  // Power back to idle for the descent: windmilling rpm, a pop or two, vacuum hiss.
  descent: {
    seconds: 10,
    running: true,
    state: (t) => ({
      power: ramp(t, 0.5, 2, 0.75, 0),
      speed: ramp(t, 0, 4, 46, 31),
      ground: false,
      pitch: -0.05,
      vy: ramp(t, 0, 4, 0, -2.6),
      aircraft: parked,
    }),
  },
  // Slowing toward the stall: the horn chatters, then holds.
  stall: {
    seconds: 10,
    running: true,
    state: (t) => {
      const speed = ramp(t, 0, 8, 28, 18)
      return { power: 0.2, speed, ground: false, pitch: ramp(t, 0, 8, 0.05, 0.3), vy: ramp(t, 6, 9, 0, -2), aircraft: parked }
    },
  },
  // Three-point touchdown on gravel at about 1.6 m/s sink, rollout and brakes to a stop.
  touchdown: {
    seconds: 12,
    running: true,
    state: (t) => {
      const down = t >= 3
      const speed = down ? Math.max(0, 22 - (t - 3) * 2.6) : ramp(t, 0, 3, 25, 22)
      return {
        ...onStrip,
        power: 0,
        speed,
        ground: down,
        touchdown: 1.6,
        vy: down ? 0 : -1.6,
        pitch: 0.13,
        brake: t > 8 ? 1 : 0,
      }
    },
  },
  // Idling on a gravel bar as a squall comes through: rain builds on the fabric overhead, the
  // pilot climbs out into it and walks toward the river.
  rainstorm: {
    seconds: 20,
    running: true,
    state: (t) => {
      const out = t > 11
      const walk = Math.max(0, t - 12) * 1.3
      return {
        ...onStrip,
        power: 0,
        speed: 0,
        rain: ramp(t, 0, 8, 0.05, 1),
        wind: ramp(t, 0, 8, 0.15, 0.55),
        river: 0.35,
        door: ramp(t, 10, 11, 0, 1),
        inside: !out,
        listener: out ? { position: { x: 1.4 + walk, y: 1.65, z: -0.5 - walk * 0.3 }, quaternion: yawed(-Math.PI / 2) } : head(0),
      }
    },
  },
  // Engine off on a braided river's gravel bar: gusts in the spruce, the water, snow beginning.
  wilderness: {
    seconds: 20,
    state: (t) => ({
      ...onStrip,
      power: 0,
      speed: 0,
      engine: false,
      inside: false,
      listener: { position: { x: 6, y: 1.65, z: 2 }, quaternion: yawed(0.4) },
      wind: 0.5,
      river: 0.7,
      snow: ramp(t, 10, 16, 0, 0.8),
    }),
  },
  // Low over the river and climbing away: the water and the trees fade below.
  departure: {
    seconds: 16,
    running: true,
    state: (t) => ({
      power: 1,
      speed: 26,
      ground: false,
      pitch: 0.16,
      vy: 3.6,
      aircraft: parked,
      wind: 0.6,
      river: 1,
      altitudeAgl: 10 + t * 12,
      inside: true,
    }),
  },
  // Cruise as a plug fouls and the engine starts to miss, then coughs on water in the fuel.
  misfire: {
    seconds: 16,
    running: true,
    state: (t) => ({
      power: 0.75,
      speed: 46,
      ground: false,
      pitch: 0.02,
      aircraft: parked,
      inside: true,
      roughness: ramp(t, 2, 8, 0, 0.45) + ramp(t, 11, 13, 0, 0.5),
    }),
  },
  // Mixture to idle cutoff: the prop winds down and stops, the hot engine ticks.
  shutdown: { seconds: 22, running: true, state: (t) => ({ ...onStrip, power: 0, speed: 0, engine: t < 2 }) },
  // On foot, engine idling: walk from the left wing tip round the tail, past the nose, then away.
  walkaround: {
    seconds: 24,
    running: true,
    state: (t) => {
      let x: number, z: number
      if (t < 16) {
        const a = Math.PI * 1.5 + (t / 16) * Math.PI * 2 // start abeam on the left, go aft first
        const r = 7 + 3 * Math.sin((t / 16) * Math.PI)
        x = r * Math.cos(a) * -1
        z = -1 + r * Math.sin(a) * -1
      } else {
        x = -7 - (t - 16) * 6
        z = -1 - (t - 16) * 2
      }
      // Face the airplane while walking around it, then face away while walking off.
      const toPlane = Math.atan2(x, z + 1) // yaw that looks toward the airplane (-z forward)
      const look = t < 16 ? toPlane : toPlane + Math.PI
      return {
        ...onStrip,
        power: 0.08,
        speed: 0,
        inside: false,
        listener: { position: { x, y: 1.65, z }, quaternion: yawed(look) },
      }
    },
  },
}

/** Renders a scenario at 48 kHz stereo, updating the sound every 1/45 s like the game's frame loop. */
export async function render(name: string, rate = 48000) {
  const scenario = scenarios[name]
  const ctx = new OfflineAudioContext(2, Math.ceil(scenario.seconds * rate), rate)
  const sound = new Sound()
  sound.headset = !!scenario.headset
  await sound.attach(ctx)
  if (scenario.running) sound.settle(scenario.state(0))
  const step = (128 * 8) / rate
  const trace: { t: number; rpm: number; phase: string }[] = []
  const tick = (t: number) => {
    sound.update(scenario.state(t))
    const e = sound.engineState
    if (e && trace.length < t * 4) trace.push({ t: +t.toFixed(2), rpm: Math.round(e.rpm), phase: e.phase })
  }
  tick(0)
  let at = step
  const next = (): Promise<void> | undefined => {
    if (at >= scenario.seconds - step) return
    const time = at
    at += step
    return ctx.suspend(time).then(() => {
      tick(time)
      next()
      return ctx.resume()
    })
  }
  next()
  const buffer = await ctx.startRendering()
  return { buffer, trace }
}
