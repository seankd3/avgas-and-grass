import * as T from 'three'
import { altitude, apron, localPoint, random, strips } from '../land'

// Fill a single buffer per strip in small increments on approach. Leave
// bare rock, coastal sand and the glacier free of grasses.
export function shoulders(scene: T.Scene) {
  const material = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })
  const tint = new T.Color()
  const plots = strips
    .filter((s) => s.surface === 'grass' || s.surface === 'gravel')
    .map((strip) => {
      const count = 13000,
        rng = random(strip.z + 713)
      const blades = new T.BufferGeometry()
      const positions = new T.BufferAttribute(new Float32Array(count * 27), 3)
      const hues = new T.BufferAttribute(new Float32Array(count * 27), 3)
      blades.setAttribute('position', positions)
      blades.setAttribute('color', hues)
      blades.setDrawRange(0, 0)
      const center = new T.Vector3(strip.x, strip.y, strip.z)
      blades.boundingSphere = new T.Sphere(center, strip.length / 2 + 75)
      const mesh = new T.Mesh(blades, material)
      mesh.renderOrder = 2
      mesh.matrixAutoUpdate = false
      mesh.matrixWorldAutoUpdate = false
      scene.add(mesh)
      let i = 0,
        k = 0
      return (p: T.Vector3) => {
        mesh.visible = center.distanceToSquared(p) < 740 ** 2
        if (!mesh.visible || i === count) return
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
            const dx = 0.036 * Math.cos(i + j),
              dz = 0.036 * Math.sin(i + j)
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
  return (p: T.Vector3) => {
    for (const plot of plots) plot(p)
  }
}
