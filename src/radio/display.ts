import * as T from 'three'
import { bake, mesh } from '../shapes'
import { dye } from '../player/clothing'

export type Message = ReturnType<typeof message>
export function message(title: string, text: string) {
  const rows: string[] = []
  let line = ''
  for (let word of text.toUpperCase().split(/\s+/)) {
    if (line && line.length + word.length >= 13) {
      rows.push(line)
      line = ''
    }
    while (word.length > 13) {
      rows.push(word.slice(0, 13))
      word = word.slice(13)
    }
    line = line ? line + ' ' + word : word
  }
  rows.push(line)
  return { title, rows, duration: 4.5 + Math.max(0, rows.length - 3) * 0.95 }
}

export function scroll(line: Message, seconds: number) {
  const last = line.rows.length - 3
  if (last <= 0) return 0
  return Math.min(last, Math.max(0, Math.floor((seconds % line.duration - 1.1) / 0.95)))
}

// The LCD, silk screen and pilot lamp share a draw. Blink and TX/RX changes
// tint vertices only, so the canvas stays cold between lines of text.
export function display() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 384
  const ctx = canvas.getContext('2d')!
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const material = new T.MeshBasicMaterial({ map, vertexColors: true, toneMapped: false, fog: false })
  const face = new T.Group()
  function patch(g: T.BufferGeometry, x: number, y: number, z: number, top: number, h: number) {
    const uv = g.attributes.uv
    for (let i = 0; i < uv.count; i++)
      uv.setXY(i, uv.getX(i), 1 - (top + (1 - uv.getY(i)) * h) / canvas.height)
    dye(mesh(face, g, material, x, y, z), 0xffffff)
  }
  patch(new T.PlaneGeometry(72, 40), 0, 44, 25.8, 0, 284)
  patch(new T.SphereGeometry(2.5, 12, 6), 32, 74, 23.4, 360, 1)
  patch(new T.PlaneGeometry(59, 7), -5, 74, 22.6, 294, 54)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 350, 512, 34)
  ctx.fillStyle = '#191e20'
  ctx.fillRect(0, 286, 512, 64)
  ctx.font = 'bold 40px sans-serif'
  ctx.fillStyle = '#e0dbca'
  ctx.fillText('FIELD  •  72', 8, 335)
  ctx.font = 'bold 27px monospace'
  ctx.fillStyle = '#f4aa51'
  ctx.fillText('VHF/UHF', 260, 331)
  ctx.fillStyle = '#b7b9ac'
  ctx.fillText('TX/RX', 418, 331)
  bake(face, true)
  const panel = face.children[0] as T.Mesh
  panel.castShadow = panel.receiveShadow = false
  panel.name = 'Crew LCD'
  const colors = panel.geometry.attributes.color
  const tint = new T.Color()
  const light = ctx.createLinearGradient(0, 0, 0, 284)
  light.addColorStop(0, '#96ab59')
  light.addColorStop(0.1, '#d3ed86')
  light.addColorStop(0.8, '#e4f69a')
  light.addColorStop(1, '#bed36d')
  let last: Message | undefined, first = -1, level = -1, lamp = -1
  function paint(line: Message, row: number, brightness: number, led: number) {
    if (level !== brightness) {
      level = brightness
      for (let i = 0; i < 6; i++) colors.setXYZ(i, level, level, level)
      colors.needsUpdate = true
    }
    if (lamp !== led) {
      lamp = led
      tint.setHex(led)
      for (let i = 6; i < colors.count - 6; i++) colors.setXYZ(i, tint.r, tint.g, tint.b)
      colors.needsUpdate = true
    }
    if (last === line && row === first) return
    last = line
    first = row
    ctx.fillStyle = light
    ctx.fillRect(0, 0, 512, 285)
    ctx.fillStyle = '#192818'
    ctx.fillRect(9, 8, 494, 56)
    ctx.fillStyle = '#d9ee91'
    ctx.font = 'bold 44px monospace'
    ctx.fillText(line.title, 20, 52, 407)
    for (let i = 0; i < 4; i++) ctx.fillRect(440 + i * 14, 42 - 8 * i, 9, 10 + 8 * i)
    ctx.fillStyle = '#111e13'
    ctx.font = 'bold 62px monospace'
    for (let i = 0; i < 3; i++) ctx.fillText(line.rows[row + i] ?? '', 13, 128 + i * 69, 486)
    ctx.fillStyle = '#2e4b1c18'
    for (let y = 0; y < 284; y += 5) ctx.fillRect(0, y, 512, 1)
    map.needsUpdate = true
  }
  return { panel, paint, dispose() { panel.geometry.dispose(); material.dispose(); map.dispose() } }
}
