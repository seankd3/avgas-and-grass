import * as T from 'three'
import { random } from '../land'
import { block, canvasTexture } from './props'

// One sRGB modulation map. Keep the original linear paint on the vertices
// and leave a neutral strip between the deck and siding for unpainted parts.
const size = 512, neutral = 0xd4d4d4
const deckU = (z: number) => 256 - z * 104
const wallU = (z: number) => 225 - z * 100
const wallV = (y: number) => 210 + (2.65 - y) * 100
export const deckStart = 0.065, deckPitch = 0.19

function timber(c: CanvasRenderingContext2D) {
  const rand = random(1887)
  c.fillStyle = new T.Color(neutral).getStyle()
  c.fillRect(0, 0, size, size)

  // Long, split fibres bend around the eyes of knots. Work along the grain
  // in either direction so the same brush serves planks and upright boards.
  function board(x: number, y: number, length: number, width: number, upright = false) {
    c.save()
    c.translate(x + (upright ? width : 0), y)
    if (upright) c.rotate(Math.PI / 2)
    c.beginPath()
    c.rect(0, 0, length, width)
    c.clip()
    c.fillStyle = rand() < 0.5 ? '#89634226' : '#ffefd452'
    c.fillRect(0, 0, length, width)
    const eye = length * (0.12 + rand() * 0.76), mid = width * (0.25 + rand() * 0.5)
    const knot = rand() < 0.74 ? 1 + rand() * 1.1 : 0
    for (let i = 0; i < width * 2; i++) {
      const t = rand() * width
      const deflect = knot * Math.sign(t - mid) / (1 + ((t - mid) / 3) ** 2)
      c.beginPath()
      c.moveTo(0, t + rand() * 2)
      c.bezierCurveTo(eye - 20, t - 1, eye - 14, t, eye, t + deflect)
      c.bezierCurveTo(eye + 14, t + deflect, eye + 16, t, length, t + rand() * 3 - 1)
      c.lineWidth = 0.25 + rand() * 0.65
      c.strokeStyle = i % 3 ? '#52321b22' : '#fff7dc7a'
      c.stroke()
      c.fillStyle = i % 3 ? '#4e332344' : '#fffae48a'
      c.fillRect(rand() * length, t, 2 + rand() ** 4 * 42, 0.6)
    }
    if (knot) {
      c.beginPath()
      c.ellipse(eye, mid, knot * 2.4, knot, 0.03, 0, Math.PI * 2)
      c.fillStyle = '#5636236d'
      c.fill()
      c.strokeStyle = '#fff1d243'
      c.lineWidth = 0.65
      c.stroke()
    }
    c.fillStyle = '#412b1c9e'
    c.fillRect(0, 0, length, 0.95)
    c.fillStyle = '#fffce69a'
    c.fillRect(0, 1, length, 0.8)
    c.restore()
  }
  function nail(x: number, y: number) {
    c.fillStyle = '#60311652'
    c.fillRect(x - 1, y - 1, 2, 2)
    c.fillStyle = '#382d24'
    c.fillRect(x - 0.65, y - 0.65, 1.3, 1.3)
    c.fillStyle = '#fff8de'
    c.fillRect(x - 0.5, y - 0.65, 0.9, 0.5)
  }
  function rub(x: number, y: number, radius: number, colour: string) {
    const stain = c.createRadialGradient(x, y, 0, x, y, radius)
    stain.addColorStop(0, colour)
    stain.addColorStop(1, colour.slice(0, 7) + '00')
    c.fillStyle = stain
    c.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }

  // Paired nails line up over joists. The walking line weathers silver,
  // while moisture sits against the feet of the two porch posts.
  for (let i = -1; i < 10; i++) {
    const y = 100 * (deckStart + i * deckPitch)
    board(0, y, size, deckPitch * 100)
    for (let j = -4; j <= 4; j++)
      for (const offset of [3, 16]) nail(deckU(j * 0.565) + rand() - 0.5, y + offset + rand())
  }
  rub(deckU(1.55), 59, 72, '#fff9e49a')
  for (const z of [-2.15, 2.15]) rub(deckU(z), 175, 23, '#372817b8')

  for (let x = -5; x < 445; x += 20) {
    board(x, 206, 260, 20, true)
    for (const y of [221, 344, 449]) nail(x + 9 + 2 * rand(), y + rand())
  }
  // The green door occupies its opening in the wall texture. Rubbed latch
  // and scuffed bottom rail stay in place even from an oblique approach.
  c.fillStyle = '#e0e0df'
  c.fillRect(wallU(1.95), wallV(2.15), 80, 200)
  board(wallU(1.95), wallV(2.15), 200, 80, true)
  const latch = wallU(1.25), handle = wallV(1.1)
  rub(latch, handle, 12, '#fff6daec')
  c.fillStyle = '#44383168'
  c.fillRect(latch - 3, handle - 6, 6, 12)
  nail(latch, handle - 4.5)
  nail(latch, handle + 4.5)
  for (let i = 0; i < 50; i++) {
    c.fillStyle = i % 2 ? '#76644d71' : '#fff5ddaa'
    c.fillRect(32 + rand() * 64, 450 - rand() ** 3 * 15, 2 + rand() * 12, rand())
  }
  for (const x of [454, 470, 495]) {
    const width = x === 454 ? 8 : 18
    board(x - width / 2, 206, 260, width, true)
    for (const y of [236, 243, 437, 444]) nail(x + rand(), y)
  }
  const splash = c.createLinearGradient(0, 418, 0, 462)
  splash.addColorStop(0, '#68553600')
  splash.addColorStop(0.8, '#6855365c')
  splash.addColorStop(1, '#362816b0')
  c.fillStyle = splash
  c.fillRect(0, 418, size, 46)
  for (let i = 0; i < 650; i++) {
    c.fillStyle = i % 4 ? '#513b263c' : '#fff7de8a'
    c.fillRect(rand() * size, 460, 0.5 + rand() * 1.5, -32 * rand() ** 3)
  }
  board(0, 472, size, 17)
  board(0, 491, size, 20)
}

