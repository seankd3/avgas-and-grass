import * as T from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { float, Fn, If, texture, uniform, uv, vec3, vertexColor } from 'three/tsl'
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

// Reflective polarizer, printed legends and TX/RX lens share one lit draw.
// Only scrolling or new text changes the canvas.
export function display() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 384
  const ctx = canvas.getContext('2d')!
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const uEmissive = uniform(0)
  const material = new MeshStandardNodeMaterial({
    map,
    vertexColors: true,
    roughness: 0.64,
    emissive: 0xe0f28f,
    emissiveIntensity: 0,
  })
  // Top 284 atlas rows transmit backlight through LCD ink; bottom strip is the LED;
  // printed legends in between reflect ambient light only.
  const emColor = new T.Color(0xe0f28f)
  const mapNode = texture(map)
  material.emissiveNode = Fn(() => {
    const coord = uv()
    const diff = mapNode.sample(coord).rgb.mul(vertexColor().rgb)
    const out = vec3(0).toVar()
    If(coord.y.greaterThan(float(0.25)), () => {
      out.assign(diff.mul(vec3(emColor.r, emColor.g, emColor.b)).mul(uEmissive))
    }).ElseIf(coord.y.lessThan(float(0.1)), () => {
      out.assign(diff.mul(0.32))
    })
    return out
  })()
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
  panel.castShadow = false
  panel.name = 'Crew LCD'
  const colors = panel.geometry.attributes.color
  const tint = new T.Color()
  const light = ctx.createLinearGradient(0, 0, 0, 284)
  light.addColorStop(0, '#777e6a')
  light.addColorStop(0.1, '#a5af93')
  light.addColorStop(0.8, '#b0b99c')
  light.addColorStop(1, '#939c84')
  let last: Message | undefined, first = -1, lamp = -1
  function paint(line: Message, row: number, brightness: number, led: number) {
    material.emissiveIntensity = brightness
    uEmissive.value = brightness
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
    ctx.fillStyle = '#acb599'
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
