import * as T from 'three'
import { anchors } from '../airframe/lights'
import type { Plane } from '../flight'
import { altitude, clamp, random, runway, smooth, stripDistance, stripsBy } from '../land'
import { sampleSurface } from '../surface'
import { contact as waterContact } from '../wilderness/water'
import { air as light, type Weather } from './air'
import { flush, grass } from './brush'
import { dustDevils } from './dust'
import { heat, outlet, rotation } from './engine'
import { alongside, meet, meeting, spreading } from './hull'
import { bootMud, clods, mire } from './mud'
import { chip, drop, exhaust, particles, rollDust, sprayMist, turbulence, vapor, washDust } from './particles'
import { powder } from './powder'
import { frost, muddy, sand, silt, thrown, water, type Thrown } from './soil'
import { clear, probe, waterProbe } from './stream'
import { puddles, trails } from './trails'
import { wakes } from './wake'
import { strikes } from './wreck'

const smoke = new T.Color(0.42, 0.45, 0.5), steam = new T.Color(0.85, 0.87, 0.9)
const tips = [anchors.navLeft, anchors.navRight]

export function createEffects(scene: T.Scene, root: T.Group, weather: Weather) {
  light.weather = weather
  const axles = ['Left axle', 'Right axle'].map((name) => root.getObjectByName(name))
  const field = turbulence(),
    drift = new T.Vector3(),
    spray = particles(scene, 6144, field, drift),
    breath = particles(root, 32, field)
  const lines = trails(scene, field),
    wake = wakes(scene, field),
    rain = puddles(scene, field)
  const prop = rotation(root),
    jet = heat(scene, field),
    blades = grass(scene),
    devils = dustDevils(scene, field),
    flock = flush(scene),
    cloud = powder(scene, weather, field),
    mud = clods(scene),
    boots = bootMud(root),
    wreck = strikes(spray)
  const point = new T.Vector3(),
    origin = new T.Vector3(),
    velocity = new T.Vector3()
  const aft = new T.Vector3(),
    right = new T.Vector3(),
    last = new T.Vector3()
  const air = weather.sample(root.position)
  const frameTravel = new T.Vector3()
  // Water under the wheels and under the prop blast, and the current that
  // carries whatever is thrown from it.
  const wheelProbes = [waterProbe(), waterProbe()],
    blast = waterProbe()
  const impacts = [-1, -1], struck = [-Infinity, -Infinity]
  const carry = new T.Vector3(),
    flat = new T.Vector3(),
    patch = new T.Vector3()
  const hulls = [meeting(), meeting()],
    bows = [new T.Vector3(), new T.Vector3()] as const
  const flung = {} as Thrown
  const rng = random(813),
    spread = () => rng() * 2 - 1
  let time = 0,
    frameDt = 0,
    pulse = 0,
    running = false,
    started = 0,
    previous = 0
  let slotCount = 0
  const alloc = (n = 1) => {
    const base = slotCount
    slotCount += n
    return base
  }
  const slot = {
    exhaust: alloc(),
    breather: alloc(),
    filmDrop: alloc(2),
    filmMist: alloc(2),
    skimSpray: alloc(2),
    skimMist: alloc(2),
    dust: alloc(2),
    iceSpray: alloc(2),
    mud: alloc(2),
    iceMist: alloc(2),
    gravel: alloc(2),
    ruffle: alloc(),
    washMist: alloc(),
    washDrop: alloc(),
    wingtip: alloc(2),
    sheet: alloc(4),
    sheetMist: alloc(4),
    boil: alloc(2),
  }
  const fractions = new Float64Array(slotCount)
  function reset() {
    time = pulse = started = previous = 0
    running = false
    fractions.fill(0)
    impacts.fill(-1)
    struck.fill(-Infinity)
    clear(wheelProbes[0])
    clear(wheelProbes[1])
    clear(blast)
    carry.set(0, 0, 0)
    spray.reset()
    breath.reset()
    lines.reset()
    wake.reset()
    for (const met of hulls) met.wet = false
    flock.reset()
    cloud.reset()
    mud.reset()
    wreck.reset()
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
  // through irregular physics steps. A wheel or prop wash source stays
  // on the receiver even when the aircraft is descending rapidly.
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
    const airborne = kind === vapor || kind === exhaust
    if (!airborne) origin.y = point.y
    velocity.copy(right).multiplyScalar(side).addScaledVector(aft, back)
    velocity.y = up
    velocity.add(carry)
    if (airborne) velocity.addScaledVector(weather.wind, 0.66)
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

  // A float throws the water aside where its bottom comes down on it, in a sheet off each chine that
  // tears into drops, and leaves a bow wave to each side and a lane of foam behind.
  function float(i: number, sign: number, p: Plane, wheel: Plane['wheelContacts'][number]) {
    const met = hulls[i]
    if (!(wheel.water > 0)) return false
    const level = wheel.waterLevel, speed = p.groundSpeed
    if (!meet(root, point, sign, level, speed, frameDt, met)) return false
    const under = probe(wheelProbes[i], point.x, point.z, p.season)
    if (!(under.depth > 0)) return false
    // The mark lies on still water and takes the waves for itself.
    const still = under.top + 0.01
    for (const k of [0, 1] as const) alongside(root, bows[k], sign, met.bow - 0.25, (k ? 1 : -1) * 0.2).y = still
    alongside(root, patch, sign, met.stern, 0).y = still
    wake.float(i, bows, patch, met.half, time, speed, spreading(speed), under.depth, under.flowX, under.flowZ)
    carry.set(under.flowX, 0, under.flowZ)
    // The most at the hump, when it ploughs with its bow up. On the step only the last metre is wet.
    const ploughing = smooth(2.5, 7, speed), planing = smooth(9, 15, speed)
    const body = ploughing * (1 - 0.35 * planing) * (0.4 + 0.6 * smooth(0.02, 0.2, wheel.water))
    for (const k of [0, 1] as const) {
      const out = k ? 1 : -1, n = 2 * i + k
      const from = () => {
        alongside(root, point, sign, met.bow - rng() * Math.min(1, met.bow - met.stern + 0.2), out * met.half * (0.6 + 0.4 * rng()))
        point.y = level + 0.02
      }
      for (let j = count(slot.sheet + n, body * 1500); j > 0; j--) {
        from()
        const thrown = rng(), fat = rng() ** 4
        emit(
          drop,
          water,
          0.85,
          0.002 + 0.007 * fat,
          0,
          0.35 + 0.06 * speed * thrown,
          out * speed * (0.12 + 0.3 * thrown),
          speed * (0.06 + 0.13 * thrown * (0.5 + rng())) + 0.3,
          -speed * (0.25 + 0.4 * rng()),
          level,
        )
      }
      for (let j = count(slot.sheetMist + n, body * 150); j > 0; j--) {
        from()
        const thrown = rng()
        emit(
          sprayMist,
          water,
          0.22 + 0.26 * body * rng(),
          0.05 + 0.06 * rng(),
          0.13 + 0.3 * thrown,
          0.3 + 0.35 * thrown,
          out * speed * (0.1 + 0.22 * thrown),
          speed * (0.04 + 0.1 * thrown) + 0.2,
          -speed * (0.2 + 0.35 * rng()),
          level,
        )
      }
    }
    // Behind the step the hollow closes and boils over.
    for (let j = count(slot.boil + i, ploughing * 90); j > 0; j--) {
      alongside(root, point, sign, met.stern - 0.2 - rng() * 0.6, spread() * met.half)
      point.y = level
      emit(sprayMist, water, 0.2, 0.05 + 0.07 * rng(), 0.25 + 0.3 * rng(), 0.4 + 0.5 * rng(), spread() * 0.7, 0.3 + (0.6 + 0.04 * speed) * rng(), -speed * 0.35 * rng(), level)
    }
    carry.set(0, 0, 0)
    return true
  }

  function update(
    dt: number,
    p: Plane,
    engine: { rpm: number; running: boolean },
    seated: boolean,
    walking: boolean,
    // Where the player looks from and how high the sun stands, as the sine of its elevation.
    view?: { eye: T.Vector3; sun: number },
  ) {
    if (p.time < previous || last.distanceToSquared(root.position) > 24 ** 2) reset()
    // A stalled or rewound clock emits nothing rather than poisoning the pools.
    frameDt = dt > 0 && dt < Infinity ? dt : 0
    frameTravel.set(p.vx, p.vy, p.vz).multiplyScalar(frameDt)
    if (!Number.isFinite(frameTravel.lengthSq())) frameTravel.set(0, 0, 0)
    previous = p.time
    last.copy(root.position)
    light.update(root, view?.eye)
    if (view) devils.update(frameDt, view.eye, weather, view.sun)
    const rpm = engine.rpm
    if (engine.running && !running && time > 0) started = 0.85
    running = engine.running
    // Filter gusts so already airborne fines turn gradually with the wind.
    if (!time) drift.copy(weather.wind)
    else if (frameDt) drift.lerp(weather.wind, 1 - Math.exp(-frameDt / 0.55))
    time += frameDt
    started = Math.max(0, started - frameDt)
    prop?.update(frameDt, rpm, seated, walking)
    jet.update(root, time, running ? rpm : 0, seated)
    const power = smooth(420, 2450, rpm) * (0.36 + 0.64 * p.throttle)
    weather.sample(root.position, air)
    const cold = smooth(5, -8, air.temp)
    const ground = p.ground || p.agl < 2.2
    const strip = ground ? runway(root.position.x, root.position.z) : undefined
    const wet = Math.max(weather.wetness, air.rain)
    // Keep standing water in view through short final and liftoff.
    let nearby = strip
    if (wet <= 0.18 || air.temp <= 0) nearby = undefined
    else if (!nearby) {
      for (const s of stripsBy(root.position.x, root.position.z)) {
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
    boots.update(weather.mudBoots)
    const thrust = running ? smooth(700, 2300, rpm) * (0.3 + 0.7 * clamp(p.throttle)) : 0
    cloud.update(time, frameDt, p, root, aft, right, thrust)
    if (frameDt === 0) {
      mud.update(time)
      breath.update(time)
      breath.mesh.visible &&= seated
      lines.update(time)
      wake.update(time)
      spray.update(time)
      return
    }
    flock.update(frameDt, strip, root, p.speed, power)

    if (running) {
      world(outlet)
      const at = root.position.y - (p.ground ? p.clearance : 50)
      // Resolve groups of exhaust strokes as puffs, independent of frame rate.
      pulse = (pulse + frameDt * (2.4 + 3.8 * power)) % 1
      const puff = 0.5 + 0.5 * Math.cos(2 * Math.PI * pulse)
      for (let j = count(slot.exhaust, started * 62 + cold * (10 + 19 * power)); j > 0; j--)
        emit(
          exhaust,
          started > 0.25 ? smoke : steam,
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
      for (let j = count(slot.breather, 16 * cold); j > 0; j--) {
        point.set(0.022 * spread(), 0.707, -0.18)
        breath.add(
          point,
          time,
          spread() * 0.12,
          0.066 + rng() * 0.08,
          -0.32,
          0.87,
          steam,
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

    for (let i = 0; i < 2; i++) {
      const sign = i ? 1 : -1
      const axle = axles[i]
      const wheel = p.wheelContacts[i]
      const snow = weather.slush > 0.21 || air.snow > 0.18 || wheel.snow > 0.02
      // Physics can take several steps between draws. Consume each impact
      // once and baseline the counters after repositioning.
      if (wheel.impacts !== impacts[i]) {
        if (impacts[i] >= 0) struck[i] = time
        impacts[i] = wheel.impacts
      }
      if (p.floats || (!ground && !wheel.water) || !axle) {
        lines.breakTrail(i)
        if (!p.floats || !float(i, sign, p, wheel)) {
          hulls[i].wet = false
          wake.leave(i)
        }
        continue
      }
      world(axle.position)
      const h = altitude(point.x, point.z)
      // Posed aircraft (before their first physics step) have only the axle transform.
      const patch = wheel.surface ?? sampleSurface(point.x, point.z, wet, h)
      const surface = patch.kind
      const wheelWater = !wheel.surface || surface === 'ice' ? waterContact(point.x, point.z, p.season, h) : undefined
      const groundY = surface === 'ice' ? wheelWater!.bed : h
      const scatter = 1 - patch.compaction * 0.48
      // Before their first step, posed aircraft read the wheel's own water contact, unless it froze.
      const posedOnWater =
        !wheel.surface && surface !== 'ice' && !wheelWater!.ice && wheelWater!.top - wheelWater!.bed > 0
      const waterTop = wheel.water > 0 ? wheel.waterLevel : posedOnWater ? wheelWater!.top : -Infinity
      const clearance = point.y - p.gear.radius - (waterTop > -Infinity ? waterTop : 0)
      const load = clamp(wheel.surface ? wheel.load / 3200 : p.gearCompression[i] / 0.105)
      const contact = p.ground && load > 0
      const kick = contact ? smooth(0.25, 3, wheel.touchdown) * (1 - smooth(0, 0.24, time - struck[i])) : 0
      const velocity = wheel.surface ? (contact ? wheel.speed : p.groundSpeed) : p.speed
      const speed = clamp(velocity / 24)
      const skim = waterTop > -Infinity && clearance < 0.105 && clearance > -0.85
      const puddle = contact && rain.touches(point)
      // A saturated bar throws a low fan even between standing pools.
      const film = contact && air.temp > 0 && !snow && (surface === 'sand' || surface === 'gravel')
        ? smooth(0.48, 0.94, patch.moisture) * speed * (0.45 + 0.55 * load)
        : 0
      const surfaceY = waterTop > -Infinity ? Math.max(groundY, waterTop) : groundY
      point.y = surfaceY + 0.014
      if ((skim || puddle || film > 0) && velocity > 0.45) {
        // Liquid depth under the tyre. More water to throw up to about
        // a hand's depth; a film over a bar throws a thin, low sheet.
        const depth = skim ? Math.max(0, wheel.water > 0 ? wheel.water : waterTop - groundY) : 0
        const body = skim ? 0.45 + 0.55 * smooth(0.01, 0.3, depth) : 1
        if (skim) {
          const under = probe(wheelProbes[i], point.x, point.z, p.season)
          carry.set(under.flowX, 0, under.flowZ)
          lines.breakTrail(i)
          wake.tyre(i, point, time, velocity, depth, under.flowX, under.flowZ)
        } else if (puddle) {
          lines.breakTrail(i)
          wake.leave(i)
        }
        const force = skim || puddle
          ? (skim ? body : 0.62 * scatter) * clamp(0.19 + speed + 0.16 * Math.abs(p.vy))
          : 0.32 * film
        // Off a clean bottom it is clear water. Off a wet strip it carries the strip's own silt.
        const shade = skim ? water : muddy
        // A puddle on a soaked strip throws no less than the strip does.
        for (let j = count(slot.filmDrop + i, skim || puddle ? Math.max(force * 1500, film * 3600) : film * 3600); j > 0; j--) {
          // Fine drops break away at the crest of the sheet and make up most of it. A few are fat.
          const size = rng() ** 3
          const v = Math.max(skim || puddle ? force : 0, film > 0 ? 0.38 + 0.45 * film : 0) * (0.35 + 0.65 * rng()) * (1 - 0.5 * size)
          emit(
            drop,
            // What the tread flicks up is mostly the clear water on top, and catches the sky.
            rng() < 0.7 ? water : shade,
            0.9,
            0.002 + size * 0.006,
            0,
            0.4 + v * 0.62,
            sign * (0.35 + v * 6 * rng() + 2.4 * kick),
            0.5 + v * 5.6 * rng() + 1.6 * kick,
            1 + spread() * 2 - velocity * (0.1 + 0.55 * rng()),
            surfaceY,
          )
        }
        // It takes speed to beat water to mist.
        const beaten = smooth(2, 9, velocity)
        for (let j = count(slot.filmMist + i, beaten * Math.max(skim || puddle ? force : 0, film * 2.6) * 110); j > 0; j--)
          emit(
            sprayMist,
            shade,
            0.13 + 0.16 * Math.max(skim || puddle ? force : 0, film),
            0.09 + 0.14 * rng(),
            0.5 + (0.4 + force) * rng(),
            0.6 + rng() * 0.8,
            sign * (0.5 + rng() * 2 + 1.6 * kick),
            (0.3 + force) * (0.8 + 2.1 * rng()) + kick,
            1 + rng() * 2 - velocity * (0.15 + 0.25 * rng()),
            point.y - 0.02,
          )
        if (skim) {
          // Rooster tail: water leaves the rising tread behind the contact
          // patch, up and forward over the ground but falling behind the
          // aircraft, with a sunlit mist plume trailing off its crest.
          const tail = smooth(3, 16, velocity) * body
          world(axle.position).addScaledVector(aft, p.gear.radius * 0.8)
          point.y = surfaceY + 0.03
          for (let j = count(slot.skimSpray + i, tail * 1100); j > 0; j--) {
            const leave = 0.26 + 0.6 * rng()
            emit(
              drop,
              water,
              0.8,
              0.001 + 0.006 * rng() ** 3,
              0,
              0.6 + 0.5 * rng(),
              sign * (0.15 + 0.9 * rng()),
              Math.min(7.5, velocity * Math.sin(leave) * 0.55),
              -velocity * (1 - Math.cos(leave)),
              surfaceY,
            )
          }
          for (let j = count(slot.skimMist + i, tail * 60); j > 0; j--)
            emit(
              sprayMist,
              water,
              0.13 + 0.15 * tail,
              0.09 + 0.14 * rng(),
              0.5 + 0.9 * tail * rng(),
              0.9 + 0.9 * rng(),
              sign * (0.3 + 1.1 * rng()),
              0.8 + 2.6 * tail * rng(),
              -velocity * (0.1 + 0.15 * rng()),
              surfaceY,
            )
        }
        carry.set(0, 0, 0)
        if (skim || puddle) continue
      }
      wake.leave(i)
      const powder = snow || surface === 'ice'
      const loose = powder || surface === 'sand' || surface === 'gravel'
      const brake = wheel.brake
      const skid = clamp(brake * speed * 1.5 + wheel.slip * 0.34)
      // Snow lying on a glacier or a lake takes a real rut (./tracks). Bare ice only scratches.
      if (contact && surface === 'ice' && velocity > 0.15 && wheel.snow <= 0.004 && (wheelWater!.ice || !snow))
        lines.tire(i, point, time, p.gear.radius * 0.36, skid * scatter, snow ? 'snow' : 'ice')
      else lines.breakTrail(i)
      // Mud leaves the tread in clods, more of it the deeper the tyre is in.
      const deep = contact && !powder ? mire(p, i) : 0
      if (deep > 0) {
        world(axle.position).addScaledVector(aft, p.gear.radius * 0.7)
        point.y = groundY + 0.05
        for (let j = count(slot.mud + i, deep * (speed + skid * 0.5) * 95); j > 0; j--)
          mud.fling(point, time - rng() * frameDt, aft, right, sign, velocity, groundY)
      }
      if (!loose || (surface !== 'ice' && groundY <= 0) || !p.ground) continue
      const dry = powder ? 1 : 1 - smooth(0.02, 0.48, patch.moisture)
      const roll = contact ? speed * (0.5 + load * 0.37 + p.rumble * 0.4 + skid * 0.45) : 0
      const wash = power * (1 - 0.42 * speed)
      const force = dry * scatter * (roll + wash)
      const dust = powder ? frost : surface === 'sand' ? sand : silt
      const lift = 0.28 + 0.72 * clamp(speed + skid * 0.45 + p.rumble * 0.3)
      // Enough of it that each puff is born inside the last one, however fast the wheel leaves it behind.
      for (let j = count(slot.dust + i, force * (46 + 5 * velocity)); j > 0; j--) {
        world(axle.position)
        const blown = rng() * Math.max(0.001, roll + wash) < wash
        if (blown) point.addScaledVector(right, -sign * rng() * 0.91).addScaledVector(aft, spread() * 0.75)
        point.y = groundY + 0.05
        // Most of it stays low and falls out. The finest hangs and trails away on the wind.
        const fine = rng() ** 2
        const energy = blown ? power : lift + kick * scatter
        const size = (0.55 + 0.45 * energy) * (powder ? 1.08 : 1)
        emit(
          blown ? washDust : rollDust,
          dust,
          (0.34 - 0.2 * fine) * (0.55 + 0.45 * energy),
          size * (0.1 + rng() * 0.16),
          size * (0.7 + 1.5 * fine + rng() * 0.4),
          (1.1 + 3.6 * fine + rng() * 0.5) * (surface === 'sand' && !powder ? 0.76 : 1),
          sign * energy * (0.2 + rng() * 1.5),
          0.12 + energy * (0.2 + 1.1 * fine + rng() * 0.4),
          blown ? 2.5 + power * (6 + rng() * 12) : 1 + 2.5 * power - velocity * (0.12 + 0.3 * rng()),
          groundY,
        )
      }
      if ((surface === 'ice' || wheel.snow > 0.02) && contact) {
        // Shaved crystals and a powder rooster tail behind the tyre.
        const shave = clamp(speed * (0.5 + 0.5 * load) + skid)
        world(axle.position).addScaledVector(aft, p.gear.radius * 0.7)
        point.y = groundY + 0.03
        for (let j = count(slot.iceSpray + i, shave * 90); j > 0; j--)
          emit(
            chip,
            frost,
            0.92,
            0.002 + rng() * 0.007,
            0,
            0.55 + 0.35 * rng(),
            sign * (0.2 + 1.6 * rng()),
            0.5 + rng() * (1 + 4.5 * speed),
            1 - velocity * (0.08 + 0.3 * rng()),
            groundY,
          )
        for (let j = count(slot.iceMist + i, shave * 48); j > 0; j--)
          emit(
            rollDust,
            frost,
            0.16 + 0.2 * rng(),
            0.1 + 0.16 * rng(),
            0.6 + 0.9 * rng(),
            1.1 + 1.3 * rng(),
            sign * (0.3 + 1.4 * rng()),
            0.7 + rng() * (0.8 + 3.2 * speed),
            1 - velocity * (0.15 + 0.3 * rng()),
            groundY,
          )
      }
      if (surface === 'gravel' && !powder) {
        world(axle.position)
        point.y = h + 0.045
        const { grit } = thrown(point.x, point.z, p.season, h, flung)
        for (let j = count(slot.gravel + i, force * 58); j > 0; j--)
          emit(
            chip,
            grit,
            1,
            0.004 + 0.014 * rng() ** 2,
            0,
            0.6,
            spread() * (2.2 + kick),
            0.46 + rng() * 2.32 + 1.2 * kick,
            1 + rng() * (3 + power * 6),
            h,
          )
      }
    }

    // Prop blast on open water. The slipstream meets the surface aft of
    // the tail, nearer as the aircraft settles toward it; nothing reaches
    // ice, dry ground or water fourteen metres down.
    let blow = 0
    if (thrust > 0 && root.position.y - Math.max(0, altitude(root.position.x, root.position.z)) < 40) {
      flat.set(aft.x, 0, aft.z)
      if (flat.lengthSq() < 1e-6) flat.set(0, 0, 1)
      flat.normalize()
      point.copy(root.position).addScaledVector(flat, 2.4 + 0.75 * clamp(root.position.y - blast.top, 0, 14))
      probe(blast, point.x, point.z, p.season)
      if (blast.depth > 0.05) blow = thrust * (1 - smooth(2.5, 14, root.position.y - blast.top))
    }
    if (blow > 0.01) {
      point.y = blast.top + 0.02
      carry.set(blast.flowX, 0, blast.flowZ)
      // It runs over the water in gusts, faster than it can raise more than a ruffle.
      const pace = 2 + 5 * blow, crowd = 5 + 0.7 * p.speed
      for (let j = count(slot.ruffle, crowd * blow); j > 0; j--) {
        // Flat on the water whatever the bank.
        const lat = spread() * 1.1, lon = spread() * 0.8, away = (lat * 0.35 + spread() * 0.12) * pace
        patch.set(point.x - flat.z * lat + flat.x * lon, point.y, point.z + flat.x * lat + flat.z * lon)
        wake.ruffle(patch, time, 0.7 + 0.5 * rng(), 0.9 + 1.1 * blow, 1.4 + 1.2 * rng(), 0.35 + 0.5 * blow,
          flat.x * pace - flat.z * away, flat.z * pace + flat.x * away, blast.depth, blast.flowX, blast.flowZ)
      }
      // Standing under full power it tears a thin smoke off the crests. Underway it never stays long enough.
      const torn = blow * blow * (1 - 0.75 * clamp(p.speed / 18))
      for (let j = count(slot.washMist, torn * 45); j > 0; j--)
        emit(
          sprayMist,
          water,
          0.05 + 0.05 * rng(),
          0.1 + 0.14 * rng(),
          0.5 + 0.7 * blow,
          0.6 + 0.8 * rng(),
          spread() * 1.8,
          0.2 + 0.7 * blow * rng(),
          (3 + 11 * thrust) * (0.5 + 0.5 * rng()),
          blast.top,
        )
      for (let j = count(slot.washDrop, torn * 260); j > 0; j--)
        emit(
          drop,
          water,
          0.7,
          0.0008 + 0.004 * rng() ** 3,
          0,
          0.5 + 0.4 * rng(),
          spread() * 1.5,
          (0.8 + 2.2 * rng()) * blow,
          2 + 6 * blow * rng(),
          blast.top,
        )
      carry.set(0, 0, 0)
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
      for (let j = count(slot.wingtip + i, 84 * strength); j > 0; j--) {
        world(tips[i]).addScaledVector(right, (i ? -1 : 1) * (0.38 + rng() * 3.6))
        point.y += 0.12
        emit(
          vapor,
          steam,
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
    wreck.update(time, frameDt, p, root)
    lines.update(time)
    wake.update(time)
    spray.update(time)
    mud.update(time)
  }

  function dispose() {
    for (const effect of [prop, jet, blades, devils, flock, cloud, mud, spray, breath, rain, lines, wake, field]) effect?.dispose()
  }
  return { update, reset, dispose, /** For captures. */ devil: devils.devil }
}
