import * as T from 'three'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { random } from '../land'
import { hingeStations, jamb, leverBoss } from './door'
import { baseRelief, skinned } from './finish'
import type { Point } from './skin'

// One projection for both sides, the moving door and the full height of
// the turtledeck. Paint in metres so the belts follow the actual stringers.
const width = 2048, height = 576, ppm = 384, origin = 368, top = 400
export function skinUV([x, y, z]: Point): [...Point, number, number] {
  return [x, y, z, (origin + ppm * z) / width, (height - top + ppm * y) / height]
}

function markings(c: CanvasRenderingContext2D, s: number, ink: string) {
  // A continuous hand-painted flash across the door and aft longerons.
  c.fillStyle = ink
  c.fill(
    new Path2D(
      'M -.94 .184 L 1.98 .07 L 1.64 .18 L 4.36 .078 L 1.16 .247 L 1.49 .157 L -.94 .303 Z',
    ),
  )
  c.save()
  c.translate(1.99, 0.335)
  c.scale(-s, -1)
  c.rotate(s * 0.06)
  c.scale(0.0027, 0.0027)
  c.font = 'italic 900 98px sans-serif'
  c.textAlign = 'center'
  c.fillText('N72AK', 0, 0, 535)
  c.restore()
}

export function livery(m: Finishes, s: number, frames: number[][]) {
  const c = canvas(width, height),
    relief = baseRelief(m.linen, width / 2, height / 2),
    rng = random(s > 0 ? 784 : 785)
  c.fillStyle = '#fffdfa'
  c.fillRect(0, 0, width, height)
  // The linen data tile already stores height in R and roughness in G.
  // Lay the reinforcing strips and smoother sign paint over that same tooth.
  c.setTransform(ppm, 0, 0, -ppm, origin, top)
  relief.setTransform(ppm / 2, 0, 0, -ppm / 2, origin / 2, top / 2)
  for (const f of [0.025, 0.335, 0.697, 0.98]) {
    for (const [ctx, thickness, color] of [
      [c, 0.053, '#95683212'], [c, 0.05, '#fffdf8'], [relief, 0.051, '#94bc00a0'],
    ] as const) {
      ctx.lineWidth = thickness
      ctx.strokeStyle = color
      ctx.beginPath()
      for (const [z, , high, low] of frames) ctx.lineTo(z, low + (high - low) * f)
      ctx.stroke()
    }
  }
  markings(c, s, '#191b1c')
  markings(relief, s, '#889400b0')

  // Worn edges, recessed joints and the dirt that gathers under the sill.
  for (const [z, y, w, h] of [
    [0.84, -0.32, 0, 0.666],
    ...(s > 0 ? [[jamb.front, jamb.bottom, jamb.back - jamb.front, jamb.sill - jamb.bottom]] : []),
  ]) {
    for (const [ctx, thickness, color] of [
      [c, 0.02, '#57371614'], [c, 0.005, '#302015b0'], [relief, 0.007, '#40d000'],
    ] as const) {
      ctx.lineWidth = thickness
      ctx.strokeStyle = color
      ctx.strokeRect(z, y, w, h)
    }
  }

  // Local grime behind each fitting, with a rubbed crescent at the lever.
  function seat(z: number, y: number, r: number) {
    const halo = c.createRadialGradient(z, y, r * 0.42, z, y, r)
    halo.addColorStop(0, '#34231030')
    halo.addColorStop(0.35, '#60391814')
    halo.addColorStop(1, '#75411300')
    c.fillStyle = halo
    c.fillRect(z - r, y - r, 2 * r, 2 * r)
  }
  if (s > 0) {
    seat(leverBoss.z, leverBoss.y, 0.064)
    for (const y of [0.12, 0.277]) seat(0.51, y, 0.046)
    for (const z of hingeStations) seat(z, jamb.bottom, 0.088)
    for (let i = 0; i < 85; i++) {
      const a = Math.PI + rng() * 0.6 - 0.24
      c.beginPath()
      c.arc(leverBoss.z, leverBoss.y, 0.058 + rng() * 0.1, a, a + rng() ** 2 * 0.31)
      c.strokeStyle = i % 3 ? '#69441955' : '#ffffef'
      c.lineWidth = 0.0006 + rng() * 0.0018
      c.stroke()
    }
  } else {
    for (const z of [2.77, 2.99]) seat(z, 0.018, 0.046)
  }
  // Doped reinforcement rings and rolled inspection covers. Render their
  // edges into the skin so they follow the local taper and any future dents.
  for (const [z, y, r] of [[1.46, -0.106, 0.073], [3.25, 0.027, 0.052]]) {
    seat(z, y, r * 1.72)
    for (const [scale, tint, data] of [
      [1.2, '#f3e4c8', '#8ccc00'], [1.18, '#fffdf8', '#94bc00'],
      [1.02, '#6b5233', '#41d800'], [0.98, '#fffdf8', '#949c00'],
    ] as const) {
      for (const ctx of [c, relief]) {
        ctx.fillStyle = ctx === c ? tint : data
        ctx.beginPath()
        ctx.arc(z, y, scale * r, 0, 2 * Math.PI)
        ctx.fill()
      }
    }
    for (const sign of [-1, 1]) {
      c.beginPath()
      c.arc(z + sign * 0.68 * r, y, 0.006, 0, 2 * Math.PI)
      c.fillStyle = '#633c1b'
      c.fill()
      c.fillStyle = '#f6e5c6'
      c.fillRect(z + sign * 0.68 * r - 0.004, y, 0.008, 0.002)
    }
  }

  // Thin swept streaks instead of identical grime on port and starboard.
  const heel = c.createLinearGradient(0, -0.42, 0, 0.1)
  heel.addColorStop(0, '#54301d20')
  heel.addColorStop(0.55, '#78462208')
  heel.addColorStop(1, '#af703500')
  c.fillStyle = heel
  c.fillRect(-0.92, -0.43, 4.8, 0.54)
  for (let i = 0; i < 420; i++) {
    const z = rng() * 4.8 - 0.9
    const step = s > 0 && z > jamb.front && z < jamb.back
    const y = -0.371 + Math.max(0, z - 0.5) * 0.095 + rng() ** 4 * 0.37
    c.fillStyle = step && y < -0.24 ? '#49331b44' : '#562e1920'
    c.beginPath()
    c.ellipse(z, y, 0.001 + rng() ** 4 * 0.026, 0.0005 + rng() ** 3 * 0.003,
      (z > 0.5 ? 0.12 : 0) + (rng() - 0.5) * 0.15, 0, Math.PI * 2)
    c.fill()
  }
  const side = skinned(m.linen.clone(), true)
  side.map = texture(c)
  side.roughness = 0.64
  side.roughnessMap = new T.CanvasTexture(relief.canvas)
  side.normalMap = normalMapFromCanvas(relief, 0.4, false)
  return side
}
