import * as T from 'three'
import { anchors } from '../airframe/lights'
import type { HullWake } from '../env/water/wake'
import type { HullContact } from '../sim/floats'
import type { Plane } from '../flight'
import { altitude, clamp, random, runway, smooth, stripDistance, stripsBy } from '../land'
import { sampleSurface } from '../surface'
import { contact as waterContact } from '../wilderness/water'
import type { Atmosphere } from '../weather/atmosphere'
import { flush, grass } from './brush'
import { dustDevils } from './dust'
import { heat, outlet } from './engine'
import { bootMud, clods, mire } from './mud'
import { chip, drop, exhaust, particles, rollDust, sprayMist, turbulence, vapor, washDust } from './particles'
import { powder } from './powder'
import { clear, probe, waterProbe } from './stream'
import { puddles, trails } from './trails'

const gravel = new T.Color(0xb9a48a),
  sand = new T.Color(0xd3b589)
const stone = new T.Color(0x625646),
  frost = new T.Color(0xe1ebef)
const smoke = new T.Color(0x969ba5),
  water = new T.Color(0xd3edf5)
const sunlit = new T.Color(0xf6f2e4),
  crystal = new T.Color(0xeef6fb)
const tips = [anchors.navLeft, anchors.navRight]

export function createEffects(scene: T.Scene, root: T.Group, weather: Atmosphere, wake?: HullWake) {
  const axles = ['Left axle', 'Right axle'].map((name) => root.getObjectByName(name))
  const field = turbulence(),
    drift = new T.Vector3(),
    spray = particles(scene, 1024, field, drift),
    breath = particles(root, 32, field)
  const lines = trails(scene, field),
    rain = puddles(scene, field)
  const jet = heat(root, field),
    blades = grass(scene),
    devils = dustDevils(scene, field),
    flock = flush(scene),
    cloud = powder(scene, weather, field),
    mud = clods(scene),
    boots = bootMud(root)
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
    ring = new T.Vector3()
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
    washRing: alloc(),
    washMist: alloc(),
    washDrop: alloc(),
    wingtip: alloc(2),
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
    wake?.reset()
    flock.reset()
    cloud.reset()
    mud.reset()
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

  // The V bottom deflects water out both sides. Most of the visible
  // spray escapes outboard. The finer drops break off above that sheet
  // and slow more quickly in the wind. Rates and launch speeds are visual
  // estimates, driven by the same wetted width and flow as the water load.
  function floatSpray(i: number, c: HullContact) {
    if (!c.beam) return
    const run = Math.abs(c.run)
    const slam = smooth(.35, 3, c.into)
    const sheet = smooth(0, .15, c.spray)
    const pace = smooth(2, 19, run)
    const drive = smooth(.01, .25, c.beam) * clamp(.42 * pace + .38 * sheet + .65 * slam + .15 * Math.abs(c.slide))
    if (!drive) return
    carry.set(c.flowX, 0, c.flowZ)
    const side = i ? 1 : -1
    const jet = Math.min(8, .25 * run + 1.4 * Math.max(0, c.into))
    for (let j = count(slot.skimSpray + i, 430 * drive); j > 0; j--) {
      const dir = rng() < .18 ? -side : side
      point.set(c.x, c.y, c.z).addScaledVector(right, dir * c.beam * .5).addScaledVector(aft, spread() * .33)
      point.y = c.y + .025
      const v = jet * (.38 + .62 * rng())
      const rise = .32 + v * (.25 + .35 * rng())
      emit(drop, water, .8, .005 + .012 * rng(), 0, .13 + .21 * rise,
        dir * v + .5 * c.slide, rise, -c.run * (.12 + .25 * rng()), c.y)
    }
    // Overlap many translucent puffs near the chine, leaving the water
    // visible beneath them as they settle back into the track.
    for (let j = count(slot.skimMist + i, 128 * drive); j > 0; j--) {
      point.set(c.x, c.y, c.z).addScaledVector(right, side * c.beam * .5).addScaledVector(aft, spread() * .38)
      point.y = c.y + .045
      emit(sprayMist, water, .13 + .16 * drive, .06 + .11 * rng(), .24 + .47 * drive, .44 + .52 * rng(),
        side * jet * (.18 + .46 * rng()) + .4 * c.slide, .45 + jet * (.12 + .18 * rng()), -.2 * c.run, c.y)
    }
    carry.set(0, 0, 0)
  }

  function update(
    dt: number,
    p: Plane,
    engine: { rpm: number; running: boolean },
    seated: boolean,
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
    if (view) devils.update(frameDt, view.eye, weather, view.sun)
    const rpm = engine.rpm
    if (engine.running && !running && time > 0) started = 0.85
    running = engine.running
    // Filter gusts so already airborne fines turn gradually with the wind.
    if (!time) drift.copy(weather.wind)
    else if (frameDt) drift.lerp(weather.wind, 1 - Math.exp(-frameDt / 0.55))
    time += frameDt
    started = Math.max(0, started - frameDt)
    jet.update(time, running ? rpm : 0, seated)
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
      for (let j = count(slot.breather, 16 * cold); j > 0; j--) {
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

    const contacts = p.floatContacts
    wake?.update(time, contacts)
    for (let i = 0; i < 2; i++) {
      if (contacts) {
        lines.breakTrail(i)
        floatSpray(i, contacts[i])
        continue
      }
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
      if ((!ground && !wheel.water) || !axle) {
        lines.breakTrail(i)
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
        ? smooth(0.48, 0.94, patch.moisture) * speed * load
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
          lines.wake(i, point, time, velocity, depth, under.flowX, under.flowZ)
        } else if (puddle) lines.breakTrail(i)
        const force = skim || puddle
          ? (skim ? body : 0.62 * scatter) * clamp(0.19 + speed + 0.16 * Math.abs(p.vy))
          : 0.32 * film
        const burst = p.crash && skim ? 32 : 0
        for (let j = count(slot.filmDrop + i, force * 221) + burst; j > 0; j--) {
          // The lightest drops break away at the crest of the sheet.
          const size = rng()
          const v = force * (0.35 + 0.65 * rng()) * (1 - 0.64 * size)
          emit(
            drop,
            water,
            0.78,
            0.006 + size * 0.015,
            0,
            0.43 + v * 0.58,
            sign * (0.58 + v * 5.6 + 2.4 * kick),
            1 + v * 5.3 + 1.6 * kick,
            1 + spread() * 2 - velocity * 0.29,
            surfaceY,
          )
        }
        for (let j = count(slot.filmMist + i, force * 88) + burst / 4; j > 0; j--)
          emit(
            sprayMist,
            water,
            0.22 + 0.21 * force,
            0.055 + 0.12 * rng(),
            0.27 + force * (0.22 + rng() * 0.46),
            0.53 + rng() * 0.65,
            sign * (1 + rng() * 2.4 + 1.6 * kick),
            force * (1.2 + 2.1 * rng()) + kick,
            1 + rng() * 2 - velocity * 0.29,
            point.y - 0.02,
          )
        if (skim) {
          // Rooster tail: water leaves the rising tread behind the contact
          // patch, up and forward over the ground but falling behind the
          // aircraft, with a sunlit mist plume trailing off its crest.
          const tail = smooth(3, 16, velocity) * body
          world(axle.position).addScaledVector(aft, p.gear.radius * 0.8)
          point.y = surfaceY + 0.03
          for (let j = count(slot.skimSpray + i, tail * 170); j > 0; j--) {
            const leave = 0.26 + 0.6 * rng()
            emit(
              drop,
              water,
              0.8,
              0.007 + rng() * 0.014,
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
              sunlit,
              0.16 + 0.2 * tail,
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
      const dust = powder ? frost : surface === 'sand' ? sand : gravel
      const lift = 0.28 + 0.72 * clamp(speed + skid * 0.45 + p.rumble * 0.3)
      for (let j = count(slot.dust + i, force * 59); j > 0; j--) {
        world(axle.position)
        const blown = rng() * Math.max(0.001, roll + wash) < wash
        if (blown) point.addScaledVector(right, -sign * rng() * 0.91).addScaledVector(aft, spread() * 0.75)
        point.y = groundY + 0.072
        // Fine material rises and hangs, heavier grains stay in a tight,
        // low fan. Prop wash keeps its own roll even at a standstill.
        const fine = rng()
        const energy = blown ? power : lift + kick * scatter
        const size = (0.55 + 0.45 * energy) * (powder ? 1.08 : 1)
        emit(
          blown ? washDust : rollDust,
          dust,
          (0.36 - 0.14 * fine) * (0.75 + 0.35 * energy),
          size * (0.12 + rng() * 0.17),
          size * (0.38 + 0.98 * fine + rng() * 0.24),
          (0.68 + 1.32 * fine + rng() * 0.26) * (surface === 'sand' && !powder ? 0.76 : 1),
          sign * energy * (0.8 + rng() * 2.8),
          0.24 + energy * (0.32 + 1.36 * fine + rng() * 0.32),
          blown ? 2.5 + power * (6 + rng() * 12) : 2 - velocity * 0.32,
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
            crystal,
            0.92,
            0.005 + rng() * 0.011,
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
        for (let j = count(slot.gravel + i, force * 58); j > 0; j--)
          emit(
            chip,
            stone,
            0.95,
            0.009 + rng() * 0.017,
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
      if (blast.depth > 0.05) {
        // The faster the footprint sweeps over a parcel of water, the
        // less time the propeller has to raise mist and roughen it.
        const sweep = Math.hypot(p.vx - blast.flowX, p.vz - blast.flowZ)
        const residence = 1 / Math.hypot(1, sweep / 6)
        blow = thrust * residence * (1 - smooth(2.5, 14, root.position.y - blast.top))
      }
    }
    if (blow > 0.01) {
      point.y = blast.top + 0.02
      carry.set(blast.flowX, 0, blast.flowZ)
      for (let j = count(slot.washRing, 7 * blow); j > 0; j--) {
        // Keep the ring footprint strictly horizontal on the sampled water surface regardless of bank angle.
        const lat = spread() * 0.8,
          lon = spread() * 0.8
        ring.set(point.x - flat.z * lat + flat.x * lon, point.y, point.z + flat.x * lat + flat.z * lon)
        lines.ripple(
          ring,
          time,
          0.5 + 0.6 * blow,
          (0.8 + 2.2 * blow) * (0.7 + 0.3 * rng()),
          2.2 + 1.4 * rng(),
          0.18 + 0.42 * blow,
          blast.flowX,
          blast.flowZ,
          blow,
        )
      }
      for (let j = count(slot.washMist, blow * blow * 140); j > 0; j--)
        emit(
          sprayMist,
          sunlit,
          0.1 + 0.2 * blow,
          0.12 + 0.18 * rng(),
          0.7 + 1.2 * blow,
          0.9 + 1.1 * rng(),
          spread() * 1.8,
          0.25 + 1.6 * blow * rng(),
          (3 + 11 * thrust) * (0.5 + 0.5 * rng()),
          blast.top,
        )
      for (let j = count(slot.washDrop, Math.max(0, blow - 0.45) * 80); j > 0; j--)
        emit(
          drop,
          water,
          0.7,
          0.005 + 0.01 * rng(),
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
    mud.update(time)
  }

  function dispose() {
    for (const effect of [jet, blades, devils, flock, cloud, mud, spray, breath, rain, lines, field]) effect?.dispose()
  }
  return { update, reset, dispose, /** For captures. */ devil: devils.devil }
}
