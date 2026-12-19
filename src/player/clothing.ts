import * as T from 'three'
import { loft, type Point } from '../airframe/skin'
import { random, smooth } from '../land'
import { bake, mesh } from '../shapes'
import { wearField } from './finishes'

// Cut pieces share one finish per joint. The dye, rubbed edges and occlusion
// in the folds are baked into the vertex colours before the pieces are joined.
export function finish(woven: boolean) {
  const n = 128
  const rng = random(woven ? 933 : 349)
  const patches = wearField(rng, 5, 4), grain = wearField(rng, woven ? 32 : 24, woven ? 8 : 32)
  const height = new Float32Array(n * n)
  const pixels = new Uint8Array(n * n * 4)
  const normals = new Uint8Array(pixels.length)
  const at = (x: number, y: number) => height[(y & (n - 1)) * n + (x & (n - 1))]
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = x / n, v = y / n, fibre = grain(u, v)
      const wear = smooth(-0.24, 0.44, patches(u, v) + 0.65 * fibre)
      const grit = rng() - 0.5
      // Long slubs interrupt the diagonal twill. On boot leather the
      // low channels between pebbles hold dirt even where the tops rub flat.
      const tooth = woven
        ? 0.41 * Math.cos((x + (y >> 1) + fibre) * Math.PI / 2) + 0.19 * Math.cos(y * Math.PI / 2)
        : 0.26 - 0.76 * (1 - smooth(0, 0.15, Math.abs(fibre + grit * 0.12)))
      const relief = (grit * 0.68 + tooth) * (1 - (woven ? 0.22 : 0.58) * wear)
      height[y * n + x] = relief
      // A linear multiplier for both dye and roughness. Oil darkens and
      // smooths leather while exposed cloth fades to a lighter nap.
      const l = Math.round((woven ? 211 + 17 * wear : 233 - 39 * wear) + relief * 30)
      pixels.set([l, l, l, 255], 4 * (y * n + x))
    }
  const v = new T.Vector3()
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const k = 4 * (y * n + x)
      v.set(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 3.8).normalize()
      normals.set([128 + 127 * v.x, 128 + 127 * v.y, 128 + 127 * v.z, 255], k)
    }
  function tile(data: Uint8Array) {
    const t = new T.DataTexture(data, n, n)
    t.wrapS = t.wrapT = T.RepeatWrapping
    t.generateMipmaps = true
    t.minFilter = T.LinearMipmapLinearFilter
    t.magFilter = T.LinearFilter
    t.anisotropy = 4
    t.needsUpdate = true
    return t
  }
  const map = tile(pixels)
  return new T.MeshStandardMaterial({
    vertexColors: true, map, normalMap: tile(normals), roughnessMap: map, roughness: woven ? 1 : 0.69,
  })
}

export function dye(part: T.Mesh, color: number, shade?: (i: number) => number) {
  const c = new T.Color(color)
  const count = part.geometry.attributes.position.count
  const data = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    const s = shade?.(i) ?? 1
    data[3 * i] = c.r * s
    data[3 * i + 1] = c.g * s
    data[3 * i + 2] = c.b * s
  }
  part.geometry.setAttribute('color', new T.BufferAttribute(data, 3))
  return part
}

// The duplicate column keeps the UV cut but should share its lighting.
export function joinNormals(g: T.BufferGeometry, sides: number, n = new T.Vector3(), other = new T.Vector3()) {
  const normals = g.attributes.normal
  for (let i = 0; i < normals.count; i += sides + 1) {
    n.fromBufferAttribute(normals, i).add(other.fromBufferAttribute(normals, i + sides)).normalize()
    normals.setXYZ(i, n.x, n.y, n.z)
    normals.setXYZ(i + sides, n.x, n.y, n.z)
  }
}

// Stations down -Z. A seam follows the outside of the pattern, and extra
// fabric gathers on the inside of the bend. Gather scales the folds where
// cloth stacks against something, as a sleeve does above the cuff. Taut
// draws the +Y face flat and pale over a bent knee or under the lap board,
// and pushes its slack into deeper folds on the -Y face.
export type Ring = [distance: number, width: number, depth: number, x?: number, y?: number, gather?: number, taut?: number]
export function cut(parent: T.Group, m: T.Material, color: number, rings: Ring[], pleat = 0, sides = 24) {
  const shade: number[] = []
  const part = loft(parent, m, rings.length, sides + 1, (i, j) => {
    const [z, w, h, x = 0, y = 0, gather = 1, taut = 0] = rings[i]
    const a = j * Math.PI * 2 / sides
    const s = Math.sin(a), outside = Math.max(0, s), inside = Math.max(0, -s)
    const wrinkle = Math.sin(112 * z + 2.3 * Math.sin(2 * a + 4 * z)) *
      (0.62 + 0.4 * Math.cos(a + 11 * z)) + 0.42 * Math.sin(53 * z + 5 * a)
    const fold = pleat * gather * (1 - taut * outside + 0.9 * taut * inside)
    const r = 1 + fold * wrinkle
    // Lower the crown and square its shoulders, so the stretched face reads as a plane.
    const lift = s > 0 ? s ** (1 - 0.3 * taut) * (1 - 0.14 * taut) : s
    const tone = 0.86 + fold * 3.1 * wrinkle + taut * (0.2 * outside * outside - 0.1 * inside)
    shade.push(Math.min(1.25, Math.max(0.35, tone)) * (j === sides / 2 && pleat ? 0.75 : 1))
    return [x + w * r * Math.cos(a), y + h * r * lift, -z, j * 4 / sides, z * 10]
  })
  joinNormals(part.geometry, sides)
  return dye(part, color, i => shade[i])
}

export function piping(parent: T.Group, m: T.Material, color: number, points: Point[], radius = 0.001) {
  const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)))
  return dye(mesh(parent, new T.TubeGeometry(path, points.length * 2, radius, 5), m), color)
}

export function sew(root: T.Group) {
  bake(root, true)
  root.traverse(o => {
    o.castShadow = false
    o.userData.pilot = true
  })
  return root
}

const forward = new T.Vector3(0, 0, -1)
export function span(part: T.Group, from: T.Vector3, to: T.Vector3, length: number, direction: T.Vector3) {
  part.position.copy(from)
  direction.subVectors(to, from)
  part.scale.z = direction.length() / length
  part.quaternion.setFromUnitVectors(forward, direction.normalize())
}
