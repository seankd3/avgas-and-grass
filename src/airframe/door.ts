import * as T from 'three'
import { bake, block, box, group, knob, mesh, rod } from '../shapes'
import type { Finishes } from '../cockpit/materials'

// In the aircraft's local coordinates +Z runs aft along both piano hinges.
// Opening the window is positive about Z, dropping the door is negative.
export const jamb = { front: -0.46, back: 0.36, sill: 0.327, top: 0.99, bottom: -0.329, x: 0.404 }
export const hingeStations = [jamb.front + 0.103, jamb.back - 0.103]
export const leverBoss = { y: 0.243, z: 0.246 }
function pivot(root: T.Group, name: string, sign: number) {
  const panel = group(root)
  panel.name = name
  return Object.assign(panel, { axis: new T.Vector3(0, 0, sign) })
}
export function clamshell(root: T.Group) {
  const doorUpper = pivot(root, 'doorUpper', 1)
  const doorLower = pivot(root, 'doorLower', -1)
  return { doorUpper, doorLower }
}
export type Clamshell = ReturnType<typeof clamshell>

// The cockpit builder supplies a single, full-length rail and liner down
// each side. Divide the starboard stock at the two jambs before batching.
// End sections stay on the cabin. The middle rides on the lower hinge.
function splitRail(
  source: T.Mesh<T.BufferGeometry, T.Material>,
  lower: T.Group,
  min: number,
  max: number,
) {
  source.updateMatrix()
  const stock = source.geometry.clone().applyMatrix4(source.matrix)
  for (const [a, b, parent] of [
    [min, jamb.front, source.parent!],
    [jamb.front, jamb.back, lower],
    [jamb.back, max, source.parent!],
  ] as const) {
    const length = (b - a) / (max - min)
    const g = stock
      .clone()
      .scale(1, 1, length)
      .translate(0, 0, a - min * length)
    mesh(parent, g, source.material)
  }
  stock.dispose()
  source.geometry.dispose()
  source.removeFromParent()
}

// Work on unmerged cabin parts, never the panel, seats or exterior. The
// sash is the trapezoidal pane in front of the rear post. Its catches move
// with it, while the A-pillar and fuel sight glass stay on the aircraft.
export function hangDoors(cabin: T.Group, doors: Clamshell, m: Finishes) {
  const { doorUpper, doorLower } = doors
  const { front, back, sill, x, top, bottom } = jamb
  const bounds = new T.Box3()
  for (const part of [...cabin.children]) {
    if (part instanceof T.Group) {
      // The sliding pane and the upper sash are built together at the origin.
      if (part.position.lengthSq() === 0 && part.rotation.x === 0)
        for (const child of [...part.children])
          if (child.position.x > 0.32 && child.position.y >= sill && child.position.y <= 1)
            doorUpper.add(child)
      continue
    }
    if (!(part instanceof T.Mesh)) continue
    bounds.setFromObject(part)
    const { min, max } = bounds
    if (min.x < 0.29) continue
    if (part.material === m.glass && min.z < front && max.z < back + 0.001 && max.y > top) {
      doorUpper.add(part)
    } else if (max.y < sill + 0.01 && min.z < front && max.z > back) {
      splitRail(part, doorLower, min.z, max.z)
    } else if (min.z > front && max.z < back && min.y > bottom && max.y < sill + 0.01) {
      // Chart pocket, the pen, sill screws and interior handle boss.
      doorLower.add(part)
    }
  }
  // The inner and outer frames sandwich the edge of the plexiglass.
  const corners = [
    [x, 0.342, -0.881],
    [x, 0.996, -0.54],
    [x, 0.996, 0.341],
    [x, 0.342, 0.341],
  ]
  for (let i = 0; i < 4; i++) {
    const a = corners[i],
      b = corners[(i + 1) % 4]
    rod(doorUpper, m.yellow, a, b, 0.012, 0.012, 10)
    // Flush screw heads retain the outer sash. Keep the corners clear
    // of the hinge barrels and move them with the top half of the door.
    const count = Math.round(Math.hypot(b[1] - a[1], b[2] - a[2]) / 0.17)
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count
      const y = T.MathUtils.lerp(a[1], b[1], t), z = T.MathUtils.lerp(a[2], b[2], t)
      rod(doorUpper, m.metal, [x + 0.01, y, z], [x + 0.0135, y, z], 0.005, 0.0034, 12)
    }
    rod(doorUpper, m.seal, [x - 0.008, a[1], a[2]], [x - 0.008, b[1], b[2]], 0.009, 0.009, 8)
  }
  for (const z of [front, back]) {
    rod(doorLower, m.yellow, [x, bottom, z], [x, sill, z], 0.009)
    box(doorLower, m.pad, x - 0.018, 0, z, 0.032, 0.635, 0.01)
  }
  for (const [panel, y] of [
    [doorUpper, top],
    [doorLower, bottom],
  ] as const) {
    bake(panel, true)
    panel.position.set(x, y, (front + back) / 2)
    for (const child of panel.children)
      (child as T.Mesh).geometry.translate(-x, -y, -panel.position.z)
  }
  // Preserve the live latch, including its independently moving hit target
  // and highlight shell. Attach after baking to keep its local X pivot.
  const latch = doorLower.parent!.getObjectByName('doorLatched')
  if (latch) {
    doorLower.attach(latch)
    // This control now moves with an exterior part even when cabin updates
    // are skipped during a walkaround.
    latch.userData.interior = false
  }
}

