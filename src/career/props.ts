// Physical things the career puts in the world: loads waiting on the pad, people, search sites,
// a strip lit by flare pots and headlights, a fish camp, and fuel stands. This is also the built-in
// cargo handler used until the on-foot system takes over carrying and stowing.
import * as T from 'three'
import { bake } from '../shapes'
import { tag } from './paper'
import type { Cargo } from './model'
import type { Job } from './missions'
import { beside, type Place } from './places'
import { mix, rng } from './rng'

export type Altitude = (x: number, z: number) => number
export interface Target {
  object: T.Object3D
  kind: 'slip' | 'cargo' | 'door' | 'fuel' | 'squawk' | 'catalog' | 'rest' | 'tray' | 'logbook' | 'cash'
  id: string
  reach: number
}
// The narrow interface the career uses for physical cargo. The on-foot team can supply its own;
// it reports moves back with career.notify({ type: 'cargo-loaded' | 'cargo-unloaded', ... }).
export interface CargoPort {
  spawn(c: Cargo, to: string, serial: number): void
  move(c: Cargo): void
  remove(id: string): void
  targets(): Target[]
  update(dt: number, s: { eye?: T.Vector3 }): { id: string; x: number; z: number }[] // walkers' new positions
  dispose(): void
}

const materials = new Map<string, T.MeshStandardMaterial>()
export function paint(color: number, roughness = 0.8, emissive = 0) {
  const key = color + ':' + roughness + ':' + emissive
  if (!materials.has(key))
    materials.set(key, new T.MeshStandardMaterial({ color, roughness, emissive: emissive ? color : 0, emissiveIntensity: emissive }))
  return materials.get(key)!
}
export function block(parent: T.Object3D, m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
  const o = new T.Mesh(new T.BoxGeometry(w, h, d), m)
  o.position.set(x, y, z)
  o.castShadow = o.receiveShadow = true
  parent.add(o)
  return o
}
export function cylinder(parent: T.Object3D, m: T.Material, x: number, y: number, z: number, r: number, h: number, sides = 14) {
  const o = new T.Mesh(new T.CylinderGeometry(r, r, h, sides), m)
  o.position.set(x, y, z)
  o.castShadow = o.receiveShadow = true
  parent.add(o)
  return o
}
export function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas')
  el.width = w
  el.height = h
  const c = el.getContext('2d')!
  draw(c)
  const map = new T.CanvasTexture(el)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return map
}
export function release(root: T.Object3D) {
  root.traverse((o) => {
    const m = o as T.Mesh
    if (!m.isMesh && !(o as T.Sprite).isSprite) return
    m.geometry?.dispose()
    for (const mat of [m.material].flat()) {
      if (!mat || [...materials.values()].includes(mat as T.MeshStandardMaterial)) continue
      for (const v of Object.values(mat)) if (v instanceof T.Texture) v.dispose()
      mat.dispose()
    }
  })
  root.removeFromParent()
}

// A standing person in work clothes; plaid colour varies by name.
export function figure(seed: number, seated = false) {
  const r = rng(seed)
  const g = new T.Group()
  const jeans = paint(0x2d3646, 0.95),
    boots = paint(0x3a2a1c, 0.9),
    skin = paint([0xd9a982, 0xb98361, 0x8d5a3b][Math.floor(r() * 3)], 0.7)
  const coat = paint([0x8f2a22, 0x2f5a35, 0x5a4a2e, 0x2b4c7a, 0xb8621c][Math.floor(r() * 5)], 0.95)
  const cap = paint([0x1d2a1d, 0xc4501b, 0x30302e][Math.floor(r() * 3)], 0.9)
  const lift = seated ? -0.45 : 0
  for (const s of [-1, 1]) {
    if (seated) block(g, jeans, s * 0.1, 0.48, -0.22, 0.14, 0.14, 0.5)
    else block(g, jeans, s * 0.1, 0.45, 0, 0.14, 0.86, 0.16)
    block(g, boots, s * 0.1, 0.06, seated ? -0.45 : 0.03, 0.15, 0.12, 0.26)
    const arm = block(g, coat, s * 0.27, 1.22 + lift, 0, 0.11, 0.6, 0.13)
    arm.rotation.z = s * 0.08
  }
  block(g, coat, 0, 1.22 + lift, 0, 0.44, 0.66, 0.26)
  const head = new T.Mesh(new T.SphereGeometry(0.115, 14, 10), skin)
  head.position.set(0, 1.68 + lift, 0)
  head.castShadow = true
  g.add(head)
  cylinder(g, cap, 0, 1.78 + lift, 0, 0.12, 0.08)
  block(g, cap, 0, 1.75 + lift, -0.12, 0.2, 0.02, 0.12)
  return g
}

