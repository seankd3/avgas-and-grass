import * as T from 'three'
import { loft } from '../airframe/skin'
import { random } from '../land'
import { bake, box, group, rod, sphere } from '../shapes'
import { canvas, texture } from './materials'

// Navigation's hinged chart sits on the career clipboard. Both use this
// resting transform so the chart can lift away without cutting the load sheet.
export function lapPose(board: T.Group, lift: number) {
  board.position.set(0.154 - lift * 0.03, 0.254 + lift * 0.29, -0.212 - lift * 0.13)
  board.rotation.set(-1.49 + lift * 0.92, -0.08 - lift * 0.18, 0.025 - lift * 0.02)
}

function twill() {
  const c = canvas(256)
  const rand = random(160)
  const data = c.createImageData(256, 256)
  for (let y = 0; y < 256; y++)
    for (let x = 0; x < 256; x++) {
      const thread = ((x + (y >> 1)) % 4 ? 0 : 19) + 27 * rand()
      const fade = 17 * Math.cos((x * Math.PI) / 32) * Math.sin((y * Math.PI) / 64)
      const v = 80 + thread + fade
      data.data.set([v, v - 3, v - 23, 255], 4 * (y * 256 + x))
    }
  c.putImageData(data, 0, 0)
  const map = texture(c)
  map.wrapS = map.wrapT = T.RepeatWrapping
  return new T.MeshStandardMaterial({ map, bumpMap: map, bumpScale: 0.00012, roughness: 0.98 })
}

export function pilot(body: T.Group) {
  const cloth = twill()
  const metal = new T.MeshStandardMaterial({ color: 0xc4bca8, metalness: 0.47, roughness: 0.38 })
  const strap = new T.MeshStandardMaterial({ color: 0x282521, roughness: 0.9 })
  const seam = new T.MeshStandardMaterial({ color: 0x948b68, roughness: 0.93 })
  const hide = new T.MeshStandardMaterial({ color: 0x583c28, roughness: 0.79 })
  sphere(body, cloth, 0, 0.12, 0.084, 0.224, 0.097, 0.146)
  sphere(body, hide, 0, 0.227, 0.146, 0.223, 0.116, 0.117)
  box(body, strap, 0, 0.229, 0.057, 0.405, 0.014, 0.051)
  box(body, metal, 0, 0.24, 0.057, 0.075, 0.014, 0.058)
  box(body, strap, 0, 0.248, 0.057, 0.048, 0.006, 0.041)
  for (const side of [-1, 1]) {
    const leg = group(body, side * 0.146, 0.124, -0.17)
    // Sections down the thigh, around the bent knee and into the boot.
    // Rotate the section plane with the shin to avoid a seam at the knee.
    const rings = [
      [0.25, -0.023, 0.102, 0],
      [0.153, -0.01, 0.093, 0],
      [0.105, -0.006, 0.096, 0],
      [0.052, -0.005, 0.093, 0],
      [-0.054, 0, 0.089, 0],
      [-0.107, 0.005, 0.09, 0],
      [-0.16, 0.01, 0.085, 0.06],
      [-0.208, 0.012, 0.085, 0.32],
      [-0.244, 0, 0.082, 0.68],
      [-0.27, -0.038, 0.078, 1],
      [-0.302, -0.099, 0.075, 1.1],
      [-0.34, -0.18, 0.07, 1.1],
      [-0.363, -0.226, 0.065, 1.1],
      [-0.375, -0.25, 0.073, 1.1],
      [-0.38, -0.26, 0.065, 1.1],
    ]
    loft(leg, cloth, rings.length, 25, (i, j) => {
      const [z, y, radius, bend] = rings[i]
      const a = (Math.PI * j) / 12
      const r = radius + 0.003 * Math.sin(6 * a + i * 2.1) + 0.002 * Math.sin(3 * a - i)
      const h = Math.sin(a) * r
      return [Math.cos(a) * r, y + h * Math.cos(bend), z - h * Math.sin(bend), j / 12, i / 5]
    })
    for (const dx of [0.067, 0.07])
      rod(leg, seam, [side * (dx + 0.008), 0.049, 0.15], [side * dx, 0.064, -0.205], 0.00085, 0.00085, 5)
    const boot = group(leg, 0, -0.299, -0.356)
    boot.rotation.x = 0.47
    sphere(boot, hide, 0, 0, 0, 0.058, 0.064, 0.121)
    sphere(boot, strap, 0, -0.041, 0, 0.059, 0.025, 0.128)
    for (let j = 0; j < 5; j++) {
      const z = -0.079 + j * 0.017
      rod(boot, seam, [-0.032, 0.045, z], [0.032, 0.045, z + 0.012], 0.002, 0.002, 6)
    }
  }
  for (const z of [-0.292, -0.142]) {
    rod(body, strap, [0.146, 0.128, z - 0.022], [0.146, 0.128, z + 0.022], 0.099, 0.099, 24)
    box(body, metal, 0.24, 0.161, z, 0.014, 0.026, 0.053)
  }
  bake(body, true)
}
