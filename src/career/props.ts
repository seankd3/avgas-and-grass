// Freight, fuel stands and drifting smoke shared with the campfire.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { bake, mesh, rod } from '../shapes'
import { barrel, enamel, lid, turned } from '../places/hardware'
import { tag } from './paper'
import type { Cargo } from './model'
import { Plume, puffLife, type Wind } from './smoke'

export type Altitude = (x: number, z: number) => number
export interface Target {
  object: T.Object3D
  kind: 'slip' | 'fuel' | 'squawk' | 'catalog' | 'leaf' | 'rest' | 'tray' | 'logbook' | 'cash'
  id: string
  reach: number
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
    if (m instanceof T.InstancedMesh) m.dispose()
    m.geometry?.dispose()
    for (const mat of [m.material].flat()) {
      if (!mat || [...materials.values()].includes(mat as T.MeshStandardMaterial)) continue
      for (const v of Object.values(mat)) if (v instanceof T.Texture) v.dispose()
      mat.dispose()
    }
  })
  root.removeFromParent()
}

// A load as it sits on the ground: origin at the bottom centre, a paper tag on the front.
export function cargoMesh(c: Cargo, to: string, serial: number) {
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
    case 'sack': {
      const m = new T.Mesh(new T.SphereGeometry(1, 14, 10), paint(s.label === 'US Mail' ? 0x8a8a6a : 0x9c8a5e, 1))
      m.scale.set(0.26, 0.38 * side * 2.2, 0.22)
      m.position.y = m.scale.y
      m.castShadow = true
      g.add(m)
      label(0.24, 0.12, 0, m.scale.y, 0.225, 0)
      break
    }
    case 'can': {
      const red = paint(0xb3261e, 0.5), cap = paint(0x777777, 0.4)
      mesh(g, new RoundedBoxGeometry(0.17, 0.46, 0.35, 1, 0.023), red, 0, 0.23, 0)
      for (const k of [-1, 1]) {
        const x = k * 0.081
        for (const j of [-1, 1])
          rod(g, red, [x, 0.075, j * 0.12], [x, 0.379, -j * 0.12], 0.011, 0.011, 7)
        rod(g, red, [0, 0.44, 0.036 + k * 0.1], [0, 0.512, 0.036 + k * 0.08], 0.014)
      }
      rod(g, red, [0, 0.512, -0.044], [0, 0.512, 0.116], 0.014)
      cylinder(g, cap, 0, 0.477, -0.12, 0.03, 0.048)
      cylinder(g, cap, 0, 0.507, -0.12, 0.038, 0.015)
      block(g, cap, 0, 0.52, -0.12, 0.012, 0.015, 0.07)
      bake(g)
      break
    }
    case 'drum': {
      const load = fuelBarrel(true)
      load.scale.y = 0.94
      g.add(load)
      break
    }
    case 'bottle': {
      const body = paint(s.label.includes('oxygen') ? 0x2f6b3a : 0xd8d8d0, 0.4)
      mesh(g, turned([[0, 0], [0.117, 0], [0.12, 0.022], [0.117, 0.045], [0.117, 0.501],
        [0.11, 0.54], [0.086, 0.567], [0.043, 0.583], [0.043, 0.61], [0, 0.61]], 18), body)
      const cap = paint(0x888888, 0.3)
      cylinder(g, cap, 0, 0.637, 0, 0.036, 0.075, 8)
      cylinder(g, cap, 0, 0.668, 0, 0.045, 0.016)
      bake(g)
      break
    }
    case 'cooler': {
      const lid = paint(s.fragile ? 0xb3261e : 0x2a5fa8, 0.5)
      mesh(g, new RoundedBoxGeometry(0.55, 0.34, 0.36, 1, 0.016), paint(0xf0f0ea, 0.5), 0, 0.17, 0)
      mesh(g, new RoundedBoxGeometry(0.57, 0.05, 0.38, 1, 0.012), lid, 0, 0.36, 0)
      for (const k of [-1, 1]) {
        block(g, lid, k * 0.188, 0.31, 0.182, 0.036, 0.076, 0.01)
        rod(g, lid, [k * 0.282, 0.234, -0.076], [k * 0.282, 0.234, 0.076], 0.01)
        for (const j of [-1, 1]) block(g, lid, k * 0.276, 0.267, j * 0.074, 0.018, 0.079, 0.02)
      }
      bake(g)
      label(0.26, 0.13, 0, 0.18, 0.181, 0)
      break
    }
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
      const faces = paint(crate ? 0xb08a55 : 0xa47b4c, crate ? 0.85 : 0.95)
      if (crate) {
        const rail = paint(0x8a6a3e, 0.9), nail = paint(0x423c34, 0.48)
        for (let i = 0; i < 4; i++) block(g, faces, 0, h * (i + 0.5) / 4, 0, w, h / 4 - 0.002, d)
        for (const k of [-1, 1]) {
          const x = k * (w / 2 - 0.025)
          block(g, rail, x, h / 2, 0, 0.04, h, d + 0.01)
          for (const j of [-1, 1]) {
            const y = h * (0.5 + 0.35 * j)
            block(g, rail, 0, y, k * (d / 2 + 0.003), w + 0.01, 0.04, 0.01)
            rod(g, nail, [x, y, d / 2], [x, y, d / 2 + 0.01], 0.005, 0.005, 7)
          }
        }
        bake(g)
      } else mesh(g, new RoundedBoxGeometry(w, h, d, 1, 0.006), faces, 0, h / 2, 0)
      label(Math.min(0.26, w * 0.8), Math.min(0.13, h * 0.5), 0, h * 0.55, d / 2 + 0.006, 0)
    }
  }
  return g
}

