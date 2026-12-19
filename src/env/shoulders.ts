import * as T from 'three'
import { altitude, apron, localPoint, random, strips } from '../land'
import type { Season } from '../wilderness/seasons'

function uprightGrass(shader: T.WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <beginnormal_vertex>',
    'vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );',
  )
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <normal_fragment_maps>',
    `#include <normal_fragment_maps>
    // Both faces of every grass blade share the upward ground normal.
    normal *= faceDirection;`,
  )
}

// Fill a single buffer per strip in small increments on approach. Leave
// bare rock, coastal sand and the glacier free of grasses.
export function shoulders(scene: T.Scene) {
  const material = new T.MeshLambertMaterial({
    vertexColors: true,
    side: T.DoubleSide,
  })
  material.customProgramCacheKey = () => 'shoulder-grass'
  material.userData.baseCompile = uprightGrass
  material.onBeforeCompile = uprightGrass
  const tint = new T.Color()
  let buried = false
  const meshes: T.Mesh[] = []
  const plots = strips
    .filter((s) => !s.staked && (s.surface === 'grass' || s.surface === 'gravel'))
    .map((strip) => {
      const count = 13000,
        rng = random(strip.z + 713)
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
      let positions: T.BufferAttribute | undefined,
        hues: T.BufferAttribute | undefined
      let i = 0,
        k = 0
      return (p: T.Vector3) => {
        mesh.visible = !buried && center.distanceToSquared(p) < 740 ** 2
        if (!mesh.visible || i === count) return
        if (!positions || !hues) {
          positions = new T.BufferAttribute(new Float32Array(count * 27), 3)
          hues = new T.BufferAttribute(new Float32Array(count * 27), 3)
          blades.setAttribute('position', positions)
          blades.setAttribute('color', hues)
        }
        const start = k,
          end = Math.min(count, i + 360)
        for (; i < end; i++) {
          const across = (strip.width / 2 + rng() ** 2 * 27) * (rng() < 0.5 ? -1 : 1)
          const { x, z } = localPoint(strip, across, (rng() - 0.5) * (strip.length + 48))
          const y = altitude(x, z) - 0.045
          if (apron(x, z) < 2 || y < 1) continue
          const h = 0.11 + rng() ** 2 * 0.48
          tint.setHex(rng() < 0.25 ? 0xb39b54 : 0x777332).multiplyScalar(0.64 + rng() * 0.5)
          for (let j = -1; j <= 1; j++) {
            // Thin blades diverge at different heights. Preserve the
            // third vertex as the free tip for the prop wash shader.
            const phase = i * 2.4 + j * 1.73
            const breadth = 0.012 + 0.004 * Math.sin(phase)
            const dx = breadth * Math.cos(phase), dz = breadth * Math.sin(phase)
            const length = h * (0.82 + 0.18 * Math.cos(phase * 3.7))
            positions.setXYZ(k, x - dx, y, z - dz)
            positions.setXYZ(k + 1, x + dx, y, z + dz)
            positions.setXYZ(k + 2, x + j * length * 0.35, y + length, z + length * 0.31 * Math.sin(phase))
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
      if (mesh.material instanceof T.MeshLambertMaterial) mesh.material.color.setHex(s.foliageTint)
    }
  }
  return Object.assign(update, { season })
}