type Cut = 'deck' | 'wall' | 'batten' | 'post' | 'counter' | 'beam'

export function porchFinish() {
  const cuts = new WeakMap<T.Mesh, Cut>()
  function plank(cut: Cut, ...args: Parameters<typeof block>) {
    const part = block(...args)
    cuts.set(part, cut)
    return part
  }

  // Box faces have separate vertices. Project in office coordinates before
  // batching so the grain continues across the wall above and below windows.
  function panel(part: T.Mesh) {
    const cut = cuts.get(part)
    const { position, normal, uv } = part.geometry.attributes
    if (!cut) {
      for (let i = 0; i < uv.count; i++) uv.setXY(i, 256 / size, 1 - 201 / size)
      return
    }
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i) + part.position.x, y = position.getY(i) + part.position.y
      const z = position.getZ(i) + part.position.z
      const across = normal.getX(i) ? position.getZ(i) : position.getX(i)
      let u: number, v: number
      switch (cut) {
        case 'deck':
          // Clamp the hidden floor behind the wall to the edge of the tile.
          u = normal.getZ(i) ? 256 + 90 * position.getX(i) : deckU(z)
          v = normal.getY(i) ? x * 100 : 487 - y * 90
          break
        case 'wall':
          // The returns overlap the front and back at the corners. Project
          // each face on its own plane so coplanar ends sample the same wood.
          u = normal.getZ(i) ? 131 - x * 92 : x < -1.6 ? 275 - z * 70 : wallU(z)
          v = wallV(y)
          break
        case 'batten': u = 454 + across * 120; v = wallV(y); break
        case 'post': u = (z > 0 ? 470 : 495) + across * 130; v = wallV(y); break
        case 'counter': u = 256 - position.getZ(i) * 130; v = 501 + x * 40; break
        case 'beam': u = deckU(z); v = 501 - position.getY(i) * 130; break
      }
      uv.setXY(i, u / size, 1 - v / size)
    }
  }
  return { plank, panel, map: canvasTexture(size, size, timber), scale: 1 / new T.Color(neutral).r }
}
