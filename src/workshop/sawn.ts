import * as T from 'three'
import type * as E from '../engineering'

const sawn = (p: E.PartSpec) => !!p.cuts?.some((c) => c.kind !== 'hole')
const slopes = (p: E.PartSpec) => {
  const s = { a: 0, b: 0 }
  for (const c of p.cuts ?? []) if (c.kind === 'mitre') s[c.end] = c.slope
  return s
}

/** The outline of a notched or angled timber seen from its side, x along it and y up, in order round it. */
export function outline(p: E.PartSpec): [number, number][] {
  const { lengthM, yM } = p.stock!
  const { a, b } = slopes(p)
  const h = lengthM / 2, top = yM / 2
  const notches = (p.cuts ?? []).filter((c): c is E.Notch => c.kind === 'notch').sort((m, n) => m.fromM - n.fromM)
  const side = (face: 'top' | 'bottom') => {
    const y = face === 'top' ? top : -top
    const line: [number, number][] = [[-h + a * y, y]]
    for (const n of notches) {
      if (n.face !== face) continue
      const floor = y - Math.sign(y) * n.depthM
      if (n.fromM <= -h + 1e-6) line.length = 0
      else line.push([n.fromM, y])
      line.push([Math.max(n.fromM, -h), floor], [Math.min(n.toM, h), floor])
      if (n.toM < h - 1e-6) line.push([n.toM, y])
    }
    const open = notches.some((n) => n.face === face && n.toM >= h - 1e-6)
    if (!open) line.push([h + b * y, y])
    return line
  }
  return [...side('bottom'), ...side('top').reverse()]
}

/** A timber with notches or angled ends as it is cut: its side outline and bolt holes run through its width. */
export function sawnTimber(p: E.PartSpec): T.BufferGeometry | undefined {
  if (p.type !== 'lumber' || !sawn(p)) return
  const { zM, yM } = p.stock!
  const shape = new T.Shape(outline(p).map(([x, y]) => new T.Vector2(x, y)))
  for (const c of p.cuts!) {
    if (c.kind !== 'hole') continue
    const hole = new T.Path()
    hole.absarc(c.xM, 0, c.diameterM / 2, 0, Math.PI * 2, true)
    shape.holes.push(hole)
  }
  const g = new T.ExtrudeGeometry(shape, { depth: zM, bevelEnabled: false }).translate(0, 0, -zM / 2)
  const { position, normal, uv } = g.attributes
  // Grain runs along the piece on every long face (material 0); what a saw or drill crossed shows end grain (1).
  g.clearGroups()
  for (let i = 0; i < position.count; i += 3) {
    const y = position.getY(i), flat = Math.abs(normal.getX(i)) < 0.01
    const bore = p.cuts!.some((c) => c.kind === 'hole' && Math.abs(normal.getZ(i)) < 0.5 && Math.hypot(position.getX(i) - c.xM, y) < c.diameterM / 2 + 1e-4)
    const material = flat && !bore ? 0 : 1
    const last = g.groups[g.groups.length - 1]
    if (last?.materialIndex === material) last.count += 3
    else g.addGroup(i, 3, material)
  }
  for (let i = 0; i < position.count; i++) {
    const end = Math.abs(normal.getX(i)) > 0.5
    if (end) uv.setXY(i, position.getZ(i) / zM + 0.5, position.getY(i) / yM + 0.5)
    else uv.setXY(i, position.getX(i) / 1.5, (Math.abs(normal.getZ(i)) > 0.5 ? position.getY(i) : position.getZ(i)) * 3)
  }
  return g
}

/** Lean the ends of square-cut tube geometry (centred, along X) to its saw angles. */
export function leanEnds(p: E.PartSpec, g: T.BufferGeometry) {
  if (!sawn(p)) return g
  const { a, b } = slopes(p)
  const { lengthM } = p.stock!
  const { position } = g.attributes
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), u = x / lengthM + 0.5
    position.setX(i, x + y * (a * (1 - u) + b * u))
  }
  g.computeVertexNormals()
  return g
}

/** Points whose hull is the piece as cut, for a collider: its real ends, notches filled in. */
export function hullPoints(p: E.PartSpec): Float32Array | undefined {
  const { a, b } = slopes(p)
  if (!a && !b) return
  const { lengthM, yM, zM, form } = p.stock!
  const rim: [number, number][] = form === 'round-tube'
    ? Array.from({ length: 12 }, (_, i) => [(yM / 2) * Math.cos((i * Math.PI) / 6), (zM / 2) * Math.sin((i * Math.PI) / 6)])
    : [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([y, z]) => [(y * yM) / 2, (z * zM) / 2])
  return new Float32Array(rim.flatMap(([y, z]) => [-lengthM / 2 + a * y, y, z, lengthM / 2 + b * y, y, z]))
}
