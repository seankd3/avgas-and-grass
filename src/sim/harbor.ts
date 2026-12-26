// Where the floatplane lives: the nearest salt water to the home strip, shallow enough to wade out
// to and with a long clear run off it. Lakes are passed over because they freeze.
import { localPoint, strips, stripDistance } from '../land'
import { contact } from '../wilderness/water'
import { freshwaterKind } from '../worldsim'

export type Harbor = { x: number; z: number; y: number; heading: number; length: number }
export const wadeable = 1.2 // m of water a pilot can stand in
const run = 600 // m, twice what a loaded Cub needs
const near = 150 // m off home ground that Hank's trailer reaches, from the strip or the harbor

// How far there is water ahead, with room at both wingtips that widens for drift on the way out.
function clear(x: number, z: number, heading: number) {
  const sin = Math.sin(heading), cos = Math.cos(heading)
  for (let far = 0; far < 1500; far += 20) {
    const room = Math.min(40, far / 3)
    for (const side of [0, -room, room]) {
      const c = contact(x + far * sin + side * cos, z - far * cos + side * sin)
      if (c.top - c.bed < 0.7) return far
    }
  }
  return 1500
}
let found: { strip: (typeof strips)[number]; at: Harbor | undefined } | undefined
export function harbor(): Harbor | undefined {
  const home = strips[0]
  if (found?.strip === home) return found.at
  found = { strip: home, at: undefined }
  for (let r = 20; r < 4000; r += 8)
    for (let a = 0; a < 2 * Math.PI; a += 12 / r) {
      const x = home.x + r * Math.cos(a), z = home.z + r * Math.sin(a)
      const c = contact(x, z)
      if (!(c.top - c.bed > 0.75 && c.top - c.bed < wadeable) || freshwaterKind(x, z)) continue
      const far = Array.from({ length: 24 }, (_, k) => clear(x, z, (k * Math.PI) / 12))
      if (Math.max(...far) < run) continue
      // Straight out from the beach: the heading with the most water to both sides of it too.
      const room = far.map((f, k) => (f < run ? 0 : 3 * f + 2 * (far.at(k - 1)! + far[(k + 1) % 24]) + far.at(k - 2)! + far[(k + 2) % 24]))
      const k = room.indexOf(Math.max(...room))
      return (found.at = { x, z, y: c.top, heading: (k * Math.PI) / 12, length: far[k] })
    }
  return undefined
}
/** Whether an airplane is near enough to Hank's shop to have its wheels and floats changed. */
export function atHome(x: number, z: number) {
  if (stripDistance(strips[0], x, z) < near) return true
  const h = harbor()
  return !!h && Math.hypot(h.x - x, h.z - z) < near
}
/** A point out along the harbor's run, for an approach to it. */
export const offing = (h: Harbor, out: number) => localPoint({ ...h, cos: Math.cos(h.heading), sin: Math.sin(h.heading) }, 0, out)
