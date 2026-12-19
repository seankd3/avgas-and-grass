// The handheld multimeter: a yellow 1990s field meter held low in the right hand, its red and black
// probe leads out of the top, and a reflective LCD that reads whatever part the probes are on.
// The readings are physical (src/build/machines.ts → the engineering probe); the meter is the only
// place they appear.

import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type { Reading } from './machines'

const W = 256, H = 168

function fmt(v: number | undefined, unit: string, digits = 1) {
  if (v === undefined || !Number.isFinite(v)) return '----' + unit
  const a = Math.abs(v)
  const d = a >= 1000 ? 0 : a >= 100 ? Math.min(digits, 0) : digits
  return (a >= 10000 ? (v / 1000).toFixed(1) + 'k' : v.toFixed(d)) + unit
}

/** The lines the LCD shows for a reading (also used by the dev API). */
export function lcd(r: Reading | null): string[] {
  if (!r) return ['PROBE', '-- -- --']
  const lines = [r.name.length > 22 ? r.name.slice(0, 21) + '…' : r.name]
  if (r.voltageV !== undefined) lines.push(`${fmt(r.voltageV, ' V', 2)}  ${fmt(r.currentA, ' A', 1)}`)
  if (r.powerW !== undefined || r.rpm !== undefined) lines.push(`${fmt(r.powerW, ' W', 0)}  ${fmt(r.rpm, ' rpm', 0)}`)
  lines.push(`${fmt(r.temperatureC, '°C', 1)}  heat ${fmt(r.heatW ?? 0, ' W', 0)}`)
  lines.push(`SF ${Number.isFinite(r.safetyFactor) ? (r.safetyFactor > 99 ? '>99' : r.safetyFactor.toFixed(2)) : '∞'}` +
    (r.fuelL !== undefined ? `  fuel ${r.fuelL.toFixed(2)} L` : r.fuelKg !== undefined ? `  wood ${r.fuelKg.toFixed(1)} kg` : r.stateOfCharge !== undefined ? `  SOC ${Math.round(r.stateOfCharge * 100)}%` : ''))
  if (r.failure) lines.push('! ' + r.failure)
  return lines
}

export function createMeter() {
  const rig = new T.Group()
  rig.name = 'multimeter'
  rig.visible = false
  rig.matrixWorldAutoUpdate = false
  rig.raycast = () => {}
  const body = new T.Group()
  rig.add(body)
  const casing = new T.MeshStandardMaterial({ color: 0xd9a514, roughness: 0.55 })
  const rubber = new T.MeshStandardMaterial({ color: 0x1f1f1d, roughness: 0.9 })
  const red = new T.MeshStandardMaterial({ color: 0x9e1b14, roughness: 0.5 })
  const black = new T.MeshStandardMaterial({ color: 0x151515, roughness: 0.5 })
  const steel = new T.MeshStandardMaterial({ color: 0xc9ccd0, roughness: 0.28, metalness: 1 })
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const screen = new T.CanvasTexture(canvas)
  screen.colorSpace = T.SRGBColorSpace
  screen.anisotropy = 4
  // A reflective twisted-nematic LCD: grey-green, lit only by the light that falls on it.
  const glass = new T.MeshStandardMaterial({ map: screen, roughness: 0.35, metalness: 0, emissive: 0x6f7a62, emissiveMap: screen, emissiveIntensity: 0.18 })
  const geos: T.BufferGeometry[] = []
  const add = (g: T.BufferGeometry, m: T.Material, x: number, y: number, z: number) => {
    geos.push(g)
    const mesh = new T.Mesh(g, m)
    mesh.position.set(x, y, z)
    body.add(mesh)
    return mesh
  }
  add(new RoundedBoxGeometry(0.082, 0.158, 0.034, 3, 0.008), casing, 0, 0, 0)
  add(new RoundedBoxGeometry(0.09, 0.166, 0.028, 3, 0.01), rubber, 0, 0, -0.004)
  add(new T.PlaneGeometry(0.064, 0.042), glass, 0, 0.042, 0.0172)
  const dial = add(new T.CylinderGeometry(0.019, 0.019, 0.006, 24), rubber, 0, -0.022, 0.018)
  dial.rotation.x = Math.PI / 2
  // Each lead carries its probe on its own axis: the tapered grip on the lead's end, the steel needle
  // on the grip's, so they stay joined however the lead is splayed.
  const child = (parent: T.Object3D, g: T.BufferGeometry, m: T.Material, y: number) => {
    geos.push(g)
    const mesh = new T.Mesh(g, m)
    mesh.position.y = y
    parent.add(mesh)
    return mesh
  }
  for (const [m, x] of [[red, 0.016], [black, -0.016]] as const) {
    const lead = add(new T.CylinderGeometry(0.0022, 0.0022, 0.12, 8), m, x, 0.13, 0.004)
    lead.rotation.z = x > 0 ? -0.25 : 0.25
    const tip = child(lead, new T.CylinderGeometry(0.0009, 0.0035, 0.05, 8), m, 0.06 + 0.025)
    child(tip, new T.CylinderGeometry(0.00045, 0.0006, 0.016, 6), steel, 0.025 + 0.008)
  }
  // Held low in the right hand, tilted up toward the eye.
  body.position.set(0.15, -0.16, -0.34)
  body.rotation.set(0.62, -0.32, 0.08)

  let shown = ''
  function draw(lines: string[]) {
    const key = lines.join('\n')
    if (key === shown) return
    shown = key
    ctx.fillStyle = '#9da890'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#1d231a'
    ctx.textBaseline = 'top'
    lines.forEach((l, i) => {
      const warn = l.startsWith('! ')
      ctx.font = i === 0 ? '600 19px "IBM Plex Mono", monospace' : warn ? '600 17px "IBM Plex Mono", monospace' : '600 23px "IBM Plex Mono", monospace'
      ctx.fillStyle = warn ? '#5a120c' : '#1d231a'
      ctx.fillText(l, 9, 8 + i * (i === 0 ? 24 : 27), W - 16)
    })
    screen.needsUpdate = true
  }
  draw(lcd(null))

  return {
    rig,
    /** Follow the camera and show a reading (null: the probes are on nothing). */
    update(camera: T.Camera, show: boolean, reading: Reading | null) {
      rig.visible = show
      rig.matrixWorldAutoUpdate = show
      if (!show) return
      rig.position.copy(camera.position)
      rig.quaternion.copy(camera.quaternion)
      rig.updateMatrixWorld(true)
      draw(lcd(reading))
    },
    dispose() {
      rig.removeFromParent()
      for (const g of geos) g.dispose()
      for (const m of [casing, rubber, red, black, steel, glass]) m.dispose()
      screen.dispose()
    },
  }
}
