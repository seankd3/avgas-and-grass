import * as T from 'three'
import { altitude, clamp, localPoint, strips } from '../land'
import { contact } from '../wilderness/water'
import type { Season } from '../wilderness/seasons'
import type { Plane } from '../flight'
import type { Obstacles } from '../world'
import type { Standing } from '../collision'
import type { WalkMap } from '../wildlife/paths'
import { hangarBay } from '../places/hangar'
import { anchors } from '../player/anchors'
import { dogAudio, type Sound } from './audio'
import { Companion, dogKg, type Conditions, type Frame, type Ground } from './behavior'
import { breath } from './effects'
import { dogModel, type Ride } from './model'
import { thickets } from './thicket'

type Environment = {
  blocked(p: T.Vector3): boolean
  nearby?: Obstacles['nearby']
  /** What the pilot has built, part by part. */
  standing?: Pick<Standing, 'clear'>
  ways?: Pick<WalkMap, 'toward'>
  season?: () => Season
  danger(origin: T.Vector3, range: number): Readonly<T.Vector3> | undefined
  sound?: Sound
  /** A paw coming down, facing (dx, dz). */
  print?(x: number, z: number, dx: number, dz: number): void
}

// Spruce Creek's open bay, in strip coordinates (places/buildings.ts).
const bay = localPoint(strips[0], hangarBay.x, hangarBay.z)
const bed = localPoint(strips[0], hangarBay.x - 7.4, hangarBay.z)
const inside = (x: number, z: number) => Math.abs(x - bay.x) < hangarBay.width / 2 && Math.abs(z - bay.z) < hangarBay.depth / 2

// Sweep a 0.36 m perimeter ring around the 0.31 m Rapier person ball so the dog's
// forward skull/muzzle (~0.56 m from center) never penetrates walls or posts.
const clearanceRing: readonly [number, number][] = [
  [0, 0],
  [0.36, 0], [-0.36, 0], [0, 0.36], [0, -0.36],
  [0.255, 0.255], [-0.255, 0.255], [0.255, -0.255], [-0.255, -0.255],
]

export function terrain(plane: T.Object3D, env: Environment, thicket?: Ground['thicket']): Ground {
  const sample = new T.Vector3(), local = new T.Vector3()
  const trunk = (o: Obstacles[number]) =>
    Math.abs(o.x - sample.x) < o.w / 2 + 0.58 && Math.abs(o.z - sample.z) < o.d / 2 + 0.58
  return {
    height: (x, z) => inside(x, z) ? strips[0].y + hangarBay.floor :
      env.season?.().frozenLakes ? contact(x, z, env.season()).bed : altitude(x, z),
    depth: (x, z, y) => {
      const water = contact(x, z, env.season?.(), y)
      return water.ice ? 0 : Math.max(0, water.top - y)
    },
    clear(x, z, y) {
      for (const [ox, oz] of clearanceRing) {
        sample.set(x + ox, y + 0.36, z + oz)
        if (env.blocked(sample)) return false
      }
      if (env.standing && !env.standing.clear(sample.set(x, y, z), 0.6)) return false
      sample.set(x, y + 0.36, z)
      if (env.nearby?.(sample, trunk)) return false
      local.copy(sample)
      plane.worldToLocal(local)
      for (const { at, half } of anchors.hull) {
        if (Math.abs(local.x - at[0]) < half[0] + 0.55 && Math.abs(local.z - at[2]) < half[2] + 0.55 &&
          Math.abs(local.y - at[1]) < half[1] + 0.78) return false
      }
      return true
    },
    sheltered: inside,
    thicket,
    toward: env.ways?.toward,
    shelter: player => inside(player.x, player.z) ? bed : undefined,
  }
}

