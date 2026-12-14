import * as T from 'three'

// Transfer the coat's indexed triangles without cloning hundreds of
// thousands of vertices or calculating bounds on the first visible frame.
export function packPart(g: T.BufferGeometry, transfer: Transferable[]) {
  g.computeBoundingSphere()
  const position = g.getAttribute('position').array
  const normal = g.getAttribute('normal').array
  const color = g.getAttribute('color').array
  const index = g.getIndex()!.array
  for (const array of [position, normal, color, index]) transfer.push(array.buffer)
  const { center, radius } = g.boundingSphere!
  return { position, normal, color, index, center: center.toArray(), radius }
}
export type Part = ReturnType<typeof packPart>

export function unpackPart(part: Part) {
  const g = new T.BufferGeometry()
  for (const key of ['position', 'normal', 'color'] as const)
    g.setAttribute(key, new T.BufferAttribute(part[key], 3))
  g.setIndex(new T.BufferAttribute(part.index, 1))
  g.boundingSphere = new T.Sphere(new T.Vector3().fromArray(part.center), part.radius)
  return g
}
