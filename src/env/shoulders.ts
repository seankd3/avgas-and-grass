import * as T from 'three'
import { MeshLambertNodeMaterial } from 'three/webgpu'
import {
  abs,
  cameraViewMatrix,
  dot,
  faceDirection,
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
  material.normalNode = normalize(mat3(cameraViewMatrix).mul(vec3(0, 1, 0))).mul(faceDirection)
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
      const rng = random(strip.z + 713)
      const blades = new T.BufferGeometry()
      blades.setDrawRange(0, 0)
      const center = new T.Vector3(strip.x, strip.y, strip.z)
      blades.boundingSphere = new T.Sphere(center, strip.length / 2 + 75)
      const mesh = new T.Mesh(blades, material)
      mesh.renderOrder = 2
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
          positions = new T.BufferAttribute(new Float32Array(count * 27), 3)
          hues = new T.BufferAttribute(new Float32Array(count * 27), 3)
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
          const h = 0.11 + rng() ** 2 * 0.48
          tint.setHex(rng() < 0.25 ? 0xb39b54 : 0x777332).multiplyScalar(0.64 + rng() * 0.5)
          for (let j = -1; j <= 1; j++) {
            const dx = 0.036 * Math.cos(i + j)
            const dz = 0.036 * Math.sin(i + j)
            positions.setXYZ(k, x - dx, y, z - dz)
            positions.setXYZ(k + 1, x + dx, y, z + dz)
            positions.setXYZ(k + 2, x + j * h * 0.48, y + h, z + dz * 4)
            for (const b of [0.26, 0.26, 1.16]) hues.setXYZ(k++, tint.r * b, tint.g * b, tint.b * b)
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
