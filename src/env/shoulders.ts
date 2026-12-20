import { worldOrder } from './drawOrder'
import * as T from 'three'
import { MeshLambertNodeMaterial } from 'three/webgpu'
import {
  abs,
  cameraViewMatrix,
  dot,
  float,
  Fn,
  If,
  mat3,
  normalize,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl'
import { altitude, apron, localPoint, random, strips } from '../land'
import type { Season } from '../wilderness/seasons'

const clumps = 13000
const vertices = 12
const burial = 0.035

// Four adjacent pairs of root vertices (0–3) share a small crown. Two outer
// leaves arc through an extra pair of vertices before their tips (4–7).
// The upright shoots stay thin, using the same 12 vertices as four triangles.
const tuft = [
  0, 1, 8, 8, 1, 9, 8, 9, 4,
  1, 2, 5,
  2, 3, 10, 10, 3, 11, 10, 11, 6,
  3, 0, 7,
]

function crownIndices() {
  const indices = new Uint32Array(clumps * tuft.length)
  for (let i = 0; i < clumps; i++) {
    for (let j = 0; j < tuft.length; j++) indices[i * tuft.length + j] = i * vertices + tuft[j]
  }
  return new T.BufferAttribute(indices, 1)
}

/**
 * Shared TSL upright shoulder-grass material with optional live propwash bending.
 * Both faces of every blade share the upward ground normal, eliminating dark backfaces.
 */
export function createShoulderGrassMaterial() {
  const uWash = uniform(new T.Vector4(0, 0, 0, 0))
  const uAft = uniform(new T.Vector2(0, 1))

  const material = new MeshLambertNodeMaterial({
    vertexColors: true,
    side: T.DoubleSide,
    fog: true,
  })

  material.positionNode = Fn(() => {
    const pos = positionLocal.toVar()
    // This material is opaque. The fourth color byte stores height above
    // the soil in metres so short shoots can't get pushed through the ground.
    const exposed = vertexColor().a
    If(uWash.z.greaterThan(float(0.001)).and(exposed.greaterThan(0)), () => {
      const delta = pos.xz.sub(uWash.xy)
      const d = dot(delta, uAft)
      const side = dot(delta, vec2(uAft.y, uAft.x.negate()))
      const rawBend = smoothstep(float(0), float(1.6), d)
        .mul(float(1).sub(smoothstep(float(4), float(16), d)))
        .mul(float(1).sub(smoothstep(float(0.62), float(1.45).add(d.mul(0.23)), abs(side))))
        .mul(uWash.z)
      const bend = rawBend.mul(float(0.83).add(sin(d.mul(3.2).sub(uWash.w.mul(21)).add(side.mul(2))).mul(0.17)))
      const sweep = bend.mul(exposed)
      pos.xz.addAssign(uAft.mul(sweep))
      pos.y.subAssign(sweep.mul(0.78))
    })
    return pos
  })()

  // Upright world normal (0, 1, 0) transformed to view space, preserving upward lighting on both faces.
  material.normalNode = normalize(mat3(cameraViewMatrix).mul(vec3(0, 1, 0)))
  material.userData.propwash = { wash: uWash, aft: uAft }
  return material
}

export function shoulders(scene: T.Scene) {
  const material = createShoulderGrassMaterial()
  // Convert the two blade colours to linear light once for all plots.
  const strawColor = new T.Color(0xc09a5e), greenColor = new T.Color(0x85914a)
  let indices: T.BufferAttribute | undefined
  let buried = false
  const meshes: T.Mesh[] = []
  const plots = strips
    .filter((s) => !s.staked && (s.surface === 'grass' || s.surface === 'gravel'))
    .map((strip) => {
      const rng = random(strip.z + 713)
      const blades = new T.BufferGeometry()
      blades.setDrawRange(0, 0)
      const center = new T.Vector3(strip.x, strip.y, strip.z)
      blades.boundingSphere = new T.Sphere(center, strip.length / 2 + 75)
      const mesh = new T.Mesh(blades, material)
      mesh.renderOrder = worldOrder.vegetation
      mesh.userData.shoulderGrass = true
      mesh.matrixAutoUpdate = false
      mesh.matrixWorldAutoUpdate = false
      mesh.visible = false
      scene.add(mesh)
      meshes.push(mesh)
      let positions: T.BufferAttribute | undefined
      let hues: T.BufferAttribute | undefined
      let i = 0
      let k = 0
      return (p: T.Vector3) => {
        mesh.visible = !buried && center.distanceToSquared(p) < 740 ** 2
        if (!mesh.visible || i === clumps) return
        if (!positions || !hues) {
          positions = new T.BufferAttribute(new Float32Array(clumps * vertices * 3), 3)
          hues = new T.BufferAttribute(new Uint8Array(clumps * vertices * 4), 4, true)
          blades.setIndex(indices ??= crownIndices())
          blades.setAttribute('position', positions)
          blades.setAttribute('color', hues)
        }
        const start = k
        const end = Math.min(clumps, i + 360)
        for (; i < end; i++) {
          const across = (strip.width / 2 + rng() ** 2 * 27) * (rng() < 0.5 ? -1 : 1)
          const { x, z } = localPoint(strip, across, (rng() - 0.5) * (strip.length + 48))
          if (apron(x, z) < 2) continue
          const y = altitude(x, z) - burial
          if (y < 1) continue
          const h = 0.14 + rng() ** 2 * 0.32
          const patch = Math.sin(x * 0.64 + z * 0.13) + Math.sin(z * 1.26 - x * 0.45)
          const dry = 0.33 + patch * 0.15 + (rng() - 0.5) * 0.5
          const light = 0.72 + rng() * 0.32
          const angle = rng() * Math.PI * 2
          // Crown corners are a quarter turn apart.
          let rootX = Math.sin(angle - Math.PI / 4), rootZ = Math.cos(angle - Math.PI / 4)
          for (let j = 0; j < 4; j++) {
            const outer = j % 2 === 0
            const axis = angle + j * Math.PI / 2
            const a = axis + (rng() - 0.5) * 1.12
            const sx = Math.sin(a), sz = Math.cos(a)
            const radius = 0.009 + rng() * 0.007
            const height = h * (0.68 + rng() * 0.48)
            const lean = height * (outer ? 0.46 + rng() * 0.48 : 0.1 + rng() * 0.25)
            const age = 1 - rng()
            const straw = age > 1 - dry + (outer ? -0.16 : 0.14)
            const tint = straw ? strawColor : greenColor
            const red = tint.r * light, green = tint.g * light, blue = tint.b * light
            positions.setXYZ(k + j, x + rootX * radius, y, z + rootZ * radius)
            const nextX = rootZ
            rootZ = -rootX
            rootX = nextX
            hues.setXYZW(k + j, red * 0.18, green * 0.23, blue * 0.21, 0)
            if (outer) {
              // Older straw hangs further over the head of the shoot.
              const arc = 0.47 + 0.11 * age
              const reach = lean * (arc - 0.14 - 0.07 * age)
              const u = x + sx * reach, v = z + sz * reach
              const rise = height * arc, w = radius * 0.55
              positions.setXYZ(k + 8 + j, u - sz * w, y + rise, v + sx * w)
              positions.setXYZ(k + 9 + j, u + sz * w, y + rise, v - sx * w)
              hues.setXYZW(k + 8 + j, red * 0.64, green * 0.73, blue * 0.68, rise - burial)
              hues.setXYZW(k + 9 + j, red, green, blue, rise - burial)
            }
            positions.setXYZ(k + 4 + j, x + sx * lean + 0.055 * height, y + height, z + sz * lean)
            hues.setXYZW(k + 4 + j, red * 1.49, green * 1.28, blue * 1.05, height - burial)
          }
          k += vertices
        }
        if (k === start) return
        blades.setDrawRange(0, k / vertices * tuft.length)
        for (const a of [positions, hues]) {
          a.addUpdateRange(start * a.itemSize, (k - start) * a.itemSize)
          a.needsUpdate = true
        }
      }
    })
  const update = (p: T.Vector3) => {
    for (const plot of plots) plot(p)
  }
  const season = (s: Season) => {
    buried = s.frozenLakes
    material.color.setHex(s.foliageTint)
    for (const mesh of meshes) {
      if (buried) mesh.visible = false
    }
  }
  return Object.assign(update, { season })
}
