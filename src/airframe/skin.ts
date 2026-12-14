import * as T from 'three'
import { mesh } from '../shapes'
export type Point = [number, number, number]

// A loft through successive cross sections. UVs can follow physical stations
// independently of the number of samples used to round an edge.
export function loft(
  parent: T.Group,
  paint: T.Material,
  rows: number,
  cols: number,
  sample: (row: number, col: number) => [...Point, number, number],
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
      if (i && j) index.push(k - cols - 1, k - 1, k, k - cols - 1, k, k - cols)
    }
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
