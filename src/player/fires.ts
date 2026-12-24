import * as T from 'three'
import { burning, feed, lay, light, readCampfire, stepCampfire, tick, type Burning, type Campfire } from '../engineering/campfire'
import { altitude, random } from '../land'
import { rod } from '../shapes'
import { contact } from '../wilderness/water'
import type { Season } from '../wilderness/seasons'

// The fires the pilot has built: where they are, how they burn in the weather over them, the heat
// that reaches someone beside one, and the logs and stones. The flames, glow and smoke are drawn
// from `views` by whoever draws fire.
export type Air = { rain: number; windX: number; windZ: number }
export type FireView = Burning & { id: number; at: T.Vector3; wind: { x: number; z: number } }
export type SavedFire = { x: number; z: number; fire: Campfire }
type Fire = { fire: Campfire; view: FireView; group: T.Group; logs: T.Object3D[]; char: T.MeshStandardMaterial }

const most = 12 // fires kept; the oldest goes first
const pile = 14 // logs drawn on a full one
const fullKg = 12

export function fires(scene: T.Object3D, weather: (at: T.Vector3) => Air, season: () => Season) {
  const list: Fire[] = []
  const views: FireView[] = []
  const stone = new T.MeshStandardMaterial({ color: 0x77736b, roughness: 0.95, flatShading: true })
  const stoneShape = new T.IcosahedronGeometry(0.085, 1)
  const wood = new T.Color(0x6b4c33),
    coal = new T.Color(0x17130f)
  let serial = 0,
    lag = 0

  function build(x: number, z: number, fire: Campfire) {
    while (list.length >= most) remove(0)
    const water = contact(x, z, season())
    const y = water.ice ? water.bed : altitude(x, z)
    const group = new T.Group()
    group.name = 'campfire'
    group.position.set(x, y, z)
    const rng = random(Math.imul(Math.floor(x * 100), 3643) ^ Math.imul(Math.floor(z * 100), 12289))
    for (let i = 0; i < 9; i++) {
      const a = ((i + 0.3 * rng()) / 9) * 2 * Math.PI
      const o = new T.Mesh(stoneShape, stone)
      const ox = 0.42 * Math.cos(a),
        oz = 0.42 * Math.sin(a)
      o.position.set(ox, altitude(x + ox, z + oz) - altitude(x, z) + 0.02, oz)
      o.rotation.set(rng() * 6, rng() * 6, 0)
      o.scale.set(1, 0.75 + 0.3 * rng(), 0.9 + 0.4 * rng())
      o.castShadow = o.receiveShadow = true
      group.add(o)
    }
    // Limbs leaning together over the tinder, each layer on the last.
    const char = new T.MeshStandardMaterial({ color: wood, roughness: 0.92 })
    const logs = Array.from({ length: pile }, (_, i) => {
      const a = i * 2.4 + 0.4 * rng(),
        r = 0.27 + 0.06 * rng(),
        top = 0.16 + 0.022 * i
      return rod(group, char, [r * Math.cos(a), 0.03, r * Math.sin(a)], [-0.07 * Math.cos(a), top, -0.07 * Math.sin(a)], 0.024, 0.016, 7)
    })
    scene.add(group)
    const view: FireView = { id: ++serial, at: group.position, wind: { x: 0, z: 0 }, ...burning(fire) }
    list.push({ fire, view, group, logs, char })
    views.push(view)
    draw(list[list.length - 1])
    return view
  }
  function draw(f: Fire) {
    const shown = f.view.fuelKg > 0 ? Math.max(2, Math.ceil(pile * Math.min(1, f.view.fuelKg / fullKg))) : 0
    f.logs.forEach((o, i) => (o.visible = i < shown))
    if (f.view.lit) f.char.color.lerpColors(wood, coal, Math.min(1, 0.3 + f.view.flame))
  }
  function remove(i: number) {
    const [f] = list.splice(i, 1)
    views.splice(i, 1)
    f.group.removeFromParent()
    for (const o of f.logs) (o as T.Mesh).geometry.dispose()
    f.char.dispose()
  }
  const find = (id: number) => list.find((f) => f.view.id === id)

  return {
    views: views as readonly FireView[],
    /** A new fire laid on the ground, unlit. Returns why not, if not. */
    build(x: number, z: number, kg: number, wet: number): true | string {
      const water = contact(x, z, season())
      if (!water.ice && water.top > water.bed) return 'It won’t burn in water'
      build(x, z, lay(kg, wet))
      return true
    },
    feed(id: number, kg: number, wet: number) {
      const f = find(id)
      if (f) feed(f.fire, kg, wet)
    },
    light(id: number) {
      const f = find(id)
      if (f) light(f.fire)
    },
    lighting: (id: number) => (find(id)?.fire.match ?? 0) > 0,
    /** Radiant heat reaching a point from every fire, W/m², as src/build counts a stove's. */
    radiantAt(at: T.Vector3) {
      let q = 0
      for (const v of views) {
        if (!v.lit) continue
        const r = Math.max(0.8, v.at.distanceTo(at))
        if (r < 30) q += v.radiantW / (4 * Math.PI * r * r)
      }
      return Math.min(1500, q)
    },
    update(dt: number, eye: T.Vector3) {
      lag += dt
      const steps = Math.floor(lag / tick + 1e-6)
      lag -= steps * tick
      if (!steps) return
      for (let i = list.length - 1; i >= 0; i--) {
        const f = list[i]
        const air = weather(f.view.at)
        for (let k = 0; k < steps; k++) stepCampfire(f.fire, air)
        Object.assign(f.view, burning(f.fire, Math.hypot(air.windX, air.windZ)))
        f.view.wind.x = air.windX
        f.view.wind.z = air.windZ
        draw(f)
        // A ring of cold stones is left behind once the pilot has walked away from it.
        if (!f.view.fuelKg && eye.distanceTo(f.view.at) > 60) remove(i)
      }
    },
    snapshot: (): SavedFire[] => list.map((f) => ({ x: f.view.at.x, z: f.view.at.z, fire: { heaps: f.fire.heaps.map((h) => ({ ...h })), match: 0 } })),
    restore(saved: unknown) {
      while (list.length) remove(0)
      if (!Array.isArray(saved)) return
      for (const s of saved.slice(-most)) {
        const fire = readCampfire(s?.fire)
        if (fire && Number.isFinite(s.x) && Number.isFinite(s.z)) build(s.x, s.z, fire)
      }
    },
    clear() {
      while (list.length) remove(0)
    },
    dispose() {
      while (list.length) remove(0)
      stone.dispose()
      stoneShape.dispose()
    },
  }
}
