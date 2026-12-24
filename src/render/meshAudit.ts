// Faults a mesh can have that only show from some angles: holes, faces turned inside out, and the
// same face twice. For tests over geometry made by code.

import * as T from 'three'

export type Audit = {
  triangles: number
  /** Sides with a face on one side only. */
  open: number
  /** Sides whose two faces run the same way round, so one of them is turned over. */
  flipped: number
  /** Faces laid over an identical one. */
  duplicate: number
  /** Enclosed volume, m³: negative when the whole surface faces inward. */
  volume: number
}

/** Corners closer than `weld` metres are one point. Faces with no area are passed over. */
export function auditMesh(g: T.BufferGeometry, weld = 1e-5): Audit {
  const at = g.getAttribute('position'), index = g.getIndex(), count = index?.count ?? at.count
  const ids = new Map<string, number>()
  const id = (i: number) => {
    const v = index ? index.getX(i) : i
    const key = [at.getX(v), at.getY(v), at.getZ(v)].map((x) => Math.round(x / weld)).join()
    let n = ids.get(key)
    if (n === undefined) ids.set(key, (n = ids.size))
    return n
  }
  const p = [0, 1, 2].map(() => new T.Vector3()), n = new T.Vector3()
  const sides = new Map<string, { along: number; against: number }>(), faces = new Set<string>()
  const out: Audit = { triangles: 0, open: 0, flipped: 0, duplicate: 0, volume: 0 }
  for (let t = 0; t + 2 < count; t += 3) {
    const k = [id(t), id(t + 1), id(t + 2)]
    if (k[0] === k[1] || k[1] === k[2] || k[2] === k[0]) continue
    out.triangles++
    p.forEach((v, j) => v.fromBufferAttribute(at, index ? index.getX(t + j) : t + j))
    out.volume += p[0].dot(n.crossVectors(p[1], p[2])) / 6
    const face = [...k].sort((a, b) => a - b).join()
    if (faces.has(face)) out.duplicate++
    faces.add(face)
    for (let j = 0; j < 3; j++) {
      const a = k[j], b = k[(j + 1) % 3], key = Math.min(a, b) + ':' + Math.max(a, b)
      const side = sides.get(key) ?? { along: 0, against: 0 }
      if (a < b) side.along++
      else side.against++
      sides.set(key, side)
    }
  }
  for (const { along, against } of sides.values()) {
    if (along + against === 1) out.open++
    else if (along !== against) out.flipped++
  }
  return out
}