function cargoMesh(c: Cargo, to: string, serial: number) {
  const s = c.spec
  const g = new T.Group()
  const side = Math.cbrt(Math.max(0.01, s.m3))
  const label = (w: number, h: number, x: number, y: number, z: number, ry: number) => {
    const map = canvasTexture(256, 128, (ctx) => tag(ctx, s.label, s.kg, to, serial))
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshStandardMaterial({ map, roughness: 0.9, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.12 }))
    m.position.set(x, y, z)
    m.rotation.y = ry
    g.add(m)
  }
  switch (s.kind) {
    case 'passenger':
      g.add(figure(mix(s.name ?? s.id)))
      break
    case 'sack': {
      const m = new T.Mesh(new T.SphereGeometry(1, 14, 10), paint(s.label === 'US Mail' ? 0x8a8a6a : 0x9c8a5e, 1))
      m.scale.set(0.26, 0.38 * side * 2.2, 0.22)
      m.position.y = m.scale.y
      m.castShadow = true
      g.add(m)
      label(0.24, 0.12, 0, m.scale.y, 0.225, 0)
      break
    }
    case 'can':
      block(g, paint(0xb3261e, 0.5), 0, 0.23, 0, 0.17, 0.46, 0.35)
      cylinder(g, paint(0x777777, 0.4), 0.0, 0.5, -0.12, 0.03, 0.06)
      break
    case 'drum':
      cylinder(g, paint(0x2d4a52, 0.6), 0, 0.42, 0, 0.29, 0.84, 18)
      break
    case 'bottle':
      cylinder(g, paint(s.label.includes('oxygen') ? 0x2f6b3a : 0xd8d8d0, 0.4), 0, 0.3, 0, 0.12, 0.6)
      cylinder(g, paint(0x888888, 0.3), 0, 0.64, 0, 0.04, 0.08)
      break
    case 'cooler':
      block(g, paint(0xf0f0ea, 0.5), 0, 0.17, 0, 0.55, 0.34, 0.36)
      block(g, paint(s.fragile ? 0xb3261e : 0x2a5fa8, 0.5), 0, 0.36, 0, 0.57, 0.05, 0.38)
      label(0.26, 0.13, 0, 0.18, 0.181, 0)
      break
    case 'duffel': {
      const m = new T.Mesh(new T.CapsuleGeometry(0.17, 0.55, 6, 12), paint(0x4a5530, 1))
      m.rotation.z = Math.PI / 2
      m.position.y = 0.17
      m.castShadow = true
      g.add(m)
      break
    }
    case 'rifle':
    case 'rods':
      block(g, paint(s.kind === 'rifle' ? 0x2a2a2a : 0x6a5a3a, 0.6), 0, 0.06, 0, 1.2, 0.1, 0.22)
      break
    case 'lumber':
      for (let i = 0; i < 6; i++) block(g, paint(0xcfb07a, 0.9), (i % 3) * 0.15 - 0.15, 0.03 + Math.floor(i / 3) * 0.05, 0, 0.14, 0.04, 1.83)
      break
    case 'stove':
      cylinder(g, paint(0x222222, 0.7), 0, 0.3, 0, 0.27, 0.75, 16).rotation.z = Math.PI / 2
      break
    case 'meat': {
      const m = new T.Mesh(new T.SphereGeometry(1, 12, 9), paint(0xe8e2d0, 1))
      m.scale.set(0.3, 0.42, 0.26)
      m.position.y = 0.42
      m.castShadow = true
      g.add(m)
      break
    }
    default: {
      const crate = s.kind === 'crate'
      const w = side * 1.25,
        h = side * 0.85,
        d = side * 0.95
      block(g, paint(crate ? 0xb08a55 : 0xa47b4c, crate ? 0.85 : 0.95), 0, h / 2, 0, w, h, d)
      if (crate) for (const y of [0.15, 0.85]) block(g, paint(0x8a6a3e, 0.9), 0, h * y, 0, w + 0.01, 0.04, d + 0.01)
      label(Math.min(0.26, w * 0.8), Math.min(0.13, h * 0.5), 0, h * 0.55, d / 2 + 0.006, 0)
    }
  }
  return g
}

