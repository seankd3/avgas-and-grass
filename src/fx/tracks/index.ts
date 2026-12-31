import { Vector3, type Material, type Quaternion, type Scene, type WebGLRenderer } from 'three'
import { altitude, clamp, smooth } from '../../land'
import type { Plane } from '../../flight'
import { points, type Point } from '../../sim/damage'
import { gear } from '../../sim/gear'
import { sampleSurface } from '../../surface'
import { contact } from '../../wilderness/water'
import type { Season } from '../../wilderness/seasons'
import { Exposure, type Air } from './exposure'
import { iceSnow, inletAt } from '../../sim/ice'
import { deepest, firm, press, snowfield, snowy as inSnow, trudge, type Going } from '../../sim/soft'
import { lieAt, laying, type Lie } from '../../sim/lie'
import { Drifts, graded, ploughed } from '../../sim/drifts'
import { canopyAt } from '../../worldsim'
import { foot, type Walker } from './ground'
import { trackMask } from './mask'
import { createMounds } from './mounds'
import { laySnow } from '../../env/snowCover'
import { scars } from './scars'
import { Store, type Press } from './store'
import { wornTrails } from './worn'
import type { Trails } from '../../wildlife/trails'

type Water = ReturnType<typeof contact>
const wheels = ['left', 'right', 'tail'] as const
const g = 9.81
/** The steepest a wheel is carried up onto a drift, rise over run. */
const climb = 0.6
/** A shovel's patch, its reach into mud, and the skin of snow it leaves, m. Nothing that rolls is as wide as the patch. */
export const spade = 0.6
const scrape = 0.06, skin = 0.03
/** A snowshoe: the mark it treads, and the lacing under the boot that carries the weight, m. */
const shoe = { length: 0.6, width: 0.3 }, lacing = { length: 0.5, width: 0.26 }
/** One pass on snowshoes packs the snow this far toward what a wheel would. The second finishes it. */
const firming = 0.6
/** A main wheel with a loaded Cub on it: what a path has to carry. */
const roller = { load: 3500, width: 0.33, radius: 0.37 }
/** A board lying on the ground: its middle, the way it runs (as a mark's heading) and its size, m. */
export type Board = { x: number; z: number; heading: number; length: number; width: number }

/**
 * Marks that wheels, boots, paws and hooves press into the ground. They stay
 * where they were made until weather takes them (exposure.ts), and the terrain
 * draws them from a small texture that follows the eye (mask.ts, shader.ts).
 * The same snow and mud hold back the wheels and the walk (src/sim/soft.ts).
 */
