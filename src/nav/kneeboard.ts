import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { canvas, texture } from '../cockpit/materials'
import { random, strips } from '../land'
import { bake, box, group, mesh, rod, sphere } from '../shapes'
import { chart, chartGrid } from './chart'
import { height, width } from './course'

function lap(parent: T.Group, strap: T.Material, metal: T.Material) {
  const legs = group(parent)
  const twill = canvas(256)
  const rng = random(160)
  for (let i = 0; i < 256; i++) {
    twill.fillStyle = i % 3 ? '#555441' : '#424133'
    twill.fillRect(0, i, 256, 1)
    twill.fillStyle = '#15161220'
    for (let j = 0; j < 70; j++) twill.fillRect(rng() * 256, i, 1 + rng() * 6, 1)
  }
  const cloth = new T.MeshStandardMaterial({ map: texture(twill), roughness: 1 })
  const seam = new T.MeshStandardMaterial({ color: 0x77725b })
  // Join the thighs under the jacket hem and lap belt.
  sphere(legs, cloth, 0, 0.139, 0.084, 0.237, 0.107, 0.146)
  const jacket = new T.MeshStandardMaterial({ color: 0x523924, roughness: 0.86 })
  sphere(legs, jacket, 0, 0.227, 0.146, 0.236, 0.116, 0.117)
  rod(legs, strap, [-0.204, 0.227, 0.087], [0.204, 0.227, 0.087], 0.026)
  box(legs, metal, 0, 0.248, 0.066, 0.068, 0.018, 0.048)
  for (const side of [-1, 1]) {
    const leg = group(legs, side * 0.146, 0.14, -0.17)
    leg.rotation.y = -side * 0.08
    rod(leg, cloth, [0, -0.01, 0.247], [0, 0, -0.226], 0.103, 0.087, 28)
    sphere(leg, cloth, 0, 0, -0.226, 0.087, 0.087, 0.094)
    rod(leg, cloth, [0, 0, -0.228], [0, -0.29, -0.417], 0.086, 0.061, 24)
    sphere(leg, strap, 0, -0.32, -0.455, 0.069, 0.103, 0.102)
    rod(leg, seam, [side * 0.082, 0.054, 0.27], [side * 0.071, 0.05, -0.23], 0.002)
    for (let i = 0; i < 7; i++) {
      const crease = sphere(leg, cloth, 0, 0.002, -0.193 + i * 0.049, 0.092, 0.092 + i * 0.001, 0.026)
      crease.rotation.y = (rng() - 0.5) * 1.4
    }
  }
  for (const z of [-0.292, -0.142]) {
    rod(legs, strap, [0.15, 0.14, z - 0.022], [0.15, 0.14, z + 0.022], 0.105, 0.105, 28)
    box(legs, metal, 0.244, 0.189, z, 0.014, 0.026, 0.053)
  }
  box(legs, strap, 0.15, 0.243, -0.217, 0.186, 0.009, 0.217)
  bake(legs, true)
}

export function kneeboard(parent: T.Group) {
  const strap = new T.MeshStandardMaterial({ color: 0x282521, roughness: 0.94 })
  const alloy = new T.MeshStandardMaterial({ color: 0xb6b5a8, roughness: 0.42, metalness: 0.45 })
  lap(parent, strap, alloy)
  const board = group(parent)
  const fixed = group(board)
  const leather = new T.MeshStandardMaterial({ color: 0x613a25, roughness: 0.75 })
  const thread = new T.MeshStandardMaterial({ color: 0xb09b71 })
  mesh(fixed, new RoundedBoxGeometry(0.236, 0.306, 0.012, 2, 0.005), leather)
  for (const side of [-1, 1]) {
    for (let i = -21; i <= 21; i++) {
      box(fixed, thread, side * 0.113, i * 0.0068, 0.006, 0.001, 0.004, 0.0006)
    }
    rod(fixed, alloy, [side * 0.043, 0.144, 0.009], [side * 0.043, 0.144, 0.017], 0.004)
  }
  // Nickel spring clip, stacked pages and the pencil in the side loops.
  box(fixed, thread, 0, -0.003, 0.007, 0.218, 0.272, 0.002).rotation.z = -0.012
  rod(fixed, alloy, [-0.052, 0.144, 0.014], [0.052, 0.144, 0.014], 0.005)
  box(fixed, alloy, 0, 0.133, 0.013, 0.088, 0.019, 0.003).rotation.x = 0.28
  rod(fixed, strap, [-0.046, 0.123, 0.011], [0.046, 0.123, 0.011], 0.002)
  const wood = new T.MeshStandardMaterial({ color: 0xd7932c })
  rod(fixed, wood, [0.119, -0.059, 0.01], [0.119, 0.095, 0.01], 0.0042, 0.0042, 6)
  rod(fixed, thread, [0.119, -0.073, 0.01], [0.119, -0.059, 0.01], 0.0008, 0.0042)
  rod(fixed, alloy, [0.119, 0.091, 0.01], [0.119, 0.101, 0.01], 0.0044)
  for (const y of [-0.035, 0.062]) box(fixed, leather, 0.118, y, 0.01, 0.014, 0.018, 0.012)
  bake(fixed, true)

  const paper = new T.MeshStandardMaterial({ color: 0xf2e6c7, roughness: 1 })
  const face = mesh(board, new T.PlaneGeometry(0.216, 0.27), paper, 0, -0.002, 0.0083)
  const plot = group(board, 0, -0.002, 0.009)
  plot.scale.setScalar(0.216 / width)
  const magenta = new T.MeshBasicMaterial({ color: 0xc00456, transparent: true, opacity: 0.79 })
  const line = mesh(plot, new T.PlaneGeometry(10, 1), magenta)
  const mark = mesh(plot, new T.RingGeometry(35, 41, 48), magenta)
  const { project } = chartGrid
  let disposed = false
  paper.addEventListener('dispose', () => { disposed = true })
  face.visible = false
  chart().then(({ sheet: bitmap }) => {
    if (disposed) return
    const map = new T.Texture(bitmap)
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    map.needsUpdate = true
    // ImageBitmap is top-down and ignores WebGL's UNPACK_FLIP_Y.
    const uv = face.geometry.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
    paper.color.set(0xffffff)
    paper.map = paper.emissiveMap = map
    paper.emissive.set(0x888888)
    paper.needsUpdate = true
    face.visible = true
  }).catch(error => console.error('Sectional printing failed', error))

  function route(from: number, to: number) {
    const a = project(strips[from]), b = project(strips[to])
    const dx = b.x - a.x, dy = a.y - b.y
    const length = Math.hypot(dx, dy)
    line.visible = length > 70
    line.position.set((a.x + b.x - width) / 2, (height - a.y - b.y) / 2, 0)
    line.scale.y = Math.max(0, length - 70)
    line.rotation.z = Math.atan2(-dx, dy)
    mark.position.set(b.x - width / 2, height / 2 - b.y, 0)
  }
  function pose(lift: number, plotted: boolean) {
    plot.visible = plotted && face.visible
    // Raised, the chart is held low and to the right like a real kneeboard read in flight, below the
    // windshield, so the pilot can keep flying while glancing down at it.
    board.position.set(0.154 - lift * 0.03, 0.254 + lift * 0.29, -0.212 - lift * 0.13)
    board.rotation.set(-1.49 + lift * 0.92, -0.08 - lift * 0.18, 0.025 - lift * 0.02)
  }
  return { pose, route }
}