// Built-in cargo: props sit where the career says; following passengers walk after the player.
export function builtinCargo(scene: T.Scene, altitude: Altitude): CargoPort {
  const root = new T.Group()
  root.name = 'career-cargo'
  scene.add(root)
  const items = new Map<string, { group: T.Group; cargo: Cargo; leaving: number }>()
  const place = (g: T.Group, c: Cargo) => {
    g.position.set(c.x, Math.max(0, altitude(c.x, c.z)), c.z)
    g.visible = c.at !== 'aboard' && c.at !== 'waiting' && c.at !== 'lost'
  }
  return {
    spawn(c, to, serial) {
      const had = items.get(c.spec.id)
      if (had) {
        had.leaving = 0
        return this.move(c)
      }
      const group = cargoMesh(c, to, serial)
      group.rotation.y = (mix(c.spec.id) % 628) / 100
      root.add(group)
      items.set(c.spec.id, { group, cargo: c, leaving: 0 })
      place(group, c)
    },
    move(c) {
      const it = items.get(c.spec.id)
      if (!it) return
      it.cargo = c
      place(it.group, c)
    },
    remove(id) {
      const it = items.get(id)
      if (!it) return
      // People walk off; freight is collected.
      if (it.cargo.spec.passenger && it.group.visible) it.leaving = 0.001
      else {
        release(it.group)
        items.delete(id)
      }
    },
    targets() {
      return [...items.values()]
        .filter((i) => i.group.visible && !i.leaving && i.cargo.at !== 'delivered')
        .map((i) => ({ object: i.group, kind: 'cargo' as const, id: i.cargo.spec.id, reach: i.cargo.spec.passenger ? 3 : 2.6 }))
    },
    update(dt, s) {
      const moved: { id: string; x: number; z: number }[] = []
      for (const [id, it] of items) {
        const g = it.group
        if (it.leaving || (it.cargo.at === 'delivered' && it.cargo.spec.passenger)) {
          it.leaving += dt
          g.position.x += Math.sin(g.rotation.y) * 1.3 * dt
          g.position.z += Math.cos(g.rotation.y) * 1.3 * dt
          g.position.y = Math.max(0, altitude(g.position.x, g.position.z))
          if (it.leaving > 9) {
            release(g)
            items.delete(id)
          }
          continue
        }
        if (it.cargo.at !== 'following' || !s.eye) continue
        const dx = s.eye.x - g.position.x,
          dz = s.eye.z - g.position.z
        const d = Math.hypot(dx, dz)
        g.rotation.y = Math.atan2(dx, dz)
        if (d > 1.8) {
          const step = Math.min(d - 1.8, (d > 8 ? 2.6 : 1.4) * dt)
          g.position.x += (dx / d) * step
          g.position.z += (dz / d) * step
          g.position.y = Math.max(0, altitude(g.position.x, g.position.z))
          moved.push({ id, x: g.position.x, z: g.position.z })
        }
      }
      return moved
    },
    dispose() {
      release(root)
      items.clear()
    },
  }
}

// Soft grey smoke rising from a fire, visible for miles from the air.
export function smoke(parent: T.Object3D, x: number, y: number, z: number, scale = 1) {
  const map = canvasTexture(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 2, 32, 32, 31)
    g.addColorStop(0, 'rgba(235,235,235,0.9)')
    g.addColorStop(1, 'rgba(235,235,235,0)')
    c.fillStyle = g
    c.fillRect(0, 0, 64, 64)
  })
  const puffs: T.Sprite[] = []
  for (let i = 0; i < 26; i++) {
    const s = new T.Sprite(new T.SpriteMaterial({ map, color: 0xb9bcbe, transparent: true, depthWrite: false, opacity: 0.5 }))
    s.userData.age = (i / 26) * 30
    parent.add(s)
    puffs.push(s)
  }
  return (dt: number) => {
    for (const s of puffs) {
      const a = (s.userData.age = (s.userData.age + dt) % 30)
      s.position.set(x + a * 0.9 * scale, y + a * 1.6 * scale, z + Math.sin(a * 0.4) * 0.8)
      const size = (1.2 + a * 0.45) * scale
      s.scale.set(size, size, 1)
      ;(s.material as T.SpriteMaterial).opacity = 0.55 * (1 - a / 30)
    }
  }
}

