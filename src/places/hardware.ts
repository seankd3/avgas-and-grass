import * as T from 'three'
import { random } from '../land'

export function turned(profile: [number, number][], segments: number) {
  return new T.LatheGeometry(
    profile.map(([r, h]) => new T.Vector2(r, h)),
    segments,
  )
}

// A continuous rolled shell. Keep the wrap in physical height coordinates
// through the beads, so the stencil and the rust lines stay registered.
export function barrel(seed: number, sides = 32) {
  const g = turned(
    [
      [0.278, 0],
      [0.301, 0.004],
      [0.302, 0.017],
      [0.291, 0.024],
      [0.291, 0.254],
      [0.293, 0.265],
      [0.305, 0.276],
      [0.305, 0.288],
      [0.291, 0.306],
      [0.291, 0.425],
      [0.291, 0.563],
      [0.305, 0.58],
      [0.305, 0.592],
      [0.291, 0.61],
      [0.291, 0.747],
      [0.291, 0.866],
      [0.302, 0.873],
      [0.302, 0.887],
      [0.298, 0.892],
      [0.287, 0.892],
      [0.282, 0.886],
      [0.282, 0.865],
      [0.269, 0.861],
    ],
    sides,
  )
  const { position: p, uv } = g.attributes
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i),
      u = uv.getX(i),
      a = u * Math.PI * 2
    const dent = Math.max(0, Math.cos(a * 2 + seed + y * 4)) ** 12
    const depth = Math.abs(y - 0.425) < 0.01 || Math.abs(y - 0.747) < 0.01 ? 0.069 : 0.008
    const k = 1 - depth * dent + 0.003 * Math.sin(7 * a + y * 11)
    p.setXYZ(i, p.getX(i) * k, y, p.getZ(i) * k)
    uv.setY(i, y / 0.892)
  }
  g.computeVertexNormals()
  return g
}

export function lid() {
  const g = turned(
    [
      [0.282, 0.863],
      [0.26, 0.863],
      [0.252, 0.871],
      [0.245, 0.872],
      [0.236, 0.866],
      [0.12, 0.866],
      [0.11, 0.869],
      [0, 0.869],
    ],
    32,
  )
  const { position: p, uv } = g.attributes
  for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / 0.57, 0.5 - p.getZ(i) / 0.57)
  // Drop degenerate zero-area pole triangles emitted by LatheGeometry at r = 0.
  const src = g.index!.array
  const keep: number[] = []
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3()
  for (let i = 0; i < src.length; i += 3) {
    a.fromBufferAttribute(p, src[i])
    b.fromBufferAttribute(p, src[i + 1]).sub(a)
    c.fromBufferAttribute(p, src[i + 2]).sub(a)
    if (b.cross(c).lengthSq() > 1e-12) keep.push(src[i], src[i + 1], src[i + 2])
  }
  g.setIndex(keep)
  return g
}

// Artwork for the atlas and the separate, interactable fuel stand.
export function enamel(c: CanvasRenderingContext2D, blue: boolean, top = false) {
  const rng = random(blue ? 132 : 439)
  const width = top ? 320 : 640
  c.save()
  c.beginPath()
  c.rect(0, 0, width, 320)
  c.clip()
  c.fillStyle = top ? '#d6cdc0' : blue ? '#45636b' : '#a03623'
  c.fillRect(0, 0, width, 320)
  c.textAlign = 'center'
  if (top) {
    const ring = c.createRadialGradient(160, 160, 0, 160, 160, 160)
    ring.addColorStop(0, '#40250b13')
    ring.addColorStop(0.85, '#78402b10')
    ring.addColorStop(0.96, '#3f180ba6')
    ring.addColorStop(1, '#32150b')
    c.fillStyle = ring
    c.fillRect(0, 0, 320, 320)
    c.fillStyle = '#301a15ac'
    c.font = 'bold 15px monospace'
    c.fillText('AK  •  09 96', 160, 94)
    c.font = 'bold 11px monospace'
    c.fillText('UN  1A1   /   208 L', 160, 228)
  } else {
    c.fillStyle = '#e7d7af'
    c.fillRect(0, 130, width, 60)
    for (const x of [160, 480]) {
      c.fillStyle = '#292b27'
      c.font = '900 35px sans-serif'
      c.fillText('AVGAS', x, 173)
      c.fillStyle = '#ede1c8'
      c.font = 'bold 21px monospace'
      c.fillText('100 LL', x, 72)
      c.font = 'bold 12px monospace'
      c.fillText('FLAMMABLE    •    55 US GAL', x, 263)
      c.fillStyle = '#e7d7af'
      for (const t of [-60, -26, 2, 26, 52]) c.fillRect(x + t, 139, 1.6, 39)
      c.save()
      c.translate(x + 151, 160)
      c.rotate(Math.PI / 4)
      c.fillStyle = '#8e271b'
      c.fillRect(-19, -19, 38, 38)
      c.rotate(-Math.PI / 4)
      c.fillStyle = '#fff2cc'
      c.font = 'bold 12px monospace'
      c.fillText('1203', 0, 4)
      c.restore()
    }
    for (const y of [5, 109, 212, 312]) {
      c.fillStyle = '#2a110c65'
      c.fillRect(0, y, width, 3)
      c.fillStyle = '#ffe3b959'
      c.fillRect(0, y - 5, width, 2)
    }
  }
  for (let i = 0; i < 430; i++) {
    const a = rng() * Math.PI * 2,
      r = 153 - 143 * rng() ** 4
    const x = top ? 160 + Math.cos(a) * r : rng() * width
    const y = top ? 160 + Math.sin(a) * r : i % 3 ? [5, 109, 212, 312][i % 4] + rng() * 9 - 5 : rng() * 320
    const size = 1 + 7 * rng() ** 4
    if (!top && size > 4) {
      const run = c.createLinearGradient(0, y, 0, y + 15 + 75 * rng())
      run.addColorStop(0, '#4f200fc2')
      run.addColorStop(1, '#51281100')
      c.fillStyle = run
      c.fillRect(x, y, 1 + rng() * 2, 90)
    }
    for (let j = 0; j < 21; j++) {
      c.fillStyle = j < 7 ? '#a4501a7b' : j < 18 ? '#381f188f' : '#f7dec26b'
      c.fillRect(x + (rng() - 0.5) * size, y + (rng() - 0.5) * size, rng() * 2.8, rng() * 2.1)
    }
  }
  c.restore()
}
