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
  vertexIndex,
} from 'three/tsl'
import { altitude, apron, localPoint, random, strips } from '../land'
import type { Season } from '../wilderness/seasons'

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
    // Three vertices per blade; only tip vertex (index % 3 === 2) bends in propwash.
    If(uWash.z.greaterThan(float(0.001)).and(vertexIndex.mod(3).equal(2)), () => {
      const delta = pos.xz.sub(uWash.xy)
      const d = dot(delta, uAft)
      const side = dot(delta, vec2(uAft.y, uAft.x.negate()))
      const rawBend = smoothstep(float(0), float(1.6), d)
        .mul(float(1).sub(smoothstep(float(4), float(16), d)))
        .mul(float(1).sub(smoothstep(float(0.62), float(1.45).add(d.mul(0.23)), abs(side))))
        .mul(uWash.z)
      const bend = rawBend.mul(float(0.83).add(sin(d.mul(3.2).sub(uWash.w.mul(21)).add(side.mul(2))).mul(0.17)))
      pos.xz.addAssign(uAft.mul(bend.mul(0.3)))
      pos.y.subAssign(bend.mul(0.28))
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
  const tint = new T.Color()
  let buried = false
  const meshes: T.Mesh[] = []
  const plots = strips
    .filter((s) => !s.staked && (s.surface === 'grass' || s.surface === 'gravel'))
    .map((strip) => {
      const count = 13000
      const bladesPerClump = 4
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
        if (!mesh.visible || i === count) return
        if (!positions || !hues) {
          positions = new T.BufferAttribute(new Float32Array(count * bladesPerClump * 9), 3)
          hues = new T.BufferAttribute(new Float32Array(count * bladesPerClump * 9), 3)
          blades.setAttribute('position', positions)
          blades.setAttribute('color', hues)
        }
        const start = k
        const end = Math.min(count, i + 360)
        for (; i < end; i++) {
          const across = (strip.width / 2 + rng() ** 2 * 27) * (rng() < 0.5 ? -1 : 1)
          const { x, z } = localPoint(strip, across, (rng() - 0.5) * (strip.length + 48))
          const y = altitude(x, z) - 0.045
          if (apron(x, z) < 2 || y < 1) continue
          // Broken clumps of sedge and dry straw. Offset each root and vary
          // the taper instead of repeating an identical dark, three-prong fan.
          const h = 0.14 + rng() ** 2 * 0.32
          const patch = Math.sin(x * 0.64 + z * 0.13) + Math.sin(z * 1.26 - x * 0.45)
          tint.setHex(rng() < 0.33 + patch * 0.15 ? 0xc3a467 : 0x878342)
          tint.multiplyScalar(0.64 + rng() * 0.4)
          const angle = rng() * Math.PI * 2
          for (let j = 0; j < bladesPerClump; j++) {
            const a = angle + j * 2.4
            const sx = Math.sin(a), sz = Math.cos(a)
            const root = rng() * 0.135, radius = 0.011 + rng() * 0.013
            const u = x + root * sx, v = z + root * sz
            const height = h * (0.62 + rng() * 0.55)
            const lean = height * (0.16 + rng() * 0.56)
            positions.setXYZ(k, u - sz * radius, y, v + sx * radius)
            positions.setXYZ(k + 1, u + sz * radius, y, v - sx * radius)
            positions.setXYZ(k + 2, u + sx * lean + 0.055 * height, y + height, v + sz * lean)
            const tip = 1.04 + 0.38 * rng()
            hues.setXYZ(k++, tint.r * 0.26, tint.g * 0.28, tint.b * 0.32)
            hues.setXYZ(k++, tint.r * 0.39, tint.g * 0.42, tint.b * 0.4)
            hues.setXYZ(k++, tint.r * tip, tint.g * tip, tint.b * tip * 0.9)
          }
        }
        blades.setDrawRange(0, k)
        for (const a of [positions, hues]) {
          a.addUpdateRange(start * 3, (k - start) * 3)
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
