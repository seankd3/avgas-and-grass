import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { lapPose } from '../cockpit/pilot'
import { strips } from '../land'
import { bake, box, group, mesh, rod } from '../shapes'
import { chart, chartGrid } from './chart'
import { height, width } from './course'

export function kneeboard(parent: T.Group) {
  const strap = new T.MeshStandardMaterial({ color: 0x282521, roughness: 0.94, fog: false })
  const alloy = new T.MeshStandardMaterial({ color: 0xb6b5a8, roughness: 0.42, metalness: 0.45, fog: false })
  const board = group(parent)
  const fixed = group(board)
  const leather = new T.MeshStandardMaterial({ color: 0x613a25, roughness: 0.75, fog: false })
  const thread = new T.MeshStandardMaterial({ color: 0xb09b71, fog: false })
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
  const wood = new T.MeshStandardMaterial({ color: 0xd7932c, fog: false })
  rod(fixed, wood, [0.119, -0.059, 0.01], [0.119, 0.095, 0.01], 0.0042, 0.0042, 6)
  rod(fixed, thread, [0.119, -0.073, 0.01], [0.119, -0.059, 0.01], 0.0008, 0.0042)
  rod(fixed, alloy, [0.119, 0.091, 0.01], [0.119, 0.101, 0.01], 0.0044)
  for (const y of [-0.035, 0.062]) box(fixed, leather, 0.118, y, 0.01, 0.014, 0.018, 0.012)
  bake(fixed, true)

  const paper = new T.MeshStandardMaterial({ color: 0xf2e6c7, roughness: 1, fog: false })
  const face = mesh(board, new T.PlaneGeometry(0.216, 0.27), paper, 0, -0.002, 0.0083)
  const plot = group(board, 0, -0.002, 0.009)
  plot.scale.setScalar(0.216 / width)
  const magenta = new T.MeshBasicMaterial({ color: 0xc00456, transparent: true, opacity: 0.79, fog: false })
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
    lapPose(board, lift)
  }
  return { pose, route }
}
