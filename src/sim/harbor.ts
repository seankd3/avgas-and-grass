// Where the floatplane lives: the nearest salt water to the home strip, shallow enough to wade out
// to and with a long clear run off it. Lakes are passed over because they freeze.
import { localPoint, strips, stripDistance } from '../land'
import { contact } from '../wilderness/water'
import { freshwaterKind } from '../worldsim'

export type Harbor = { x: number; z: number; y: number; heading: number; length: number }
export const wadeable = 1.2 // m of water a pilot can stand in
const run = 600 // m, twice what a loaded Cub needs
const near = 150 // m off home ground that Hank's trailer reaches, from the strip or the harbor

function clear(x: number, z: number, heading: number) {
  let far = 0
  while (far < 1500) {
    const c = contact(x + far * Math.sin(heading), z - far * Math.cos(heading))
    if (c.top - c.bed < 0.7) break
    far += 20
  }
  return far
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
      let heading = 0, length = 0
      for (let k = 0; k < 24; k++) {
        const far = clear(x, z, (k * Math.PI) / 12)
        if (far > length) (length = far), (heading = (k * Math.PI) / 12)
      }
      if (length >= run) return (found.at = { x, z, y: c.top, heading, length })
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