export function createTracks(renderer: WebGLRenderer | undefined, season: () => Season, trails?: Trails, drifts = new Drifts(), view?: { scene: Scene; soil: Material }) {
  const exposure = new Exposure(), store = new Store(exposure), mounds = view && createMounds(view.scene, view.soil, drifts)

  /** Snow lying at a height: what has just fallen, and the old snow of the high country. */
  function snow(x: number, z: number, height: number, { share } = lies(x, z), heaped = true, water?: Water) {
    if (water?.ice) return onIce(x, z, height, water.top - height)
    const most = ploughed(x, z) ? graded : Infinity
    const { fresh, crust, damp, glaze } = exposure, { pile, dug } = heaped ? drifts.at(x, z, drift) : clear
    return { fresh: Math.min(most, fresh * share * (1 - dug)) + pile, rise: pile, old: Math.min(most, snowfield(height, season().snowlineShiftM)), crust, damp, glaze }
  }
  /** Lake ice has its own drifts, and water comes up into its deep snow. */
  function onIce(x: number, z: number, height: number, depth: number) {
    const { fresh, crust, damp, glaze, blowX, blowZ } = exposure
    const lying = iceSnow(x, z, depth, fresh > 0 ? inletAt(x, z) : 0, fresh, snowfield(height + depth, season().snowlineShiftM), blowX, blowZ)
    const dry = 1 - lying.flood
    return { ...lying, crust: crust * dry, damp: Math.max(damp, lying.flood), glaze: glaze * dry, rise: 0 }
  }
  const land: Lie = [0, 0, 0], even = { share: 1, low: 0, soak: 0 }, drift = { pile: 0, dug: 0 }, clear = { ...drift }
  /** What the shape of the land here makes of the weather. Dry bare ground has nothing to sort. */
  const lies = (x: number, z: number) => exposure.fresh > 0 || soak() > 0
    ? laying(lieAt(x, z, land), exposure.blowX, exposure.blowZ, canopyAt(x, z), soak()) : even
  const lying = (height: number) => Math.max(exposure.fresh, snowfield(height, season().snowlineShiftM))
  /** How soaked the soil is. Break-up leaves it half full of meltwater, and hard frost sets it. */
  const soak = () => exposure.frozen ? 0 : held()
  /** The water in the soil, frozen or not. */
  const held = () => Math.max(exposure.soak, season().name === 'spring-breakup' ? 0.6 : 0)
  let boards: readonly Board[] = []
  const planked = (x: number, z: number) => boards.some((b) => {
    const dx = x - b.x, dz = z - b.z, sin = Math.sin(b.heading), cos = Math.cos(b.heading)
    return Math.abs(dx * sin + dz * cos) < b.length / 2 && Math.abs(dx * cos - dz * sin) < b.width / 2 + 0.05
  })
  /** How deep a shovel has cleared the snow, or the soft top of the mud, m. Weather fills it in again. */
  function dug(x: number, z: number, snowy: boolean) {
    let depth = 0
    for (const m of store.near(x, z)) {
      // A spadeful is square. A ski going sideways is as wide, but never as short.
      if ((m.shape !== 'spade' && m.shape !== 'strip') || m.width < 0.9 * spade || Math.abs(m.length - spade) > 0.03 || snowy !== inSnow(m.ground)) continue
      const dx = x - m.x, dz = z - m.z, sin = Math.sin(m.heading), cos = Math.cos(m.heading), u = dx * sin + dz * cos
      if (u >= 0 && u <= m.length && Math.abs(dx * cos - dz * sin) <= m.width / 2) depth = Math.max(depth, store.remaining(m))
    }
    return depth
  }
  /** What a shovel would take out here: the snow, or the soft top of the mud. Nothing where it is already clear or firm. */
  function spadeful(x: number, z: number): Press | undefined {
    const y = altitude(x, z), water = contact(x, z, season(), y)
    if (water.ice || water.top > water.bed || y <= 0 || planked(x, z)) return
    const { fresh, old } = snow(x, z, y), lying = Math.max(fresh, old)
    if (lying > skin + 0.01) {
      const depth = Math.min(deepest, lying - skin)
      return dug(x, z, true) < 0.9 * depth ? { width: spade, depth, ground: 'snow' } : undefined
    }
    const surface = sampleSurface(x, z, wet, y)
    if (lies(x, z).soak < 0.1 || dug(x, z, false) > 0.9 * scrape || surface.kind === 'rock' || surface.kind === 'ice') return
    return { width: spade, depth: scrape, ground: surface.kind === 'tundra' ? 'soil' : surface.kind }
  }
  /** What lies in a wheel's or a boot's way. Open water has its own drag. */
  function going(x: number, z: number, out: Going, heaped = true, reach?: number) {
    const y = altitude(x, z), water = contact(x, z, season(), y)
    Object.assign(out, bare)
    if (water.top > water.bed || y <= 0) return out
    if (planked(x, z)) return out
    const here = lies(x, z)
    Object.assign(out, snow(x, z, y, here, heaped, water))
    if (!water.ice) {
      out.soak = here.soak
      out.low = here.low
    }
    store.under(x, z, out, reach)
    // Wet mud gives way. Hard ground leans back, until the tyre climbs out over the edge.
    const firmness = out.rut > 0.015 ? 1 - out.soak : 0, lean = firmness * Math.min(1, 0.5 / (Math.hypot(out.wallX, out.wallZ) || 1))
    out.wallX *= lean
    out.wallZ *= lean
    if (out.soak > 0) out.soak *= 1 - 0.85 * clamp(dug(x, z, false) / scrape)
    if (!(out.fresh > 0 || out.old > 0)) out.packed = 0
    else if (out.packed > skin) {
      const hole = dug(x, z, true)
      if (hole > 0) {
        // The snow is gone from here. What is left is a hole to stand in.
        out.fresh = Math.min(out.fresh, Math.max(skin, out.fresh - hole))
        out.old = Math.min(out.old, Math.max(skin, out.old - hole))
        out.rut = Math.max(out.rut, hole)
      }
    }
    return out
  }
  const now = new Float64Array(7), seen = new Float64Array(7).fill(NaN)
  const bare: Going = { ...firm(), flood: 0, held: 0 }, under = firm(), felt = [NaN, NaN, NaN, NaN, NaN, NaN], stood = [...felt], rested = [...felt], since = [NaN, NaN, NaN]
  let aged = false
  const mask = renderer && trackMask(renderer, store, trails && wornTrails(trails, lying))
  let left = false, wet = 0, pace = 0
  const soil: Parameters<typeof press>[2] = { kind: 'gravel', compaction: 0, moisture: 0, low: 0 }
  function wheel(p: Plane, i: number, x: number, z: number): Press | undefined {
    const c = p.wheelContacts[i]
    if (!c.surface || !(c.load > 0) || c.water > 0 || planked(x, z)) return
    const patch = p.craft.gear.contacts[i]
    const slide = c.speed > 0.3 ? clamp(c.slip / c.speed) : 0
    const { kind, compaction, moisture } = c.surface
    // The snow is what the wheel last felt, a hand's breadth away at most.
    const mark = press(c.load, patch, Object.assign(soil, { kind, compaction, moisture, low: p.going[i].low }), p.going[i], c.brake * clamp(c.speed / 8) + slide)
    // Every pass through soft mud cuts the rut deeper.
    if (mark && mark.ground !== 'snow' && p.going[i].soak > 0.3) mark.depth += 0.6 * p.going[i].rut
    // Going sideways it scrapes with the length of its footprint.
    return mark && { ...mark, width: patch.width * Math.sqrt(1 - slide * slide) + ('length' in patch ? patch.length : patch.radius * 0.7) * slide }
  }

  /** What the airplane's own structure ploughs up where it touches the ground: a pit where it struck and a furrow as it slides. */
  const gouging = new Set<string>(), hit = new Vector3()
  function gouge(p: Plane, at: { position: Vector3; quaternion: Quaternion }) {
    for (const name of gouging) if (!p.impacts.touching.has(name)) {
      store.roll('hull ' + name, p.time, 0, 0, 0)
      gouging.delete(name)
    }
    for (const name of p.impacts.touching) {
      const point = points[name as Point]
      if (!point) continue
      const crush = p.damage.crush[name as Point], [f, u, r] = point.at.map((v, k) => v + point.inward[k] * crush)
      const { x, z } = hit.set(r, u, -f).applyQuaternion(at.quaternion).add(at.position)
      const y = altitude(x, z), water = contact(x, z, season(), y), fresh = !gouging.has(name)
      if (water.top > water.bed || y <= 0) continue
      gouging.add(name)
      const width = Math.min(0.55, 0.6 * point.width)
      const mark = press(26000, { width, length: 0.4 }, sampleSurface(x, z, wet, y, 0, water.ice), snow(x, z, y, lies(x, z), true, water))
      if (!mark) continue
      // Metal and tube go in edge first, far deeper than a tyre.
      mark.depth = Math.min(deepest, mark.depth + 0.05)
      if (fresh && p.groundSpeed + Math.abs(p.vy) > 4) {
        // It digs in the way it was going.
        const way = Math.atan2(p.vx, p.vz), long = 0.4 + 1.2 * clamp(p.groundSpeed / 25)
        store.add(x - Math.sin(way) * 0.2, z - Math.cos(way) * 0.2, way, long, { ...mark, width: 0.2 + width, depth: mark.depth + 0.05 }, 'gouge')
      }
      store.roll('hull ' + name, p.time, x, y, z, { ...mark, width }, 'gouge')
    }
  }
  scars.season = season
  scars.press = (x, z) => {
    const y = altitude(x, z), water = contact(x, z, season(), y)
    if (water.top > water.bed || y <= 0) return
    const mark = press(90, { width: 0.03, length: 0.03 }, sampleSurface(x, z, wet, y, 0, water.ice), snow(x, z, y, lies(x, z), true, water))
    const heading = (x * 97 + z * 57) % 6.283
    if (mark) store.add(x - Math.sin(heading) * 0.02, z - Math.cos(heading) * 0.02, heading, 0.04, { width: 0.03, depth: Math.max(0.012, mark.depth), ground: mark.ground }, 'pad')
  }

  /** One foot coming down at a point, facing (dx, dz). `load` is newtons, half the walker's weight unless given. */
  function print(who: Walker, x: number, z: number, dx: number, dz: number, load = foot(who).kg * g / 2) {
    const { length, width, boot } = foot(who), y = altitude(x, z)
    const water = contact(x, z, season(), y)
    if (water.top > water.bed || y <= 0 || planked(x, z)) return
    const mark = press(load, { length, width }, sampleSurface(x, z, wet, y, 0, water.ice), snow(x, z, y, lies(x, z), true, water))
    if (!mark) return
    const heading = Math.atan2(dx, dz), sin = Math.sin(heading), cos = Math.cos(heading)
    store.add(x - sin * length / 2, z - cos * length / 2, heading, length, { ...mark, width }, boot ? 'boot' : 'pad')
  }

  return {
    exposure, store, mask, soak, held,
    /** The going at a point with the deepest rut within `reach` metres of it, or in the open around it when the drifts and banks are left out. */
    at: (x: number, z: number, heaped = true, reach?: number) => ({ ...going(x, z, under, heaped, reach) }),
    /** How far a boot goes in at a point with `kg` more than the walker in the arms, and the share of the pace left. */
    walk(x: number, z: number, carried: number, snowshoes = false) {
      const { length, width, kg } = foot('pilot')
      const y = altitude(x, z), { ice } = contact(x, z, season(), y)
      const step = trudge(kg + carried, snowshoes ? lacing : { length, width }, sampleSurface(x, z, wet, y, 0, ice), going(x, z, under))
      // The walker stands on top of a drift, less what the boot sinks.
      return { ...step, depth: step.depth - under.rise }
    },
    /** Once each physics step, after the airplane has been placed. */
    wheels(p: Plane, at: { position: Vector3; quaternion: Quaternion }) {
      pace = p.groundSpeed
      if (gouging.size || p.impacts?.touching.size) gouge(p, at)
      if (!p.ground) {
        felt.fill(NaN)
        rested.fill(NaN)
        for (const id of wheels) store.roll(id, p.time, 0, 0, 0)
        return
      }
      const { x: qx, y: qy, z: qz, w: qw } = at.quaternion
      const struts = gear(p.fitted)
      if (p.groundSpeed < 0.05) drifts.park(p.x, p.z, p.heading)
      for (let i = 0; i < 3; i++) {
        // Forward, up and right of the axle, turned into the world.
        const [f, vy, vx] = struts[i].at, vz = -f
        const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx)
        const x = at.position.x + vx + qw * tx + qy * tz - qz * ty
        const y = at.position.y + vy + qw * ty + qz * tx - qx * tz
        const z = at.position.z + vz + qw * tz + qx * ty - qy * tx
        // Look every hand's breadth, before the wheel leaves its own mark there. Parked, only new weather changes what is underneath.
        const on = p.going[i], gone = Math.hypot(x - felt[2 * i], z - felt[2 * i + 1])
        if (aged || !(gone < 0.08)) {
          // Rolling carries it up onto a drift. Snow that gathers round a standing wheel does not lift it.
          // Nor is it lifted where it has just been put down, only as it rolls from there.
          const was = on.rise, rolled = gone < 2, step = climb * gone
          felt[2 * i] = x
          felt[2 * i + 1] = z
          going(x, z, on)
          on.rise = rolled ? clamp(on.rise, was - step, was + step) : 0
          p.boarded[i] = planked(x, z)
        }
        // Left standing in slush in the cold, it freezes in over an hour or so. A hand's breadth breaks it loose.
        if (!(Math.hypot(x - rested[2 * i], z - rested[2 * i + 1]) < 0.08)) {
          rested[2 * i] = x
          rested[2 * i + 1] = z
          since[i] = exposure.minutes
        }
        const { flood } = p.going[i]
        p.going[i].held = flood && exposure.frozen ? flood * smooth(15, 90, exposure.minutes - since[i]) : 0
        store.roll(wheels[i], p.time, x, y, z, wheel(p, i, x, z), p.skis ? 'strip' : 'tyre')
        // Standing, it settles into a hole of its own.
        const from = Math.hypot(x - stood[2 * i], z - stood[2 * i + 1])
        if (p.sunk[i] > 0.012 && p.groundSpeed < 0.05 && !(from < 0.3)) {
          stood[2 * i] = x
          stood[2 * i + 1] = z
          const mark = wheel(p, i, x, z), patch = p.craft.gear.contacts[i]
          if (mark) {
            const long = 'length' in patch ? patch.length : 2 * Math.sqrt(2 * patch.radius * p.sunk[i]), sin = Math.sin(p.heading), cos = -Math.cos(p.heading)
            store.add(x - sin * long / 2, z - cos * long / 2, Math.atan2(sin, cos), long, { ...mark, width: mark.width + 0.04 }, 'strip')
          }
        }
      }
      aged = false
    },
    print,
    /** A step on foot. `carried` is what is in the arms, kg, and `speed` how hard the foot lands, m/s. */
    boot(x: number, z: number, dx: number, dz: number, carried: number, speed: number) {
      left = !left
      const side = left ? 0.09 : -0.09, n = Math.hypot(dx, dz) || 1
      const load = (foot('pilot').kg + carried) * g * (1 + 0.12 * speed)
      print('pilot', x + side * dz / n, z - side * dx / n, dx, dz, load)
    },
    /** What a shovel would find to clear at a point. */
    soft(x: number, z: number) {
      const found = spadeful(x, z)
      return found && (found.ground === 'snow' ? 'snow' as const : 'mud' as const)
    },
    /** One stroke of a shovel, clearing a patch round a point, worked along (dx, dz). */
    dig(x: number, z: number, dx: number, dz: number) {
      const cut = spadeful(x, z), n = Math.hypot(dx, dz) || 1
      if (!cut) return
      store.add(x - dx / n * spade / 2, z - dz / n * spade / 2, Math.atan2(dx, dz), spade, cut, 'spade')
      // It lands to the left of the pilot, looser than it lay.
      const lx = dz / n, lz = -dx / n, away = 0.74 + 0.1 * Math.sin(x * 31 + z * 17), long = 0.68
      store.add(x + lx * away - (dx / n) * long / 2, z + lz * away - (dz / n) * long / 2, Math.atan2(dx, dz), long,
        { width: 0.6, depth: Math.min(0.3, 0.03 + 1.3 * cut.depth), ground: cut.ground }, 'spoil')
      felt.fill(NaN)
      return cut.ground === 'snow' ? 'snow' as const : 'mud' as const
    },
    /** A step on snowshoes. Each foot slides up through the snow it has just trodden, so its marks join into a path. */
    tramp(x: number, z: number, dx: number, dz: number, carried: number) {
      left = !left
      const n = Math.hypot(dx, dz) || 1, side = left ? shoe.width / 2 : -shoe.width / 2
      dx /= n
      dz /= n
      x += side * dz
      z -= side * dx
      const g = going(x, z, under), y = altitude(x, z), water = contact(x, z, season(), y)
      if (water.ice || water.top > water.bed || y <= 0 || planked(x, z)) return
      const surface = sampleSurface(x, z, wet, y)
      const print = press((foot('pilot').kg + carried) * 9.81, lacing, surface, g)
      if (!print) return
      const full = g.fresh > 0.004 || g.old > 0.004 ? press(roller.load, roller, surface, g)!.depth : 0
      const depth = Math.max(print.depth, Math.min(full, g.packed + firming * full))
      const length = 2 * shoe.length
      store.add(x - dx * length * 0.75, z - dz * length * 0.75, Math.atan2(dx, dz), length, { width: shoe.width, depth, ground: print.ground }, 'strip')
    },
    /** The boards lying about. A wheel or a boot on one is on firm ground. */
    planks(list: readonly Board[]) {
      const same = list.length === boards.length && list.every((b, i) => Math.hypot(b.x - boards[i].x, b.z - boards[i].z) + Math.abs(b.heading - boards[i].heading) < 0.01)
      if (same) return
      boards = list
      felt.fill(NaN)
    },
    /** Once a frame, before drawing. `air` gives the weather at a career minute. */
    update(minutes: number, air: (minutes: number) => Air, wetness: number, eye: Vector3) {
      wet = wetness
      exposure.advance(minutes, air)
      now[0] = exposure.fresh
      now[1] = soak()
      now[2] = season().snowlineShiftM
      now[3] = exposure.blowX
      now[4] = exposure.blowZ
      now[5] = exposure.crust
      now[6] = exposure.damp
      for (let i = 0; i < now.length; i++) if (now[i] !== seen[i]) {
        aged = true
        seen[i] = now[i]
      }
      drifts.weather(exposure)
      laySnow(eye, exposure)
      mask?.update(eye, eye.y - altitude(eye.x, eye.z), pace)
      mounds?.update(eye)
    },
    /** For the save. Restoring anything else leaves clean ground. */
    serialize: () => store.serialize(),
    restore: (saved: unknown) => store.restore(saved),
    dispose() {
      scars.press = scars.season = undefined
      mask?.dispose()
      mounds?.dispose()
    },
  }
}
export type Tracks = ReturnType<typeof createTracks>