// Soft grey smoke rising from a fire, visible for miles from the air and leaning with the wind.
// x, y, z is the fire inside `parent`, which may be turned.
export function smoke(parent: T.Object3D, x: number, y: number, z: number, scale: number, wind: Wind) {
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
    parent.add(s)
    puffs.push(s)
  }
  parent.updateWorldMatrix(true, false)
  const fire = parent.localToWorld(new T.Vector3(x, y, z))
  const turn = parent.getWorldQuaternion(new T.Quaternion()).invert()
  const plume = new Plume((out) => wind(fire.x, fire.y + 12, fire.z, out))
  const drift = new T.Vector3()
  /** `amount` thins the column, down to nothing at 0. */
  return (dt: number, amount = 1) => {
    plume.advance(dt)
    for (let i = 0; i < puffs.length; i++) {
      const s = puffs[i], a = (plume.time + (i / puffs.length) * puffLife) % puffLife
      plume.drift(a, drift)
      drift.y = 0
      drift.applyQuaternion(turn)
      s.position.set(x + drift.x, y + a * 1.6 * scale, z + drift.z + Math.sin(a * 0.4) * 0.8)
      const size = (1.2 + a * 0.45) * scale
      s.scale.set(size, size, 1)
      s.material.opacity = 0.55 * amount * (1 - a / puffLife)
      s.visible = amount > 0.01
    }
  }
}

// A stand or a loose load has its own lifetime, independent of the yard atlas.
function fuelBarrel(blue: boolean) {
  const root = new T.Group()
  const map = canvasTexture(640, 640, (c) => {
    enamel(c, blue)
    c.translate(0, 320)
    enamel(c, blue, true)
    c.fillStyle = '#736a59'
    c.fillRect(320, 0, 320, 320)
  })
  const m = new T.MeshStandardMaterial({ map, roughness: 0.5, bumpMap: map, bumpScale: 0.004 })
  function part(g: T.BufferGeometry, x: number, y: number, z: number, w: number, ox: number, oy: number) {
    const uv = g.attributes.uv
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, ox + 0.005 + (w - 0.01) * uv.getX(i), oy + 0.005 + 0.49 * uv.getY(i))
    return mesh(root, g, m, x, y, z)
  }
  part(barrel(17, 24), 0, 0, 0, 1, 0, 0.5)
  part(lid(), 0, 0, 0, 0.5, 0, 0)
  part(new T.CircleGeometry(0.282, 24).rotateX(Math.PI / 2), 0, 0.003, 0, 0.5, 0.5, 0)
  for (const k of [-1, 1]) {
    const r = k > 0 ? 0.042 : 0.027
    part(
      turned(
        [
          [r * 1.23, 0],
          [r, 0.012],
          [r, 0.023],
          [r * 0.65, 0.023],
          [r * 0.65, 0.015],
          [0, 0.015],
        ],
        12,
      ),
      k * 0.18,
      0.866,
      0,
      0.5,
      0.5,
      0,
    )
  }
  bake(root, true)
  return root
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
  const drum = fuelBarrel(false)
  drum.position.set(0, 1.05, -0.446)
  drum.rotation.x = Math.PI / 2
  g.add(drum)
  const iron = paint(0x777770, 0.35)
  for (const k of [-1, 1]) {
    block(frame, wood, k * 0.262, 0.789, 0, 0.098, 0.095, 0.95)
    block(frame, wood, k * 0.397, 0.34, 0, 0.062, 0.09, 1.12).rotation.x = k * 0.49
    block(frame, wood, 0.45, 0.971, k * 0.245, 0.052, 0.49, 0.062)
  }
  block(frame, wood, 0.47, 1.15, 0, 0.052, 0.421, 0.642)
  cylinder(frame, iron, 0, 1.45, 0.3, 0.03, 0.5)
  cylinder(frame, iron, 0, 1.46, 0.3, 0.062, 0.177)
  for (const y of [1.371, 1.549]) cylinder(frame, iron, 0, y, 0.3, 0.07, 0.013)
  rod(frame, iron, [-0.065, 1.64, 0.3], [0.315, 1.738, 0.3], 0.017)
  rod(frame, wood, [0.19, 1.706, 0.3], [0.33, 1.742, 0.3], 0.029)
  const hose = new T.CatmullRomCurve3(
    [
      [0, 1.45, 0.3],
      [0.17, 1.48, 0.47],
      [0.288, 0.65, 0.65],
      [0, 0.36, 0.68],
      [-0.12, 1.14, 0.48],
    ].map((p) => new T.Vector3(...p)),
  )
  mesh(frame, new T.TubeGeometry(hose, 24, 0.021, 7), iron)
  bake(frame)
  const map = canvasTexture(256, 160, (c) => {
    c.fillStyle = '#20251f'
    c.fillRect(0, 0, 256, 160)
    c.strokeStyle = '#c4bda5'
    c.strokeRect(6, 6, 244, 148)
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
