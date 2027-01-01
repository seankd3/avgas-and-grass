import { type Color, Vector3 } from 'three'
import type { Plane, WheelContact } from '../flight'
import { clamp, random, smooth } from '../land'
import { drop, sprayMist, type particles } from './particles'

type Patch = { x: number; z: number; vx: number; vz: number }
type Tyre = Pick<WheelContact, 'surface' | 'load' | 'waterLevel'>

// Standing water expelled by a loaded tyre. Keep these births on the
// physics clock: a narrow pool can pass entirely between two draws.
export function tyreSpray(pool: ReturnType<typeof particles>, water: Color) {
  const origin = new Vector3()
  const remaining = new Float64Array(3)
  let rng = random(3037)
  function reset() {
    remaining.fill(0)
    rng = random(3037)
  }

  function cross(p: Plane, i: number, patch: Patch, tyre: Tyre, dt: number, start: number, kick: number) {
    const { surface, load, waterLevel: bed } = tyre
    if (!surface || load <= 0) return
    const { x, z, vx, vz } = patch
    // Packed wet gravel still carries a thin film between the hollows.
    const film = surface.kind === 'sand' || surface.kind === 'gravel' ? .66 * smooth(.48, .94, surface.moisture) : 0
    const mm = Math.max(film, surface.puddle ?? 0)
    if (mm <= 0) return
    const speed = Math.hypot(vx, vz)
    if (speed <= .45) return
    const contact = p.craft.gear.contacts[i]
    if (!('radius' in contact)) return
    const { radius, width } = contact
    // Width (m) x depth (mm) x speed (m/s) gives litres swept per second.
    // Represent that volume with a bounded number of visible drops.
    const flow = width * mm * speed * Math.sqrt(clamp(load / (i === 2 ? 350 : 2500)))
    const rate = Math.min(360, 10 * flow)
    const drive = smooth(1, 21, speed), depth = smooth(.2, 7, mm)
    const dx = vx / speed, dz = vz / speed
    const roll = (1 - p.wheelContacts[i].brake) * clamp(1 - p.wheelContacts[i].slip / speed)
    const n = remaining[i] + dt * rate
    for (let j = 1; j <= n; j++) {
      const t = (j - remaining[i]) / rate
      // Two lateral sheets, plus water carried up by the rising tread.
      // On a locked or sliding wheel the sideways fan dominates.
      const tread = rng() < .29 * roll
      const side = (rng() < .5 ? -1 : 1) * (tread ? .26 : 1)
      const edge = side * width * (.35 + rng() * .18)
      const run = speed * t - (tread ? .56 * radius : 0)
      origin.set(x + dx * run - dz * edge, bed + .014, z + dz * run + dx * edge)
      const fine = rng() < .28 * drive
      const size = rng()
      const energy = Math.min(26, speed) * (.57 + .43 * depth) * (1 - .46 * size)
      const fan = side * (energy * (.11 + rng() * .22) + 1.7 * kick)
      const forward = speed * (tread ? .04 + .16 * rng() : .23 + .35 * rng())
      const up = energy * (tread ? .17 + .13 * rng() : .04 + .13 * rng()) + 1.6 * kick
      pool.add(origin, start + t, dx * forward - dz * fan, up, dz * forward + dx * fan,
        fine ? .52 + .43 * rng() : .3 + .58 * drive, water, fine ? .075 + .1 * depth : .7,
        fine ? .035 + .04 * size : .003 + .006 * size, fine ? .16 + .26 * depth : 0,
        fine ? sprayMist : drop, bed)
    }
    remaining[i] = n - Math.floor(n)
  }

  function wheels(p: Plane, dt: number, start: number) {
    if (p.skis || p.floats || !p.ground || (p.weather.temperature ?? 15) <= 0) return
    for (let i = 0; i < p.wheelContacts.length; i++) {
      const w = p.wheelContacts[i]
      if (w.load > 0 && w.speed > .45 && w.surface && !w.water && w.snow <= .02 && !p.boarded[i])
        cross(p, i, p.impacts.spray[i], w, dt, start, smooth(.25, 3, w.compressionVel))
    }
  }
  return { wheels, cross, reset }
}
