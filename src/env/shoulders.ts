import { worldOrder } from './drawOrder'
import * as T from 'three'
import { MeshBasicNodeMaterial, MeshLambertNodeMaterial } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  dot,
  float,
  Fn,
  If,
  mat3,
  max,
  normalize,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl'
import { altitude, apron, localPoint, random, strips, type Strip } from '../land'
import type { Season } from '../wilderness/seasons'

const clumps = 13000
const batch = 360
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
export function createShoulderGrassMaterial(close = false) {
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
    let exposed = vertexColor().a
    if (close) {
      const root = attribute('tuft', 'vec4')
      const axis = attribute('axis', 'vec4')
      const f = nearFade().toVar()
      const scale = root.w.mul(f)
      const side = pos.z.mul(axis.w)
      const x = pos.x.mul(axis.x).sub(side.mul(axis.y))
      const z = pos.x.mul(axis.y).add(side.mul(axis.x))
      const y = pos.y.mul(scale).sub(float(1).sub(f).mul(0.026)).toVar()
      pos.assign(root.xyz.add(vec3(x.mul(scale), y, z.mul(scale))))
      exposed = max(float(0), y)
    }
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

// The near ring uses one small, reusable rosette. Each leaf bends from a
// shaded sheath to a lighter, twisted edge and a tapering tip.
function rosette() {
  const rng = random(1706), xyz: number[] = [], rgb: number[] = [], indices: number[] = []
  const green = new T.Color(0x839348), straw = new T.Color(0xbc934f)
  for (let i = 0; i < 8; i++) {
    const a = i * 2.4, dx = Math.cos(a), dz = Math.sin(a), old = i % 3 === 0
    const tint = old ? straw : green
    const height = 0.08 + 0.13 * rng(), reach = (old ? 0.11 : 0.035) + rng() * 0.055
    const start = 0.003 + rng() * 0.014, width = 0.0026 + rng() * 0.0026
    const twist = (rng() - 0.5) * 0.046
    const steps = old ? 5 : 4
    for (let j = 0; j <= steps; j++) {
      const t = j / steps, r = start + reach * t * t
      const y = -0.017 + height * t * (1.55 - t * (old ? 1.04 : 0.52))
      const k = xyz.length / 3
      const w = width * (1 - 0.8 * t * t)
      for (const side of j === steps ? [0] : [-1, 1]) {
        const lateral = twist * t * t + side * w
        const shade = (0.085 + t * 0.97) * (1 + side * 0.21)
        xyz.push(r * dx - dz * lateral, y, r * dz + dx * lateral)
        rgb.push(tint.r * shade, tint.g * shade, tint.b * shade)
      }
      if (j) indices.push(k - 2, k - 1, k)
      if (j && j < steps) indices.push(k, k - 1, k + 1)
    }
  }
  const g = new T.InstancedBufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  g.setIndex(indices)
  return g
}

type Verge = { mesh: T.Mesh; strip: Strip; low: number; high: number }
const nearRange = 14, meadowWidth = 27, extension = 24
function nearFade() {
  const delta = attribute('tuft', 'vec4').xyz.sub(cameraPosition)
  return float(1).sub(smoothstep(float(36), float(nearRange ** 2), dot(delta, delta)))
}

// A single pair of small draws follows the camera. The extra 2 m margin
// keeps the compact list valid across ordinary movement between refills.
function nearGrass(scene: T.Scene, plots: Verge[], field: MeshLambertNodeMaterial) {
  // Ranged version updates only. DynamicDrawUsage would upload the full
  // backing arrays even when the camera and list are stationary.
  const roots = new T.InstancedBufferAttribute(new Float32Array(clumps * 4), 4)
  const axes = new T.InstancedBufferAttribute(new Float32Array(clumps * 4), 4)
  const leaves = rosette()
  const plane = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2)
  const shade = new T.InstancedBufferGeometry()
  shade.index = plane.index
  shade.attributes = plane.attributes
  const material = createShoulderGrassMaterial(true)
  material.color = field.color
  material.userData.propwash.wash.value = field.userData.propwash.wash.value
  material.userData.propwash.aft.value = field.userData.propwash.aft.value
  const cover = new MeshBasicNodeMaterial({ color: 0x100c06, transparent: true, depthWrite: false, fog: false })
  const strength = varying(float(0))
  cover.positionNode = Fn(() => {
    const root = attribute('tuft', 'vec4')
    const f = nearFade().toVar()
    strength.assign(f.mul(attribute('axis', 'vec4').z))
    // Stay close to the soil to avoid a dark stripe across the stems.
    // Leave more depth clearance only at the outer edge of the fade.
    const lift = float(0.00019).add(float(1).sub(f).mul(0.0012))
    return root.xyz.add(positionLocal.mul(vec3(0.115, 0, 0.145)).mul(root.w)).add(vec3(0, lift, 0))
  })()
  cover.opacityNode = Fn(() => {
    const p = uv().mul(2).sub(1)
    const falloff = max(float(0), float(1).sub(dot(p, p)))
    return falloff.mul(falloff).mul(falloff).mul(strength).mul(0.6)
  })()
  const blades = new T.Mesh(leaves, material), contact = new T.Mesh(shade, cover)
  blades.renderOrder = worldOrder.vegetation
  for (const mesh of [blades, contact]) {
    mesh.geometry.setAttribute('tuft', roots)
    mesh.geometry.setAttribute('axis', axes)
    mesh.geometry.instanceCount = 0
    mesh.userData.precompile = 'both'
    mesh.frustumCulled = false
    mesh.visible = false
    scene.add(mesh)
  }
  const last = new T.Vector3(Infinity, 0, 0)
  let previous: T.Mesh | undefined, length = 0
  return (p?: T.Vector3) => {
    blades.visible = contact.visible = false
    if (!p) return
    const active = plots.find(v => v.mesh.visible)
    if (!active || p.y < active.low - nearRange - 1 || p.y > active.high + nearRange + 1) return
    const { mesh: plot, strip } = active
    // Cull the open runway and distant approaches before touching a single blade.
    const dx = p.x - strip.x, dz = p.z - strip.z
    const side = Math.abs(dx * strip.cos + dz * strip.sin) - strip.width / 2
    const end = Math.abs(dz * strip.cos - dx * strip.sin) - strip.length / 2
    if (side < -nearRange - 1 || side > nearRange + meadowWidth + 1 || end > nearRange + extension + 1) return
    const { attributes, drawRange } = plot.geometry
    if (plot !== previous || last.distanceToSquared(p) > 4) {
      previous = plot
      length = 0
      last.copy(p)
      leaves.instanceCount = shade.instanceCount = 0
    }
    if (length !== drawRange.count) {
      // Append new growth in place when the camera hasn't left the guard band.
      const v = attributes.position.array
      let n = leaves.instanceCount
      for (let i = length / tuft.length; i < drawRange.count / tuft.length; i++) {
        const k = i * vertices * 3, z = v[k + 2]
        if (Math.abs(z - last.z) > nearRange + 2) continue
        const x = v[k], y = v[k + 1] + burial
        if ((x - last.x) ** 2 + (y - last.y) ** 2 + (z - last.z) ** 2 > (nearRange + 2) ** 2) continue
        const scale = 0.54 + (v[k + 13] - v[k + 1]) * 1.9
        roots.setXYZW(n, x, y, z, scale)
        const shape = 0.72 + (v[k + 16] - v[k + 1]) * 1.17
        axes.setXYZW(n, Math.cos(i * 2.4), Math.sin(i * 2.4), Math.abs(y - strip.y) < 0.001 ? 1 : 0, shape)
        n++
      }
      length = drawRange.count
      leaves.instanceCount = shade.instanceCount = n
      if (n) for (const a of [roots, axes]) {
        a.clearUpdateRanges()
        a.addUpdateRange(0, n * a.itemSize)
        a.needsUpdate = true
      }
    }
    blades.visible = contact.visible = leaves.instanceCount > 0
  }
}

