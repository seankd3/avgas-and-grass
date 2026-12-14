import * as T from 'three'
import { normalMapFromCanvas } from '../cockpit/materials'
import { enamel } from './hardware'
import { random } from '../land'

// The top three rows hold full panels. The fourth holds painted signs.
// Keep a gutter inside each panel so distant mips pick up its own edges.
export const finish = {
  plain: 0,
  ply: 1,
  tin: 2,
  roof: 3,
  logs: 4,
  rust: 5,
  tar: 6,
  glass: 7,
  boards: 8,
  tarp: 9,
  paint: 10,
  gravel: 11,
  hangar: 12,
  fuel: 13,
  school: 14,
  clinic: 15,
  store: 16,
  mine: 17,
  lodge: 18,
  village: 19,
  warning: 20,
  tail: 21,
  curtain: 22,
  lamp: 23,
  diffuser: 24,
  chrome: 25,
  lens: 26,
  bark: 27,
  drum: 28,
  blueDrum: 29,
  lid: 30,
  endGrain: 31,
  packing: 32,
  cloth: 33,
  rubber: 34,
  bayGlass: 35,
}
const signs = [
  'SPRUCE CREEK    •    AIR SERVICE',
  '100LL    /    AVGAS',
  'TAMARACK SCHOOL',
  '✚   HEALTH CLINIC',
  'GENERAL STORE',
  'COPPER JACK   /   No. 2',
  'LOON LAKE LODGE',
  'TAMARACK    •    AK',
  'NO SMOKING',
  'N6348K',
]
export function panelUV(id: number, uv: T.BufferAttribute | T.InterleavedBufferAttribute) {
  if (id === finish.bayGlass) id = finish.glass
  if (id === finish.rubber) id = finish.plain
  if (id >= finish.drum) {
    const wrap = id < finish.lid
    const x = wrap ? 4 : 4 + ((id - finish.lid) % 2)
    const y = wrap ? id - finish.drum : 2 + Math.floor((id - finish.lid) / 2)
    for (let i = 0; i < uv.count; i++)
      uv.setXY(
        i,
        (x + (wrap ? 2 : 1) * (0.009 + uv.getX(i) * 0.982)) / 6,
        1 - (y + 0.991 - uv.getY(i) * 0.982) / 4,
      )
    return
  }
  if (id === finish.curtain) id = finish.glass
  if (id >= finish.lamp) id = finish.plain
  const sign = id >= 12
  const w = sign ? 0.5 : 0.25,
    h = sign ? 0.05 : 0.25
  const x = (id % (sign ? 2 : 4)) * w
  const y = sign ? 0.75 + Math.floor((id - 12) / 2) * h : Math.floor(id / 4) * h
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, ((x + (0.02 + uv.getX(i) * 0.96) * w) * 2) / 3, 1 - y - (0.98 - uv.getY(i) * 0.96) * h)
}

