import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { canvas, texture } from '../cockpit/materials'
import { lapPose } from '../cockpit/pilot'
import { random, strips } from '../land'
import { bake, box, group, mesh, rod } from '../shapes'
import { chart, chartGrid } from './chart'
import type { SiteDiscovery } from '../wilderness/sites'
import { height, width } from './course'

// Worn cotton canvas, folded over the outboard edge and bar-tacked to the leather, stencilled
// STOW. Its thumb end is rubbed lighter and the stencil has half worn through.
function webbing() {
  const c = canvas(160, 136)
  const rng = random(83)
  c.fillStyle = '#6f6a4e'
  c.fillRect(0, 0, 160, 136)
  for (let y = 0; y < 136; y += 2) {
    c.fillStyle = y % 4 ? '#5d583f40' : '#8a856536'
    c.fillRect(0, y, 160, 1)
  }
  for (let x = 0; x < 160; x += 3) {
    c.fillStyle = '#4f4b3424'
    c.fillRect(x, 0, 1, 136)
  }
  const thumb = c.createRadialGradient(150, 68, 4, 150, 68, 70)
  thumb.addColorStop(0, '#a49d7a66')
  thumb.addColorStop(1, '#a49d7a00')
  c.fillStyle = thumb
  c.fillRect(0, 0, 160, 136)
  c.save()
  c.font = 'bold 50px sans-serif'
  c.textAlign = 'center'
  c.fillStyle = '#1f1d17d0'
  c.fillText('STOW', 92, 86, 112)
  c.globalCompositeOperation = 'destination-out'
  for (let i = 0; i < 260; i++) {
    c.fillStyle = `rgba(0,0,0,${0.25 + rng() * 0.5})`
    c.fillRect(40 + rng() * 112, 40 + rng() * 56, 1 + rng() * 4, 1 + rng() * 2)
  }
  c.restore()
  c.strokeStyle = '#b7ad83'
  c.lineWidth = 3
  c.setLineDash([6, 4])
  for (const x of [14, 26]) {
    c.beginPath()
    c.moveTo(x, 10)
    c.lineTo(x, 126)
    c.stroke()
  }
  c.setLineDash([])
  c.strokeStyle = '#3e3a2a'
  c.lineWidth = 2
  for (let i = 0; i < 26; i++) {
    const y = 4 + rng() * 128
    c.beginPath()
    c.moveTo(158, y)
    c.lineTo(160 - rng() * 7, y + rng() * 4 - 2)
    c.stroke()
  }
  return new T.MeshStandardMaterial({ map: texture(c), roughness: 0.93, fog: false })
}