function glow(parent: T.Object3D, color: number, x: number, y: number, z: number, size: number) {
  const map = canvasTexture(64, 64, (c) => {
    const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.25, 'rgba(255,255,255,0.5)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    c.fillStyle = g
    c.fillRect(0, 0, 64, 64)
  })
  const s = new T.Sprite(new T.SpriteMaterial({ map, color, transparent: true, depthWrite: false, blending: T.AdditiveBlending }))
  s.position.set(x, y, z)
  s.scale.set(size, size, 1)
  parent.add(s)
  return s
}

// The search site: a camp with smoke and an orange tarp, or an upturned Cub with its pilot.
export function site(scene: T.Scene, job: Job, altitude: Altitude) {
  const s = job.search!
  const g = new T.Group()
  g.position.set(s.x, Math.max(0, altitude(s.x, s.z)), s.z)
  scene.add(g)
  const people: T.Object3D[] = []
  let puff: ((dt: number) => void) | undefined
  if (s.what === 'hunters') {
    const tarp = new T.Mesh(new T.PlaneGeometry(3.6, 2.8), paint(0xff5a12, 0.8, 0.25))
    tarp.rotation.x = -Math.PI / 2
    tarp.position.set(4, 0.04, 2)
    g.add(tarp)
    const tent = new T.Mesh(new T.SphereGeometry(1.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), paint(0x3d6b3a, 0.9))
    tent.scale.y = 0.85
    tent.position.set(-3, 0, -1)
    tent.castShadow = true
    g.add(tent)
    for (let i = 0; i < 5; i++) cylinder(g, paint(0x4a3826, 0.9), Math.cos(i) * 0.3, 0.08, Math.sin(i) * 0.3, 0.05, 0.7).rotation.z = 1.3
    glow(g, 0xff8a2a, 0, 0.25, 0, 1.4)
    puff = smoke(g, 0, 0.6, 0, 1.6)
    for (let i = 0; i < 2; i++) {
      const f = figure(mix(job.id, i), i === 0)
      f.position.set(1.5 * Math.cos(i * 2.1), 0, 1.5 * Math.sin(i * 2.1))
      g.add(f)
      people.push(f)
    }
  } else {
    const yellow = paint(0xe8b51c, 0.6),
      dark = paint(0x2a2a2a, 0.7)
    const wreck = new T.Group()
    wreck.rotation.set(0.12, 0.7, Math.PI * 0.94)
    wreck.position.y = 0.9
    g.add(wreck)
    block(wreck, yellow, 0, 0, 0, 0.75, 0.85, 4.8)
    block(wreck, yellow, 0, 0.55, -0.6, 9.5, 0.12, 1.6).rotation.z = 0.08
    block(wreck, yellow, 0, 0.3, 2.6, 2.4, 0.06, 0.7)
    block(wreck, dark, 0, -0.2, -2.6, 0.12, 1.6, 0.08).rotation.z = 0.6
    block(g, yellow, 5, 0.1, 3, 3.4, 0.1, 1.5).rotation.y = 0.4 // torn-off wing panel
    const f = figure(mix(job.id), true)
    f.position.set(2.5, 0, -1.5)
    g.add(f)
    people.push(f)
  }
  return {
    update(dt: number) {
      puff?.(dt)
    },
    found() {
      for (const p of people) p.visible = false
    },
    dispose() {
      release(g)
    },
  }
}

// Flare pots down both edges of a strip and two pickup trucks with headlights at the ends.
export function flares(scene: T.Scene, p: Place, altitude: Altitude) {
  const g = new T.Group()
  scene.add(g)
  const pot = paint(0x1a1a1a, 0.9)
  for (const side of [-1, 1])
    for (let i = 0; i <= 6; i++) {
      const along = (i / 6 - 0.5) * p.length * 0.92
      const { x, z } = beside(p, side < 0 ? -p.width - 1.5 : 1.5, along)
      const y = Math.max(0, altitude(x, z))
      cylinder(g, pot, x, y + 0.15, z, 0.14, 0.3)
      glow(g, 0xff9a3a, x, y + 0.55, z, 2.6)
      glow(g, 0xffd27a, x, y + 0.45, z, 0.7)
    }
  for (const end of [-1, 1]) {
    const { x, z } = beside(p, -p.width / 2 - 8, end * (p.length / 2 + 6))
    const y = Math.max(0, altitude(x, z))
    const truck = new T.Group()
    truck.position.set(x, y, z)
    truck.rotation.y = p.heading + (end > 0 ? 0 : Math.PI) + 0.5
    g.add(truck)
    block(truck, paint(0x5a2a22, 0.6), 0, 0.85, 0, 1.9, 0.8, 5)
    block(truck, paint(0x222a2e, 0.5), 0, 1.6, 0.5, 1.8, 0.7, 1.7)
    for (const s of [-0.65, 0.65]) glow(truck, 0xfff3d2, s, 0.95, -2.55, 3.2)
  }
  return { update() {}, dispose: () => release(g) }
}

