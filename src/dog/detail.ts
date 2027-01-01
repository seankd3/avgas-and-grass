import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { smooth } from '../land'
import { Coat, type Point } from '../wildlife/coat'

// Closed rings for small non-furry surfaces. Keep the same packed surface
// attributes as the coat so these share its skinning, shadow and colour pass.
export class DetailedCoat extends Coat {
  private details: T.BufferGeometry[] = []

  constructor(private readonly shape?: (p: T.Vector3, n: T.Vector3) => void) {
    super()
  }

  rings(sides: number, rows: number, start: 'pole' | 'rim', sample: (row: number, angle: number) => [Point, T.Color, number]) {
    const positions: number[] = [], colors: number[] = [], finish: number[] = [], indices: number[] = []
    for (let row = 0; row < rows; row++) {
      const first = positions.length / 3
      const count = row === 0 && start === 'pole' ? 1 : sides
      for (let i = 0; i < count; i++) {
        const [p, c, gloss] = sample(row, i * 2 * Math.PI / sides)
        positions.push(...p)
        colors.push(c.r, c.g, c.b)
        finish.push(Math.round(255 * gloss), 0)
        const j = first + i, k = first + (i + 1) % sides
        if (row === 1 && start === 'pole') indices.push(0, j, k)
        else if (row) indices.push(j - sides, j, k, j - sides, k, k - sides)
      }
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setAttribute('surface', new T.Uint8BufferAttribute(finish, 2, true))
    g.setIndex(indices)
    g.computeVertexNormals()
    this.details.push(g)
  }

  /** Loose hairs laid one at a time, each from its root to its tip. */
  hairs(count: number, strand: (i: number) => { root: Point; tip: Point; out: Point; color: T.Color; wide: number }) {
    const positions: number[] = [], normals: number[] = [], colors: number[] = [], finish: number[] = [], indices: number[] = []
    const across = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3(), n = new T.Vector3()
    for (let i = 0; i < count; i++) {
      const { root, tip, out, color, wide } = strand(i)
      across.copy(b.set(...tip)).sub(a.set(...root)).cross(n.set(...out).normalize()).setLength(wide / 2)
      for (const [p, side, light] of [[a, 1, 1], [a, -1, 1], [b, 0, 1.18]] as const) {
        positions.push(p.x + side * across.x, p.y + side * across.y, p.z + side * across.z)
        normals.push(n.x, n.y, n.z)
        colors.push(color.r * light, color.g * light, color.b * light)
        finish.push(0, side ? 0 : 60)
      }
      indices.push(i * 3, i * 3 + 1, i * 3 + 2)
    }
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    g.setAttribute('surface', new T.Uint8BufferAttribute(finish, 2, true))
    g.setIndex(indices)
    this.details.push(g)
  }

  override geometry() {
    // Shape the skin and its guard hairs together before fitting the details.
    const g = super.geometry()
    if (this.shape) {
      const { position, normal, surface } = g.attributes, p = new T.Vector3(), n = new T.Vector3()
      for (let i = 0; i < position.count; i++) {
        if (surface.getX(i) > 0) continue
        this.shape(p.fromBufferAttribute(position, i), n.fromBufferAttribute(normal, i))
        position.setXYZ(i, p.x, p.y, p.z)
        normal.setXYZ(i, n.x, n.y, n.z)
      }
    }
    return this.details.length ? mergeGeometries([g, ...this.details]) : g
  }
}

export function eye(head: DetailedCoat, side: number) {
  // Millimetres from the corneal pole. The iris sits under a curved surface.
  // At the outer edge the rings flatten into the slanted opening of the lids.
  const rings = [
    [0, 0, 0, 0x090909, 1],
    [5, 5, -0.86, 0x0c0a09, 1],
    [5.6, 5.6, -1.08, 0x724122, 1],
    [7.8, 7.6, -2.15, 0xa56835, 1],
    [9.1, 8.4, -2.95, 0x56351e, 1],
    [10.2, 8.8, -3.65, 0x211815, 1],
    [15.1, 9.2, -4.2, 0x191514, 0.93],
    [16.2, 9.8, -2.9, 0x241a18, 0.58],
    [17.4, 11, -2.8, 0x201a19, 0.36],
    [19, 12.3, -4.7, 0x372d28, 0.19],
    [23, 16, -15, 0x493427, 0.04],
  ]
  head.rings(36, rings.length, 'pole', (i, a) => {
    const [width, height, z, color, gloss] = rings[i]
    const u = Math.cos(a), v = Math.sin(a), lid = smooth(3, 6, i)
    const x = width * u
    const y = height * v * (1 - lid * 0.35 * u * u) + side * lid * u * 3.3
    const shade = new T.Color(color)
    // Radial streaks beneath the upper lid's shadow.
    if (i >= 2 && i <= 4) shade.multiplyScalar((0.88 + 0.22 * Math.sin(a * 47)) * (1 - 0.69 * Math.max(0, v)))
    const depth = z - lid * 3.3 * u * u - side * x * 0.47 - y * 0.34
    return [[side * 0.054 + x / 1000, 0.016 + y / 1000, 0.093 + depth / 1000], shade, gloss]
  })
}

export function nose(head: DetailedCoat) {
  // Rounded triangular nose leather with a centre groove and two inset nares.
  head.rings(56, 14, 'pole', (row, a) => {
    const t = row / 13, r = Math.sin(t * 2)
    const x = 0.035 * Math.cos(a) * r * (1 + 0.24 * Math.sin(a) * r)
    const y = 0.022 * Math.sin(a) * r
    const dx = (Math.abs(x) - 0.018) / 0.009
    const dy = (y - 0.001 + 0.003 * dx) / 0.0057
    const opening = smooth(1.25, 0.48, Math.hypot(dx, dy)) * smooth(0.73, 0.55, t)
    const groove = smooth(0.0024, 0, Math.abs(x)) * smooth(0.005, -0.015, y)
    const z = 0.194 + 0.022 * Math.cos(t * 2) + 0.13 * y - 0.006 * opening - 0.002 * groove
    const leather = new T.Color(0x262225).multiplyScalar(1 - 0.96 * opening - 0.5 * groove)
    return [[x, y - 0.012, z], leather, 0.65 - 0.38 * opening]
  })
}
