import * as T from 'three'
import { bake, mesh } from '../shapes'
export type Point = [number, number, number]

// A loft through successive cross sections. UVs can follow physical stations
// independently of the number of samples used to round an edge.
export function loft(
  parent: T.Group,
  paint: T.Material,
  rows: number,
  cols: number,
  sample: (row: number, col: number) => [...Point, number, number],
  reverse = false,
) {
  const pos: number[] = [],
    uv: number[] = [],
    index: number[] = []
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      const [x, y, z, u, v] = sample(i, j)
      pos.push(x, y, z)
      uv.push(u, v)
      const k = i * cols + j
      if (i && j) {
        // Mirroring a side reverses winding. Keep the same diagonal and UVs.
        const a = k - cols - 1, b = k - 1, d = k - cols
        if (reverse) index.push(a, k, b, a, d, k)
        else index.push(a, b, k, a, k, d)
      }
    }
  return skin(parent, paint, pos, uv, index)
}

export function skin(parent: T.Group, paint: T.Material, pos: number[], uv: number[], index: number[]) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(index)
  g.computeVertexNormals()
  return mesh(parent, g, paint)
}

export function sheet(parent: T.Group, paint: T.Material, a: Point, b: Point, c: Point, d: Point) {
  const corners = [
    [a, d],
    [b, c],
  ]
  return loft(parent, paint, 2, 2, (i, j) => [...corners[i][j], i, j])
}

// Build in aircraft coordinates, then batch the hardware and skin together
// about a hinge. All moving groups are siblings of the static airframe.
export function hinge(parts: T.Group, name: string, at: Point, axis: T.Vector3) {
  bake(parts, true)
  parts.name = name
  parts.position.set(...at)
  for (const child of parts.children) (child as T.Mesh).geometry.translate(-at[0], -at[1], -at[2])
  axis.normalize()
  return (angle: number) => parts.quaternion.setFromAxisAngle(axis, angle)
}