// Interleave knuckles on the actual hinge axes. Only the centre leaf rides
// with the panel. The exposed ends of each pin stay on the airframe.
export function doorHardware(body: T.Group, { doorUpper, doorLower }: Clamshell, m: Finishes) {
  const { front, back, top, bottom, sill, x } = jamb
  // Steel strap hinges in the airframe's paint: five rolled knuckles on one pin, and thin leaves that
  // lie on the skin. Above the window the leaves stay on the frame tubes, clear of the glass.
  const leaf = (parent: T.Group, z: number, from: number, to: number, long: number, screws: number, face = x + 0.0004) => {
    // `face` is the outside of the leaf; its back is let into what it lies on.
    const plate = 0.0064
    block(parent, m.yellow, face - plate / 2, (from + to) / 2, z, plate, Math.abs(to - from), long, 0.0011)
    for (let i = 0; i < screws; i++) {
      const y = T.MathUtils.lerp(from, to, 0.62), d = screws > 1 ? (i / (screws - 1) - 0.5) * (long - 0.017) : 0
      knob(parent, m.metal, [face - 0.004, y, z + d], [face + 0.0015, y, z + d], 0.0042, 0.0038, 0.0009)
    }
  }
  for (const [panel, y, sign] of [[doorUpper, top, -1], [doorLower, bottom, 1]] as const) {
    const barrel = sign < 0 ? 0.0145 : 0.0085
    for (const z of hingeStations) {
      const at = (d: number) => [x, y, z + d]
      for (let k = -2; k <= 2; k++)
        knob(k % 2 ? body : panel, m.yellow, at(k * 0.027 - 0.0129), at(k * 0.027 + 0.0129), barrel, barrel, 0.0011)
      rod(body, m.rim, at(-0.067), at(0.067), barrel - 0.002)
      for (const end of [-1, 1]) knob(body, m.metal, at(0.066 * end), at(0.0705 * end), 0.0058, 0.0048, 0.0016)
      if (sign > 0) {
        leaf(panel, z, y + 0.004, y + 0.05, 0.124, 3)
        leaf(body, z, y - 0.004, y - 0.016, 0.13, 2)
      } else leaf(body, z, y + 0.008, y + 0.031, 0.13, 3, x + 0.0165)
    }
  }
  for (const z of [front, back])
    rod(doorLower, m.seal, [x - 0.008, bottom, z], [x - 0.008, sill, z], 0.007, 0.007, 8)
  rod(doorLower, m.seal, [x, sill + 0.012, front], [x, sill + 0.012, back], 0.005)
  // The outside lever spans the on-foot handle target. A rubber sleeve,
  // turned end stop and escutcheon all fold down with the lower skin.
  rod(doorLower, m.seal, [0.398, leverBoss.y, leverBoss.z], [0.418, leverBoss.y, leverBoss.z], 0.032, 0.029, 20)
  knob(doorLower, m.metal, [0.418, leverBoss.y, leverBoss.z], [0.463, leverBoss.y, leverBoss.z], 0.021, 0.0145, 0.003)
  rod(doorLower, m.metal, [0.451, leverBoss.y, leverBoss.z], [0.449, 0.235, 0.111], 0.013, 0.01)
  knob(doorLower, m.seal, [0.451, 0.241, 0.216], [0.449, 0.236, 0.126], 0.015, 0.014, 0.003)
  knob(doorLower, m.metal, [0.449, 0.236, 0.127], [0.449, 0.235, 0.109], 0.0155, 0.013, 0.003)
}
