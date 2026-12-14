import * as T from 'three'
import { group, mesh, rod } from './shapes'
import { ft, kt, rad, type Plane } from './flight'
import { clamp } from './land'
const dials = [
  { name: 'KNOTS', max: 120, value: (p: Plane) => p.speed * kt },
  { name: 'FT AGL', max: 600, value: (p: Plane) => p.agl * ft },
  { name: 'HEADING', max: 360, value: (p: Plane) => (((p.heading / rad) % 360) + 360) % 360 },
  { name: 'FT / S', max: 60, value: (p: Plane) => p.vy * ft + 30 },
  { name: 'RPM', max: 3000, value: (p: Plane) => 700 + 2200 * p.throttle },
]
export function gauges(parent: T.Group) {
  const panel = group(parent, 0, 0.52, -0.516)
  const needles = dials.map(({ name, max }, i) => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const c = canvas.getContext('2d')!
    c.translate(128, 128)
    c.fillStyle = '#121a1d'
    c.fillRect(-128, -128, 256, 256)
    c.fillStyle = '#fff3d3'
    c.textAlign = 'center'
    c.font = 'bold 18px sans-serif'
    c.fillText(name, 0, 58)
    for (let j = 0; j <= 30; j++) {
      const a = (j / 30 - 0.5) * Math.PI * 1.5
      c.save()
      c.rotate(a)
      c.fillStyle = j >= 26 && i === 4 ? '#e66341' : '#fff4e1'
      c.fillRect(-1.5, -119, 3, j % 5 === 0 ? 20 : 10)
      if (j % 5 === 0) {
        c.translate(0, -81)
        c.rotate(-a)
        c.font = 'bold 19px sans-serif'
        c.fillText(String((j * max) / 30 - (i === 3 ? 30 : 0)), 0, 7)
      }
      c.restore()
    }
    const map = new T.CanvasTexture(canvas)
    map.colorSpace = T.SRGBColorSpace
    const x = (i - 2) * 0.168
    mesh(panel, new T.CircleGeometry(0.066, 36), new T.MeshBasicMaterial({ map }), x, 0, 0)
    const needle = group(panel, x, 0, 0.002)
    rod(
      needle,
      new T.MeshBasicMaterial({ color: 0xffc044 }),
      [0, -0.009, 0],
      [0, 0.054, 0],
      0.0038,
      0.0009,
    )
    return needle
  })
  return (p: Plane, show: boolean) => {
    panel.visible = show
    if (show)
      needles.forEach((m, i) => {
        const d = dials[i]
        m.rotation.z = (0.5 - clamp(d.value(p) / d.max)) * Math.PI * 1.5
      })
  }
}