export function shoulders(scene: T.Scene) {
  const material = createShoulderGrassMaterial()
  // Convert the two blade colours to linear light once for all plots.
  const strawColor = new T.Color(0xc09a5e), greenColor = new T.Color(0x85914a)
  let indices: T.BufferAttribute | undefined
  let buried = false
  let pending: (() => void) | undefined
  const verges: Verge[] = []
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
      const verge = { mesh, strip, low: Infinity, high: -Infinity }
      verges.push(verge)
      let positions: T.BufferAttribute | undefined
      let hues: T.BufferAttribute | undefined
      let i = 0
      let k = 0
      let crown = 0, row = 0
      let low = Infinity, high = -Infinity
      const ready: { k: number; low: number; high: number }[] = []
      const grow = (end: number) => {
        if (!positions || !hues) {
          positions = new T.BufferAttribute(new Float32Array(clumps * vertices * 3), 3)
          hues = new T.BufferAttribute(new Uint8Array(clumps * vertices * 4), 4, true)
          blades.setIndex(indices ??= crownIndices())
          blades.setAttribute('position', positions)
          blades.setAttribute('color', hues)
        }
        for (; i < end; i++) {
          // Tussocks spread along the unruly lip of the gravel. Keep
          // scattered single shoots in the wider meadow beyond it.
          const shoot = i % 4
          const seed = rng(), side = rng() < 0.5 ? -1 : 1, along = rng() - 0.5
          if (shoot === 0 || shoot === 3) {
            row = along * (strip.length + 2 * extension)
            const offset = shoot === 0 ? 0.86 + 0.43 * Math.sin(row * 0.68 + side) + seed ** 2 * 5.5 : seed ** 2 * meadowWidth
            crown = side * (strip.width / 2 + offset)
          }
          const spread = shoot === 1 ? 0.08 : shoot === 2 ? 0.17 : 0
          const { x, z } = localPoint(strip, crown + side * seed * spread, row + along * spread * 2.5)
          if (apron(x, z) < 2) continue
          const y = altitude(x, z) - burial
          if (y < 1) continue
          low = Math.min(low, y)
          high = Math.max(high, y)
          const patch = Math.sin(x * 0.64 + z * 0.13) + Math.sin(z * 1.26 - x * 0.45)
          const h = (0.16 + rng() ** 2 * 0.28) * (1 - patch * 0.09)
          const dry = 0.33 + patch * 0.21 + (rng() - 0.5) * 0.28
          const drift = 0.14 + patch * 0.06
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
            const flare = outer ? 0.42 + rng() * 0.44 : 0.09 + rng() * 0.22
            const age = 1 - rng()
            const lean = height * flare * (0.8 + 0.52 * age)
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
              const rise = height * arc, w = radius * 0.55
              const u = x + sx * reach + drift * rise * 0.64, v = z + sz * reach
              positions.setXYZ(k + 8 + j, u - sz * w, y + rise, v + sx * w)
              positions.setXYZ(k + 9 + j, u + sz * w, y + rise, v - sx * w)
              hues.setXYZW(k + 8 + j, red * 0.64, green * 0.73, blue * 0.68, rise - burial)
              hues.setXYZW(k + 9 + j, red, green, blue, rise - burial)
            }
            positions.setXYZ(k + 4 + j, x + sx * lean + drift * height, y + height, z + sz * lean)
            hues.setXYZW(k + 4 + j, red * 1.49, green * 1.28, blue * 1.05, height - burial)
          }
          k += vertices
        }
      }
      // While the title is frozen, fill only the unused tail of the existing
      // buffers. Record each complete batch so we can still reveal it at the
      // original pace, with the same near-grass bounds and upload ranges.
      const prepare = () => {
        grow(Math.min(clumps, i + batch / 4))
        if (i % batch === 0 || i === clumps) ready.push({ k, low, high })
        if (i === clumps) pending = undefined
      }
      return (p: T.Vector3) => {
        mesh.visible = !buried && center.distanceToSquared(p) < 740 ** 2
        if (!mesh.visible || (i === clumps && !ready.length)) return
        const next = ready.shift()
        // On an immediate launch, finish just the current partial batch.
        if (!next) grow(Math.min(clumps, i + batch - i % batch))
        if (i < clumps) pending = prepare
        verge.low = next?.low ?? low
        verge.high = next?.high ?? high
        const start = blades.drawRange.count / tuft.length * vertices
        const end = next?.k ?? k
        if (end === start) return
        blades.setDrawRange(0, end / vertices * tuft.length)
        for (const a of [positions!, hues!]) {
          a.addUpdateRange(start * a.itemSize, (end - start) * a.itemSize)
          a.needsUpdate = true
        }
      }
    })
  const close = nearGrass(scene, verges, material)
  const update = (p: T.Vector3) => {
    pending = undefined
    for (const plot of plots) plot(p)
    close(p)
  }
  const season = (s: Season) => {
    buried = s.frozenLakes
    material.color.setHex(s.foliageTint)
    for (const { mesh } of verges) {
      if (buried) mesh.visible = false
    }
    if (buried) {
      pending = undefined
      close()
    }
  }
  return Object.assign(update, { season, prepare: () => pending?.() })
}