export function siding() {
  const rng = random(773)
  const canvas = document.createElement('canvas')
  const n = 320
  canvas.width = 6 * n
  canvas.height = 4 * n
  const c = canvas.getContext('2d')!
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    c.fillStyle = color
    c.fillRect(x, y, w, h)
  }
  for (let i = 0; i < 12; i++) {
    c.save()
    c.translate((i % 4) * n, Math.floor(i / 4) * n)
    c.beginPath()
    c.rect(0, 0, n, n)
    c.clip()
    rect('#fff', 0, 0, n, n)
    if (i === finish.roof || i === finish.logs || i === finish.boards) {
      c.translate(n, 0)
      c.rotate(Math.PI / 2)
    }
    const metal = i === finish.roof || i === finish.tin
    const timber = i === finish.logs || i === finish.boards || i === finish.ply
    if (metal || timber) {
      const pitch = metal ? 6 : i === finish.logs ? 24 : i === finish.ply ? 10 : 17
      for (let x = 0; x < n; x += pitch) {
        const line = c.createLinearGradient(x, 0, x + pitch, 0)
        line.addColorStop(0, metal ? '#77726e' : '#4a3831')
        line.addColorStop(metal ? 0.36 : 0.1, '#fff')
        line.addColorStop(0.68, timber ? '#eee1cf' : '#dfdcda')
        line.addColorStop(1, i === finish.logs ? '#65503e' : '#b4a69b')
        c.fillStyle = line
        c.fillRect(x, 0, pitch, n)
        rect('rgba(58,38,24,' + rng() * 0.22 + ')', x, 0, pitch, n)
        for (let y = 11; y < n; y += 73) {
          if (metal && rng() < 0.38) {
            const stain = c.createLinearGradient(0, y, 0, y + 9 + rng() * 62)
            stain.addColorStop(0, '#702608c9')
            stain.addColorStop(1, '#9e471100')
            c.fillStyle = stain
            c.fillRect(x + 1, y, 1 + rng() * 2.7, 71)
          }
          rect('#59493a', x + 2, y, 1.1, 1.5)
        }
        if (timber) {
          // Flakes follow the grain and split along the ends of individual boards.
          for (let j = 0; j < 6; j++) {
            const u = x + pitch * rng(),
              v = rng() ** 3 * n
            for (let k = 0; k < 9; k++) {
              rect(k % 3 ? '#72645559' : '#fff6e079', u + rng() * 2, v + rng() * 10, 0.75, rng() * 25)
            }
          }
          if (rng() < 0.4) {
            c.beginPath()
            c.ellipse(x + pitch * 0.46, n * rng(), 1.1, 3.4, 0, 0, 2 * Math.PI)
            c.fillStyle = '#412d2199'
            c.fill()
          }
        }
      }
    }
    if (i === finish.tar) for (let x = 0; x < n; x += 45) rect('#595355', x, 0, 2, n)
    if (i === finish.tarp)
      for (let j = 0; j < 65; j++) {
        c.beginPath()
        c.moveTo(rng() * n, 0)
        c.lineTo(rng() * n, n)
        c.lineTo(rng() * n, 0)
        c.fillStyle = rng() < 0.5 ? '#12263114' : '#ffffff16'
        c.fill()
      }
    if (i !== finish.plain && i !== finish.glass) {
      // Runs start at fasteners and chipped paint, with longer stains near the sill.
      for (let j = 0; j < 1800; j++) {
        const x = rng() * n,
          y = rng() * n
        rect(timber ? '#48301f27' : '#21191516', x, y, 0.3 + rng() * 1.8, rng() * (timber ? 48 : 21))
      }
      if (metal || i === finish.paint || i === finish.rust) {
        for (let j = 0; j < (i === finish.rust ? 370 : 65); j++) {
          const x = rng() * n,
            y = n * (1 - rng() ** 2),
            size = 1 + rng() ** 3 * 11
          for (let k = 0; k < 30; k++)
            rect(
              k < 12 ? '#62301483' : '#963f193f',
              x + rng() * size,
              y + rng() * size,
              rng() * 2,
              rng() ** 4 * 17 + 1,
            )
        }
      }
      const dirt = c.createLinearGradient(0, 0, 0, n)
      dirt.addColorStop(0, '#241b1760')
      dirt.addColorStop(0.16, '#22180d00')
      dirt.addColorStop(0.74, '#22180d00')
      dirt.addColorStop(1, '#3022186a')
      c.fillStyle = dirt
      c.fillRect(0, 0, n, n)
    }
    c.restore()
  }
  signs.forEach((text, i) => {
    const x = (i % 2) * 2 * n,
      y = (3 + Math.floor(i / 2) / 5) * n
    const red = i === 1 || i === 8
    rect(red ? '#952d1b' : '#efe4c5', x, y, n * 2, n / 5)
    c.strokeStyle = red ? '#f4e4c3' : '#684233'
    c.lineWidth = 1.7
    c.strokeRect(x + 18, y + 5, 604, 54)
    for (const dx of [24, 616])
      for (const dy of [11, 53]) {
        rect('#3821199a', x + dx - 1, y + dy, 2, 7)
        rect('#483325', x + dx - 2, y + dy - 2, 4, 4)
        rect('#efdfb0', x + dx - 1, y + dy - 1, 2, 1)
      }
    c.fillStyle = red ? '#fff4df' : i === 0 || i === 3 ? '#892c1b' : '#1e3837'
    c.textAlign = 'center'
    c.font = 'bold 45px sans-serif'
    c.fillText(text, x + n, y + 48, n * 1.84)
    for (let j = 0; j < 900; j++) rect('#55321948', x + rng() * n * 2, y + (rng() * n) / 5, 1.5, 3)
  })
  // The two right columns are the small-prop atlas. Reuse the same
  // paint and bump samplers as the buildings at both distances.
  c.save()
  c.translate(4 * n, 0)
  enamel(c, false)
  c.translate(0, n)
  enamel(c, true)
  c.translate(0, n)
  enamel(c, false, true)
  rect('#d4b080', n, 0, n, n)
  c.save()
  c.beginPath()
  c.rect(n, 0, n, n)
  c.clip()
  c.translate(n * 1.52, n * 0.45)
  for (let i = 1; i < 45; i++) {
    c.beginPath()
    for (let j = 0; j <= 80; j++) {
      const a = (j * Math.PI) / 40
      const r = i * 5 + Math.sin(a * 5 + i * 0.14) * 3 + 6 * Math.sin(2 * a) + rng()
      c.lineTo(r * Math.cos(a), r * Math.sin(a))
    }
    c.strokeStyle = i % 4 ? '#63331966' : '#8b5528b0'
    c.lineWidth = 0.5 + rng() * 1.6
    c.stroke()
  }
  for (const a of [0.4, 2.7, 4.2, 5.4]) {
    c.rotate(a)
    c.fillStyle = '#331f16'
    c.beginPath()
    c.moveTo(53 + rng() * 65, 0)
    c.lineTo(182, -5)
    c.lineTo(190, 2)
    c.fill()
  }
  c.restore()
  c.translate(0, n)
  rect('#cfbb91', 0, 0, n, n)
  rect('#323736', 13, 14, 294, 64)
  c.fillStyle = '#eee2c2'
  c.font = 'bold 42px monospace'
  c.fillText('SCA  •  AK', 160, 61)
  c.fillStyle = '#352e23'
  c.font = 'bold 38px monospace'
  c.fillText('PARTS', 160, 131)
  c.font = 'bold 28px monospace'
  c.fillText('KEEP DRY', 160, 179)
  for (let x = 26; x < 292; x += 3 + 5 * rng()) rect('#423524', x, 211, 1 + rng() * 3, 63)
  rect('#e7dfcf', n, 0, n, n)
  for (let i = 0; i < n; i += 3) {
    rect('#49331c1f', n + i, 0, 1, n)
    rect('#50403316', n, i, n, 1)
  }
  for (const j of [9, 15, 305, 311]) for (let i = 0; i < n; i += 7) rect('#5f4b39a0', n + i, j, 4, 1.8)
  c.restore()
  const pixels = c.getImageData(0, 0, canvas.width, canvas.height)
  for (let k = 0; k < pixels.data.length; k += 4) {
    const prop = k % (canvas.width * 4) >= 16 * n
    const grain = (rng() - 0.62) * (prop ? 14 : k > 48 * n * n && k < 72 * n * n ? 62 : 33)
    for (let j = k; j < k + 3; j++) pixels.data[j] += grain
  }
  c.putImageData(pixels, 0, 0)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const normalMap = normalMapFromCanvas(c, 1.8, false, undefined, -1)
  return new T.MeshStandardMaterial({
    map,
    vertexColors: true,
    roughness: 0.79,
    normalMap,
  })
}
