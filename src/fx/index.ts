import * as T from 'three'
import { anchors } from '../airframe/lights'
import type { Plane } from '../flight'
import { altitude, clamp, random, runway, smooth, stripDistance, strips } from '../land'
import { sampleSurface } from '../surface'
import { contact as waterContact } from '../wilderness/water'
import type { Atmosphere } from '../weather/atmosphere'
import { flush, grass } from './brush'
import { heat, outlet, rotation } from './engine'
import { chip, drop, exhaust, particles, sprayMist, turbulence, vapor, washDust } from './particles'
import { puddles, trails } from './trails'

const gravel = new T.Color(0xb9a48a),
  sand = new T.Color(0xd3b589)
const stone = new T.Color(0x625646),
  frost = new T.Color(0xe1ebef)
const smoke = new T.Color(0x969ba5),
  water = new T.Color(0xd3edf5)
const tips = [anchors.navLeft, anchors.navRight]

export function createEffects(scene: T.Scene, root: T.Group, weather: Atmosphere) {
  const axles = ['Left axle', 'Right axle'].map((name) => root.getObjectByName(name))
  const field = turbulence(),
    spray = particles(scene, 1024, field),
    breath = particles(root, 32, field)
  const lines = trails(scene, field),
    rain = puddles(scene, field)
  const prop = rotation(root),
    jet = heat(root, field),
    blades = grass(scene),
    flock = flush(scene)
  const point = new T.Vector3(),
    origin = new T.Vector3(),
    velocity = new T.Vector3()
  const aft = new T.Vector3(),
    right = new T.Vector3(),
    last = new T.Vector3()
  const air = weather.sample(root.position)
  const frameTravel = new T.Vector3()
  const rng = random(813),
    spread = () => rng() * 2 - 1
  let time = 0,
    frameDt = 0,
    pulse = 0,
    running = false,
    started = 0,
    previous = 0
  const fractions = new Float64Array(8)
  function reset() {
    time = pulse = started = previous = 0
    running = false
    fractions.fill(0)
    spray.reset()
    breath.reset()
    lines.reset()
    flock.reset()
  }

  function world(local: T.Vector3) {
    return point.copy(local).applyQuaternion(root.quaternion).add(root.position)
  }
  function count(i: number, rate: number) {
    fractions[i] += frameDt * rate
    const n = Math.floor(fractions[i])
    fractions[i] -= n
    return n
  }
  // Interpolate births through the frame so the plume stays continuous
  // through irregular physics steps. Inherit wind at the emission point.
  function emit(
    kind: number,
    shade: T.Color,
    alpha: number,
    radius: number,
    growth: number,
    life: number,
    side: number,
    up: number,
    back: number,
    floor: number,
  ) {
    const sub = rng()
    origin.copy(point).addScaledVector(frameTravel, -sub)
    velocity.copy(right).multiplyScalar(side).addScaledVector(aft, back)
    velocity.y = up
    if (kind <= vapor) velocity.addScaledVector(weather.wind, 0.66)
    spray.add(
      origin,
      time - sub * frameDt,
      velocity.x,
      velocity.y,
      velocity.z,
      life,
      shade,
      alpha,
      radius,
      growth,
      kind,
      floor,
    )
  }

  function update(
    dt: number,
    p: Plane,
    engine: { rpm: number; running: boolean },
    seated: boolean,
    walking: boolean,
  ) {
    if (p.time < previous || last.distanceToSquared(root.position) > 24 ** 2) reset()
    frameDt = dt
    frameTravel.set(p.vx, p.vy, p.vz).multiplyScalar(dt)
    previous = p.time
    last.copy(root.position)
    const rpm = engine.rpm
    if (engine.running && !running && time > 0) started = 0.85
    running = engine.running
    time += dt
    started = Math.max(0, started - dt)
    prop?.update(dt, rpm, seated, walking, started)
    jet.update(time, running ? rpm : 0, seated)
    const power = smooth(420, 2450, rpm) * (0.36 + 0.64 * p.throttle)
    weather.sample(root.position, air)
    const cold = smooth(5, -8, air.temp)
    const ground = p.ground || root.position.y < 2.2
    const strip = ground ? runway(root.position.x, root.position.z) : undefined
    const wet = Math.max(weather.wetness, air.rain)
    // Keep standing water in view through short final and liftoff.
    let nearby = strip
    if (wet <= 0.18 || air.temp <= 0) nearby = undefined
    else if (!nearby) {
      for (const s of strips) {
        if (stripDistance(s, root.position.x, root.position.z) < 320) {
          nearby = s
          break
        }
      }
    }
    rain.update(nearby, nearby ? wet : 0)
    aft.set(0, 0, 1).applyQuaternion(root.quaternion)
    right.set(1, 0, 0).applyQuaternion(root.quaternion)
    blades?.update(root.position, aft, p.ground ? power : 0, time)
    flock.update(dt, strip, root, p.speed, power)

    if (running) {
      world(outlet)
      const at = root.position.y - (p.ground ? p.clearance : 50)
      // Resolve groups of exhaust strokes as puffs, independent of frame rate.
      pulse = (pulse + dt * (2.4 + 3.8 * power)) % 1
      const puff = 0.5 + 0.5 * Math.cos(2 * Math.PI * pulse)
      for (let j = count(0, started * 62 + cold * (10 + 19 * power)); j > 0; j--)
        emit(
          exhaust,
          started > 0.25 ? smoke : frost,
          cold * (0.1 + 0.21 * puff) + started * 0.33,
          0.048 + 0.038 * puff,
          0.24 + rng() * 0.25 + 0.15 * puff,
          0.59 + rng() * 0.42 + 0.38 * cold,
          0.46 + spread() * 0.49,
          -0.33 + rng() * 0.84,
          2 + power * 6 + spread(),
          at,
        )
    }
    if (seated && cold && time % 3.65 < 1.24) {
      for (let j = count(1, 16 * cold); j > 0; j--) {
        point.set(0.022 * spread(), 0.707, -0.18)
        breath.add(
          point,
          time,
          spread() * 0.12,
          0.066 + rng() * 0.08,
          -0.32,
          0.87,
          frost,
          0.028 * cold,
          0.025,
          0.138,
          vapor,
          -1,
        )
      }
    }
    breath.update(time)
    breath.mesh.visible &&= seated

    const snow = weather.slush > 0.21 || air.snow > 0.18
    for (let i = 0; i < 2; i++) {
      const sign = i ? 1 : -1
      const axle = axles[i]
      const wheel = p.wheelContacts[i]
      if ((!ground && !wheel.water) || !axle) {
        lines.breakTrail(i)
        continue
      }
      world(axle.position)
      const h = altitude(point.x, point.z)
      // Posed aircraft (before their first physics step) have only the axle transform.
      const patch = wheel.surface ?? sampleSurface(point.x, point.z, wet, h)
      const surface = patch.kind
      const groundY = surface === 'ice' ? waterContact(point.x, point.z, p.season, h).bed : h
      const scatter = 1 - patch.compaction * 0.48
      const waterTop = wheel.water > 0 ? wheel.waterLevel : !wheel.surface && surface !== 'ice' && h <= 0 ? 0 : -Infinity
      const clearance = point.y - p.gear.radius - (waterTop > -Infinity ? waterTop : 0)
      const load = clamp(wheel.surface ? wheel.load / 3200 : p.gearCompression[i] / 0.105)
      const contact = p.ground && load > 0
      const velocity = wheel.surface ? (contact ? wheel.speed : p.groundSpeed) : p.speed
      const speed = clamp(velocity / 24)
      const skim = waterTop > -Infinity && clearance < 0.105 && clearance > -0.85
      const puddle = contact && rain.touches(point)
      // A saturated bar throws a low fan even between standing pools.
      const film = contact && air.temp > 0 && !snow && (surface === 'sand' || surface === 'gravel')
        ? smooth(0.48, 0.94, patch.moisture) * speed * load
        : 0
      const surfaceY = waterTop > -Infinity ? Math.max(groundY, waterTop) : groundY
      point.y = surfaceY + 0.014
      if ((skim || puddle || film > 0) && velocity > 0.45) {
        if (skim) lines.foam(i, point, time, speed)
        else if (puddle) lines.breakTrail(i)
        const force = skim || puddle
          ? (skim ? 1 : 0.62 * scatter) * clamp(0.19 + speed + 0.16 * Math.abs(p.vy))
          : 0.32 * film
        const burst = p.crash && skim ? 32 : 0
        for (let j = count(2 + i, force * 221) + burst; j > 0; j--) {
          const v = rng() * force
          emit(
            drop,
            water,
            0.78,
            0.006 + rng() * 0.015,
            0,
            0.43 + v * 0.58,
            sign * (0.58 + v * 5.6),
            1 + v * 5.3,
            1 + spread() * 2 - velocity * 0.29,
            surfaceY,
          )
        }
        for (let j = count(4 + i, force * 88) + burst / 4; j > 0; j--)
          emit(
            sprayMist,
            water,
            0.22 + 0.21 * force,
            0.055 + 0.12 * rng(),
            0.27 + force * (0.22 + rng() * 0.46),
            0.53 + rng() * 0.65,
            sign * (1 + rng() * 2.4),
            force * (1.2 + 2.1 * rng()),
            1 + rng() * 2 - velocity * 0.29,
            point.y - 0.02,
          )
        if (skim || puddle) continue
      }
      const powder = snow || surface === 'ice'
      const loose = powder || surface === 'sand' || surface === 'gravel'
      const brake = wheel.brake
      const skid = clamp(brake * speed * 1.5 + wheel.slip * 0.34)
      if (contact && (loose || surface === 'grass' || surface === 'tundra') && velocity > 0.15 && (surface === 'ice' || groundY > 0))
        lines.tire(i, point, time, p.gear.radius * 0.36, skid * scatter, powder)
      else lines.breakTrail(i)
      if (!loose || (surface !== 'ice' && groundY <= 0) || !p.ground) continue
      const dry = powder ? 1 : 1 - smooth(0.02, 0.48, patch.moisture)
      const roll = contact ? speed * (0.5 + load * 0.37 + p.rumble * 0.4 + skid * 0.45) : 0
      const wash = power * (1 - 0.42 * speed)
      const force = dry * scatter * (roll + wash)
      const dust = powder ? frost : surface === 'sand' ? sand : gravel
      for (let j = count(4 + i, force * 59); j > 0; j--) {
        world(axle.position)
        const blown = rng() * Math.max(0.001, roll + wash) < wash
        if (blown) point.addScaledVector(right, -sign * rng() * 0.91).addScaledVector(aft, spread() * 0.75)
        point.y = groundY + 0.072
        emit(
          blown ? washDust : vapor,
          dust,
          0.18 + rng() * 0.18,
          0.18 + rng() * 0.24,
          0.71 + rng() * 1.01,
          1.4 + rng() * 1.95,
          sign * (0.65 + rng() * 2.94),
          0.26 + rng() * (1.35 + p.rumble),
          blown ? 2.5 + power * (6 + rng() * 12) : 2 - velocity * 0.32,
          h,
        )
      }
      if (surface === 'gravel' && !powder) {
        world(axle.position)
        point.y = h + 0.045
        for (let j = count(2 + i, force * 58); j > 0; j--)
          emit(
            chip,
            stone,
            0.95,
            0.009 + rng() * 0.017,
            0,
            0.6,
            spread() * 2.2,
            0.46 + rng() * 2.32,
            1 + rng() * (3 + power * 6),
            h,
          )
      }
    }

    const lift = smooth(12, 27, p.speed) * clamp(0.25 + Math.max(0, p.alpha) * 4 + p.flap * 0.32)
    const humidity = smooth(0.13, 0.72, Math.max(air.liquid, weather.condensation))
    for (let i = 0; i < 2; i++) {
      const strength = humidity * lift
      if (strength < 0.035 || p.ground) {
        lines.breakTrail(i + 2)
        continue
      }
      world(tips[i])
      lines.tip(i, point, time, strength)
      for (let j = count(6 + i, 84 * strength); j > 0; j--) {
        world(tips[i]).addScaledVector(right, (i ? -1 : 1) * (0.38 + rng() * 3.6))
        point.y += 0.12
        emit(
          vapor,
          frost,
          0.145 * strength,
          0.21,
          0.53,
          0.32 + rng() * 0.3,
          spread() * 0.3,
          0.28,
          1,
          point.y - 20,
        )
      }
    }
    lines.update(time)
    spray.update(time)
  }

  function dispose() {
    for (const effect of [prop, jet, blades, flock, spray, breath, rain, lines, field]) effect?.dispose()
  }
  return { update, reset, dispose }
}
