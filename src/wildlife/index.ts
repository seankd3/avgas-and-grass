import * as T from 'three'
import { clamp, smooth } from '../land'
import { calls } from './audio'
import { bird, stature, type Mammal, type Species } from './behavior'
import { batch } from './distance'
import { cellSize, clearings, populate, type Animal, type Habitat } from './habitat'
import { anatomy } from './rig'
import { unpackPart, type Part } from '../render/geometry'
import { unpackCoat, type CoatPart } from './parts'

type Options = Habitat & { sound?: { readonly context?: AudioContext; muted: boolean } }
type Plane = { x: number; y: number; z: number; throttle: number }
type Model = ReturnType<typeof anatomy>
type Rig = ReturnType<Model['rig']>
const radius = 5,
  nearLimit = 4
const capacity = (radius * 2 + 1) ** 2 * 19

export function createWildlife(scene: T.Scene, options: Options) {
  const root = new T.Group()
  root.name = 'Wildlife'
  scene.add(root)
  const plots = new Map<number, Animal[]>()
  const models = new Map<Mammal, Model>(),
    rigs = new Map<Mammal, Rig[]>()
  // Prefetch before a mammal reaches its close LOD. Keep drawing the
  // silhouette if the worker is busy or a teleport skips the lead-in.
  const requested = new Set<Mammal>()
  const batches = new Map<Species, ReturnType<typeof batch>>()
  const feathered = new Map<Species, ReturnType<typeof batch>>()
  type ModelData =
    | { species: Mammal; parts: CoatPart[] }
    | { species: Species; shape: Part; motion: Float32Array; detailed: boolean }
  const worker =
    typeof Worker === 'undefined'
      ? undefined
      : new Worker(new URL('./coat.worker.ts', import.meta.url), { type: 'module' })
  if (worker)
    worker.onmessage = ({ data }: MessageEvent<ModelData>) => {
      if ('shape' in data) {
        const g = unpackPart(data.shape)
        g.setAttribute('motion', new T.BufferAttribute(data.motion, 1))
        const group = batch(root, data.species, capacity, g)
        group.mesh.visible = false
        const target = data.detailed ? feathered : batches
        target.set(data.species, group)
      } else {
        models.set(data.species, anatomy(data.species, data.parts.map(unpackCoat)))
        rigs.set(data.species, [])
      }
    }
  function prepare(species: Mammal) {
    if (!worker || requested.has(species)) return
    requested.add(species)
    worker.postMessage(species)
  }
  const clear = clearings(options.obstacles),
    height = options.surface ?? options.altitude
  const voices = calls()
  const plane = new T.Vector3(),
    next = new T.Vector3(),
    right = new T.Vector3()
  const bounds = new T.Sphere(),
    frustum = new T.Frustum(),
    clip = new T.Matrix4()
  let lastX = Infinity,
    lastZ = Infinity,
    time = 0,
    threat = 0
  function stream(player: T.Vector3, hour: number) {
    const x = Math.floor(player.x / cellSize),
      z = Math.floor(player.z / cellSize)
    if (x === lastX && z === lastZ) return
    lastX = x
    lastZ = z
    const keep = new Set<number>()
    for (let i = x - radius; i <= x + radius; i++)
      for (let j = z - radius; j <= z + radius; j++) {
        const id = i * 65536 + j
        keep.add(id)
        if (!plots.has(id)) plots.set(id, populate(i, j, hour, options, clear))
      }
    for (const id of plots.keys()) if (!keep.has(id)) plots.delete(id)
  }

  function animate(a: Animal, dt: number, player: T.Vector3, onFoot: boolean, noiseRange: number) {
    const { brain: b, p, flight } = a
    const dx = player.x - p.x,
      dz = player.z - p.z
    const distance = Math.hypot(dx, dz),
      engine = noiseRange > 0 && plane.distanceToSquared(p) < noiseRange ** 2
    const contact = onFoot && Math.abs(player.y - p.y) < 3.3
    threat += b.step(dt, contact ? distance : Infinity, engine)
    if (b.call) {
      const sound = options.sound
      if (sound?.context && !sound.muted)
        voices.play(
          sound.context,
          b.call,
          player.distanceTo(p),
          -(dx * right.x + dz * right.z) / Math.max(1, distance),
        )
      b.call = undefined
    }
    if (!b.hp) {
      if (flight) p.y = Math.max(height(p.x, p.z), p.y - 9.81 * b.age * dt)
      return
    }
    if (flight) a.course += dt * (0.18 + b.nerve * 0.14)
    let target = a.course + 0.27 * Math.sin(time * 0.34 + b.nerve * 2)
    if (b.alert) target = Math.atan2(dx, dz)
    else if (b.action === 'flee') {
      if (engine || b.age < 0.4)
        a.course =
          Math.atan2(p.x - (engine ? plane.x : player.x), p.z - (engine ? plane.z : player.z)) +
          (b.nerve - 0.5) * 1.4
      target = a.course
    }
    const turn = target - a.yaw
    a.yaw += clamp(Math.atan2(Math.sin(turn), Math.cos(turn)), -dt * 4.8, dt * 4.8)
    if (!b.speed || (b.action === 'charge' && distance < 1.22)) return
    const x = p.x + Math.sin(a.yaw) * b.speed * dt,
      z = p.z + Math.cos(a.yaw) * b.speed * dt
    if (flight) {
      const y = height(x, z)
      next.set(x, Math.max(y + 6, p.y + clamp(Math.max(0, y) + flight - p.y, -dt * 5, dt * 5)), z)
    } else {
      // Slide along the trunk if only one axis is blocked. Turning in place here
      // fights the pursuit steering, leaving a charge stuck on the first tree.
      const valid = (x: number, z: number) => {
        const y = height(x, z)
        next.set(x, y, z)
        return y >= 0.34 && Math.abs(y - p.y) <= 0.1 + dt * b.speed * 0.85 && clear(next)
      }
      if (
        !valid(x, z) &&
        !(Math.abs(z - p.z) > 0.001 && valid(p.x, z)) &&
        !(Math.abs(x - p.x) > 0.001 && valid(x, p.z))
      ) {
        a.course = a.yaw + 1.8
        a.yaw += dt * 5
        return
      }
    }
    p.copy(next)
  }

  function show(a: Animal, close: boolean, playerPosition: T.Vector3) {
    const { brain: b, p, scale, yaw } = a,
      s = b.species
    if (close && s !== 'eagle' && s !== 'raven' && models.has(s)) {
      const pool = rigs.get(s)!
      let rig = pool.find((r) => !r.root.visible)
      if (!rig) {
        rig = models.get(s)!.rig()
        pool.push(rig)
        root.add(rig.root)
      }
      rig.root.visible = true
      rig.root.position.copy(p)
      // Estimate the tangent plane under the paws, independent of camera direction.
      const dx = Math.sin(yaw) * 0.6,
        dz = Math.cos(yaw) * 0.6
      const pitch = Math.atan2(height(p.x - dx, p.z - dz) - height(p.x + dx, p.z + dz), 1.2)
      const bank = Math.atan2(height(p.x + dz, p.z - dx) - height(p.x - dz, p.z + dx), 1.2)
      rig.root.rotation.set(pitch, yaw, bank, 'YXZ')
      rig.pose(b, time, scale, p.distanceToSquared(playerPosition) < 12 ** 2)
    } else {
      if (bird(s)) {
        const raven = s === 'raven'
        // Alternate powered strokes with a shallow V. The fingertips trail
        // the shoulders on recovery and flatten out on the power stroke.
        const cycle = time * (raven ? 22 : 10.6) + b.nerve * 6.28
        const air = time * (raven ? 1.47 : 0.73) + b.nerve * 5
        const effort = raven ? 0.89 * smooth(-0.91, -0.18, Math.sin(air)) : smooth(0.16, 0.79, Math.sin(air))
        const glide = (raven ? 0.073 : 0.104) + 0.021 * Math.sin(air * 2)
        const wing = glide + 0.68 * effort * Math.sin(cycle)
        const bend = -0.034 + effort * (0.357 * Math.cos(cycle - 0.19) + 0.19)
        const detailed = p.distanceToSquared(playerPosition) < 32 ** 2 ? feathered.get(s) : undefined
        const group = detailed ?? batches.get(s)
        group?.add(p, yaw, scale, b.hp ? wing : 0, !b.hp, b.hp ? bend : 0)
      } else {
        const step = Math.sin(b.stride) * Math.min(0.61, b.speed * 0.23)
        batches.get(s)?.add(p, yaw, scale, b.hp ? step : 0, !b.hp)
      }
    }
  }
  const close: Animal[] = []
  function update(dt: number, camera: T.Camera, aircraft: Plane, onFoot: boolean, hour = 17) {
    threat = 0
    time += dt
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    right.setFromMatrixColumn(camera.matrixWorld, 0)
    const player = camera.position
    plane.copy(aircraft)
    const noiseRange = aircraft.throttle > 0.01 ? 27 + aircraft.throttle * 112 : 0
    stream(player, hour)
    if (options.sound?.muted || !dt) voices.stop()
    for (const pool of rigs.values()) for (const r of pool) r.root.visible = false
    for (const batch of batches.values()) batch.mesh.count = 0
    for (const batch of feathered.values()) batch.mesh.count = 0
    close.length = 0
    for (const animals of plots.values())
      for (const a of animals) {
        const d2 = a.p.distanceToSquared(player)
        const species = a.brain.species
        if (d2 < 180 ** 2 && species !== 'eagle' && species !== 'raven') prepare(species)
        a.elapsed += dt
        const visible = d2 <= 610 ** 2 && frustum.intersectsSphere(bounds.set(a.p, 3.4))
        if (dt && (visible || d2 < 85 ** 2 || a.elapsed > 0.105 + a.brain.nerve * 0.11)) {
          animate(a, a.elapsed, player, onFoot, noiseRange)
          a.elapsed = 0
        }
        if (!visible) continue
        if (d2 < (a.brain.species === 'bear' ? 40 : 26) ** 2 && !a.flight) close.push(a)
        else show(a, false, player)
      }
    close.sort((a, b) => a.p.distanceToSquared(player) - b.p.distanceToSquared(player))
    close.forEach((a, i) => show(a, i < nearLimit, player))
    for (const batch of batches.values()) batch.finish()
    for (const batch of feathered.values()) batch.finish()
  }

  function trace(ray: T.Ray, maxDistance: number) {
    let victim: Animal | undefined,
      nearest = maxDistance
    for (const animals of plots.values())
      for (const a of animals) {
        if (!a.brain.hp) continue
        const h = stature[a.brain.species] * a.scale
        const rise = a.brain.rise
        for (const head of [false, true]) {
          const z = head ? h * (0.75 - rise * 0.92) : -rise * 0.32
          bounds.center.set(
            a.p.x + Math.sin(a.yaw) * z,
            a.p.y + (a.flight ? 0 : h * ((head ? 0.83 : 0.64) + rise * (head ? 0.88 : 0.41))),
            a.p.z + Math.cos(a.yaw) * z,
          )
          bounds.radius = h * (head ? 0.218 : 0.39)
          if (!ray.intersectSphere(bounds, next)) continue
          const d = ray.origin.distanceTo(next)
          if (d < nearest) {
            nearest = d
            victim = a
          }
        }
      }
    return victim ? { victim, distance: nearest } : null
  }
  function startle(origin: T.Vector3) {
    for (const animals of plots.values())
      for (const a of animals) if (origin.distanceToSquared(a.p) < 110 ** 2) a.brain.shot(0)
  }
  // Standalone ray API. Bound the ray at the first world obstruction.
  function hit(ray: T.Ray, damage: number, maxDistance = 160) {
    const result = trace(ray, maxDistance)
    startle(ray.origin)
    result?.victim.brain.shot(Math.max(0, damage))
    return result?.distance ?? null
  }

  // On foot, each ray is tested before physics decides which surface was first.
  // Startle on misses too, but apply damage only to a confirmed wildlife impact.
  const shot = new T.Ray()
  const candidates = new WeakMap<T.Vector3, Animal>()
  const target = {
    id: 'wildlife',
    test(origin: T.Vector3, direction: T.Vector3, range: number) {
      const result = trace(shot.set(origin, direction), range)
      // onFoot emits the same direction object per pellet. Retain the pre-reaction
      // match, since a startled bear can drop from standing to all fours.
      if (result) candidates.set(direction, result.victim)
      else candidates.delete(direction)
      startle(origin)
      return result?.distance ?? null
    },
    sight,
    locate,
  }
  // The middle of an animal's body, as the shot spheres place it.
  function chest(a: Animal, out: T.Vector3) {
    const h = stature[a.brain.species] * a.scale,
      rise = a.brain.rise,
      z = -rise * 0.32
    out.set(a.p.x + Math.sin(a.yaw) * z, a.p.y + (a.flight ? 0 : h * (0.64 + rise * 0.41)), a.p.z + Math.cos(a.yaw) * z)
    return h * 0.39
  }
  const seen = new T.Vector3()
  // Every animal within range, for aim assist and the binoculars. The key stays valid while the
  // animal is loaded; `locate` follows it.
  function sight(origin: T.Vector3, range: number, visit: (key: object, point: T.Vector3, radius: number, alive: boolean) => void) {
    for (const animals of plots.values())
      for (const a of animals) {
        if (a.p.distanceToSquared(origin) > range * range) continue
        const radius = chest(a, seen)
        visit(a, seen, radius, a.brain.hp > 0)
      }
  }
  function locate(key: object, out: T.Vector3) {
    for (const animals of plots.values())
      if (animals.includes(key as Animal)) {
        chest(key as Animal, out)
        return true
      }
    return false
  }
  function onHit(h: { target?: string; direction: T.Vector3; damage: number }) {
    const candidate = candidates.get(h.direction)
    candidates.delete(h.direction)
    if (h.target === target.id) candidate?.brain.shot(Math.max(0, h.damage))
  }
  return {
    update,
    // Include living animals behind the camera, independently of visual LOD.
    nearestDanger(origin: T.Vector3, range: number): Readonly<T.Vector3> | undefined {
      let nearest = range * range, result: T.Vector3 | undefined
      for (const animals of plots.values())
        for (const { brain, p } of animals) {
          if (!brain.hp || (brain.species !== 'bear' && brain.species !== 'moose')) continue
          const d = origin.distanceToSquared(p)
          if (d <= nearest) {
            nearest = d
            result = p
          }
        }
      return result
    },
    hit,
    target,
    onHit,
    /** Damage points for this update only. Consume once, after update. */
    get threat() {
      return threat
    },
    dispose() {
      worker?.terminate()
      root.removeFromParent()
      voices.stop()
      for (const model of models.values()) model.dispose()
      for (const group of batches.values()) group.dispose()
      for (const group of feathered.values()) group.dispose()
      plots.clear()
    },
  }
}