// A fish camp on the bar: wall tent, drying racks red with salmon, a skiff, a smoky fire.
export function camp(scene: T.Scene, p: Place, altitude: Altitude) {
  const g = new T.Group()
  const { x, z } = beside(p, 10, p.length * 0.25)
  g.position.set(x, Math.max(0, altitude(x, z)), z)
  g.rotation.y = p.heading
  scene.add(g)
  const canvas = paint(0xe8e2cc, 0.95)
  block(g, canvas, 0, 0.8, 0, 3, 1.6, 4)
  for (const s of [-1, 1]) block(g, canvas, s * 0.8, 1.85, 0, 1.8, 0.06, 4.1).rotation.z = s * -0.6
  const pole = paint(0x6e5a40, 0.9)
  for (let i = 0; i < 3; i++) {
    cylinder(g, pole, 4 + i * 1.6, 1.0, -2, 0.04, 2)
    cylinder(g, pole, 4 + i * 1.6, 1.0, 2, 0.04, 2)
    const bar = cylinder(g, pole, 4 + i * 1.6, 1.9, 0, 0.035, 4)
    bar.rotation.x = Math.PI / 2
    for (let j = 0; j < 9; j++) block(g, paint(0xb8402a, 0.7), 4 + i * 1.6, 1.55, -1.7 + j * 0.42, 0.05, 0.6, 0.12)
  }
  block(g, paint(0x8e9ea8, 0.5), -4, 0.25, 6, 1.4, 0.5, 5.2)
  const kid = figure(mix(p.id, 'camp'))
  kid.position.set(2, 0, 3)
  g.add(kid)
  const puff = smoke(g, 1, 0.4, -4, 1.2)
  glow(g, 0xff8a2a, 1, 0.2, -4, 1.2)
  return { update: (dt: number) => puff(dt), dispose: () => release(g) }
}

// A fuel drum on a stand with a hand pump and the price chalked on a board.
export function fuelStand(parent: T.Object3D, price: number, altitude: Altitude, spot: { x: number; z: number }) {
  const g = new T.Group()
  g.position.set(spot.x, Math.max(0, altitude(spot.x, spot.z)), spot.z)
  parent.add(g)
  const frame = new T.Group()
  g.add(frame)
  const wood = paint(0x6e5236, 0.9)
  for (const sx of [-0.4, 0.4]) for (const sz of [-0.5, 0.5]) block(frame, wood, sx, 0.35, sz, 0.08, 0.7, 0.08)
  block(frame, wood, 0, 0.72, 0, 0.95, 0.06, 1.15)
  const drum = cylinder(frame, paint(0xb3261e, 0.55), 0, 1.05, 0, 0.29, 0.9, 18)
  drum.rotation.x = Math.PI / 2
  cylinder(frame, paint(0x777770, 0.35), 0, 1.45, 0.3, 0.03, 0.5)
  block(frame, paint(0x777770, 0.35), 0.12, 1.66, 0.3, 0.3, 0.03, 0.03)
  bake(frame)
  const map = canvasTexture(256, 160, (c) => {
    c.fillStyle = '#20251f'
    c.fillRect(0, 0, 256, 160)
    c.fillStyle = '#efe9d8'
    c.font = "bold 40px 'Segoe Print', 'Comic Neue', cursive"
    c.fillText('AVGAS', 22, 62)
    c.font = "bold 46px 'Segoe Print', 'Comic Neue', cursive"
    c.fillText('$' + price.toFixed(2) + '/L', 18, 130)
  })
  const sign = new T.Mesh(new T.PlaneGeometry(0.6, 0.38), new T.MeshStandardMaterial({ map, roughness: 0.95 }))
  sign.position.set(0.5, 1.15, 0)
  sign.rotation.y = Math.PI / 2
  g.add(sign)
  g.updateMatrixWorld(true)
  g.traverse((o) => {
    o.matrixAutoUpdate = false
    o.matrixWorldAutoUpdate = false
  })
  return g
}