export function createDog(scene: T.Scene, aircraft: T.Object3D, env: Environment) {
  const brain = new Companion(), model = dogModel(), { mesh } = model
  const shrubs = thickets(), ground = terrain(aircraft, env, shrubs.at), puff = breath(scene), audio = dogAudio(env.sound)
  const paw = new T.Vector3(), right = new T.Vector3(), relative = new T.Vector3(), exit = new T.Vector3()
  const ride: Ride = { bank: 0, load: 0, door: false, perk: 0 }
  const frame: Frame = { player: exit, exit, walking: false, weather: { temp: 0, rain: 0, snow: 0 } }
  let throttle = 0, vy = 0, hop = 0, disposed = false
  const planted = [false, false, false, false]
  // Bind to the world weather patch first. Reparenting into the cockpit must
  // not pin the roaming animal's cloud shadow to the aircraft's location.
  scene.add(mesh)
  function woof(camera: T.Camera, delay = 0, finding = false) {
    relative.set(brain.x, brain.y + 0.6, brain.z).sub(camera.position)
    const distance = relative.length()
    right.set(1, 0, 0).applyQuaternion(camera.quaternion)
    const bearing = right.dot(relative) / Math.max(1, distance)
    if (finding) audio.yip(distance, bearing)
    else audio.play(false, distance, bearing, delay)
  }

  function reset() {
    brain.reset()
    model.reset()
    hop = 0
    throttle = 0
    vy = 0
    ride.bank = ride.load = ride.perk = 0
    ride.door = false
    planted.fill(false)
    audio.stop()
    if (!disposed && mesh.parent !== aircraft) aircraft.add(mesh)
  }

  function update(dt: number, camera: T.Camera, plane: Plane, walking: boolean, door: boolean,
    conditions: Conditions, wetness: number, staged: boolean, discovery?: Frame['discovery']) {
    if (disposed) return
    if (staged) {
      // Staged captures must depend solely on the current lock, never prior walks or mid-sit poses.
      dt = 0
      brain.reset()
      model.reset()
      hop = 0
      ride.load = ride.perk = 0
      planted.fill(false)
      audio.stop()
      frame.danger = frame.discovery = undefined
      if (walking) {
        aircraft.updateMatrixWorld()
        aircraft.localToWorld(exit.set(2, 0, 1.28))
        // Face the aircraft rather than camera so staged walks stay invariant to camera orbit
        // and completely independent of any prior walk or strip.
        frame.player = aircraft.position
        frame.walking = true
        frame.weather = conditions
        brain.step(0, frame, ground)
      }
    }
    if (!dt || env.sound?.muted) audio.stop()
    const wasAboard = brain.mode === 'aboard'
    if (!staged && (dt || wasAboard === walking)) {
      if (walking && wasAboard) aircraft.localToWorld(exit.set(2, 0, 1.28))
      frame.player = camera.position
      frame.walking = walking
      frame.weather = conditions
      frame.danger = walking ? env.danger(wasAboard ? exit : relative.set(brain.x, brain.y, brain.z), 55) : undefined
      // A dog out in front can be farther from an animal than the pilot.
      frame.discovery = walking && discovery && !frame.danger && !env.danger(camera.position, 55) ? discovery : undefined
      brain.step(dt, frame, ground)
      if (dt && brain.bark) woof(camera, 0, brain.mode === 'finding')
    }
    const aboard = brain.mode === 'aboard'
    if (dt) {
      ride.load = clamp((plane.vy - vy) / (dt * 9.81), -1, 1)
      ride.perk = Math.max(ride.perk * Math.exp(-dt * 3), clamp(Math.abs(plane.throttle - throttle) / dt))
      throttle = plane.throttle
      vy = plane.vy
    }
    ride.bank = plane.bank
    ride.door = door && plane.ground && plane.groundSpeed < 0.1
    if (aboard) {
      if (mesh.parent !== aircraft) aircraft.add(mesh)
      hop = 0
    } else {
      if (mesh.parent !== scene) scene.add(mesh)
      if (wasAboard && door && dt) hop = 0.52
      hop = Math.max(0, hop - dt)
      const { x, y, z, yaw } = brain
      const dx = Math.sin(yaw) * 0.24, dz = Math.cos(yaw) * 0.24
      const pitch = Math.atan2(ground.height(x - dx, z - dz) - ground.height(x + dx, z + dz), 0.48)
      const bank = Math.atan2(ground.height(x + dz, z - dx) - ground.height(x - dz, z + dx), 0.48)
      mesh.rotation.set(pitch, yaw, bank, 'YXZ')
      mesh.position.set(x, y, z)
      if (hop) {
        aircraft.localToWorld(exit.set(0.86, 0.1, 0.38))
        mesh.position.lerp(exit, hop / 0.52)
        mesh.position.y += 4.9 * hop * (0.52 - hop)
      }
    }
    const sheltered = !aboard && inside(brain.x, brain.z)
    model.pose(brain, ride, sheltered ? 0 : conditions.snow, dt)
    mesh.updateWorldMatrix(true, false)
    const temp = conditions.temp - Math.max(0, brain.y) * 0.0065
    puff.update(mesh, model.muzzle, brain.time, aboard ? Infinity : temp)
    for (let i = 0; i < 4; i++) {
      const leg = model.legs[i]
      if (dt && env.print && leg.planted && !planted[i] && !hop && !sheltered) {
        paw.copy(leg.paw.position).applyMatrix4(mesh.matrixWorld)
        env.print(paw.x, paw.z, Math.sin(brain.yaw), Math.cos(brain.yaw))
      }
      planted[i] = leg.planted
    }
  }

  return {
    brain, mesh, update, reset,
    get payload() { return brain.mode === 'aboard' ? dogKg : 0 },
    whistle(camera: T.Camera) {
      if (disposed || brain.mode === 'aboard') return
      brain.whistle(camera.position)
      audio.play(true)
      woof(camera, 0.62)
    },
    snapshot: () => ({ ...brain }),
    restore(state?: Partial<Companion>) { Object.assign(brain, state) },
    dispose() {
      if (disposed) return
      disposed = true
      shrubs.close()
      audio.stop()
      puff.dispose()
      model.dispose()
    },
  }
}