export function kneeboard(parent: T.Group) {
  const alloy = new T.MeshStandardMaterial({ color: 0xb6b5a8, roughness: 0.42, metalness: 0.45, fog: false })
  const matte = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, fog: false })
  const tint = (m: T.Mesh, hex: number) => {
    const c = new T.Color(hex)
    const n = m.geometry.attributes.position.count
    const buf = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      buf[i * 3] = c.r
      buf[i * 3 + 1] = c.g
      buf[i * 3 + 2] = c.b
    }
    m.geometry.setAttribute('color', new T.BufferAttribute(buf, 3))
    return m
  }
  const board = group(parent)
  board.name = 'Kneeboard'
  const fixed = group(board)
  tint(mesh(fixed, new RoundedBoxGeometry(0.236, 0.306, 0.012, 2, 0.005), matte), 0x613a25)
  for (const side of [-1, 1]) {
    for (let i = -21; i <= 21; i++) {
      tint(box(fixed, matte, side * 0.113, i * 0.0068, 0.006, 0.001, 0.004, 0.0006), 0xb09b71)
    }
    rod(fixed, alloy, [side * 0.043, 0.144, 0.009], [side * 0.043, 0.144, 0.017], 0.004)
  }
  // Nickel spring clip, stacked pages and the pencil in the side loops.
  tint(box(fixed, matte, 0, -0.003, 0.007, 0.218, 0.272, 0.002), 0xb09b71).rotation.z = -0.012
  rod(fixed, alloy, [-0.052, 0.144, 0.014], [0.052, 0.144, 0.014], 0.005)
  box(fixed, alloy, 0, 0.133, 0.013, 0.088, 0.019, 0.003).rotation.x = 0.28
  tint(rod(fixed, matte, [-0.046, 0.123, 0.011], [0.046, 0.123, 0.011], 0.002), 0x282521)
  tint(rod(fixed, matte, [0.119, -0.059, 0.01], [0.119, 0.095, 0.01], 0.0042, 0.0042, 6), 0xd7932c)
  tint(rod(fixed, matte, [0.119, -0.073, 0.01], [0.119, -0.059, 0.01], 0.0008, 0.0042), 0xb09b71)
  rod(fixed, alloy, [0.119, 0.091, 0.01], [0.119, 0.101, 0.01], 0.0044)
  for (const y of [-0.035, 0.062]) tint(box(fixed, matte, 0.118, y, 0.01, 0.014, 0.018, 0.012), 0x613a25)
  bake(fixed, true)

  // The tab is its own named mesh so the stow binding never takes the paper's taps.
  const tab = mesh(board, new RoundedBoxGeometry(0.04, 0.034, 0.003, 2, 0.0012), webbing(), 0.13, -0.112, 0.0075)
  tab.name = 'Chart stow tab'
  tab.rotation.z = -0.03

  // Paper and plotted ink take the same cabin light, so they darken together at dusk.
  const paper = new T.MeshStandardMaterial({ color: 0xf2e6c7, roughness: 0.9, fog: false })
  const face = mesh(board, new T.PlaneGeometry(0.216, 0.27), paper, 0, -0.002, 0.0083)
  const plot = group(board, 0, -0.002, 0.009)
  plot.scale.setScalar(0.216 / width)
  const magenta = new T.MeshStandardMaterial({ color: 0xc00456, roughness: 0.8, transparent: true, opacity: 0.79, fog: false })
  const line = mesh(plot, new T.PlaneGeometry(10, 1), magenta)
  const mark = mesh(plot, new T.RingGeometry(35, 41, 48), magenta)
  const { project } = chartGrid
  let disposed = false
  let print: ImageBitmap | undefined
  let entries: readonly SiteDiscovery[] = []
  let stamped = ''
  // Strips the pilot staked in the field (src/build/strips.ts), pencilled onto the printed chart.
  type Stake = { name: string; x: number; z: number; heading: number; lengthM: number }
  let staked: readonly Stake[] = []
  let stakedKey = ''
  function stakes(list: readonly Stake[]) {
    const next = list.map((s) => `${s.name}@${s.x},${s.z},${s.heading}`).join('|')
    if (next === stakedKey) return
    stakedKey = next
    staked = list
    if (print) redraw(print)
  }
  function notes(sites: readonly SiteDiscovery[], ids?: readonly string[]) {
    const next = ids?.join(',') ?? ''
    if (next === stamped) return
    stamped = next
    entries = sites.filter(s => ids?.includes(s.id))
    if (print) redraw(print)
  }
  function redraw(bitmap: ImageBitmap) {
    // Never write pencil marks onto the shared GPS print.
    let map: T.Texture
    if (!entries.length && !staked.length) map = new T.Texture(bitmap)
    else {
      const c = canvas(width, height)
      c.drawImage(bitmap, 0, 0)
      c.lineWidth = 3
      c.strokeStyle = c.fillStyle = '#38342eca'
      for (const site of entries) {
        const { x, y } = project(site)
        const side = x > width * 0.6 ? -1 : 1
        c.beginPath()
        c.ellipse(x, y, 17, 13, -0.28, 0, 6.5)
        c.stroke()
        c.textAlign = side === 1 ? 'left' : 'right'
        c.font = 'italic bold 21px serif'
        c.fillText(site.name + ' · ' + site.year, x + side * 23, y, 320)
        c.font = 'italic 18px serif'
        c.fillText(site.salvageParts.join(', '), x + side * 23, y + 21, 390)
      }
      // A staked strip: a heavy pencil bar along its heading, ticked at the ends, and its name.
      c.strokeStyle = c.fillStyle = '#2f2b25d8'
      for (const s of staked) {
        const { x, y } = project(s)
        const half = Math.max(9, (s.lengthM / 2) * chartGrid.scale * 6)
        const dx = Math.sin(s.heading) * half, dy = -Math.cos(s.heading) * half
        c.lineWidth = 5
        c.beginPath()
        c.moveTo(x - dx, y - dy)
        c.lineTo(x + dx, y + dy)
        c.stroke()
        c.lineWidth = 2
        for (const k of [-1, 1]) {
          c.beginPath()
          c.moveTo(x + k * dx - dy * 0.5, y + k * dy + dx * 0.5)
          c.lineTo(x + k * dx + dy * 0.5, y + k * dy - dx * 0.5)
          c.stroke()
        }
        c.textAlign = 'left'
        c.font = 'italic bold 20px serif'
        c.fillText(s.name, x + 16, y - 10, 260)
      }
      map = texture(c)
    }
    map.flipY = false
    map.colorSpace = T.SRGBColorSpace
    map.anisotropy = 4
    map.needsUpdate = true
    paper.map?.dispose()
    paper.map = map
    paper.needsUpdate = true
  }
  paper.addEventListener('dispose', () => { disposed = true })
  face.visible = false
  chart().then(({ sheet: bitmap }) => {
    if (disposed) return
    print = bitmap
    redraw(bitmap)
    // ImageBitmap is top-down and ignores WebGL's UNPACK_FLIP_Y.
    const uv = face.geometry.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
    // Bring the printed sheet into the uncoated paper range.
    paper.color.set(0xf2f2f2)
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
  return { pose, route, notes, stakes }
}
