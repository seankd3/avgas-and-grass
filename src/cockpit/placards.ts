import * as T from 'three'
import { mesh } from '../shapes'
import { canvas, texture } from './materials'
import { limits, tanks } from '../sim/parts/n72ak'
import { random } from '../land'

// One sheet of enamel, stamped alloy and paper. Keep the marks on the same
// angles as the moving pointers, viewed from the inboard side of the valve.
export const magnetoAngles = { OFF: 1.4, R: 0.7, L: 0, BOTH: -0.7, START: -1.25 }
export const selectorAngles = { OFF: Math.PI, L: 0.94, BOTH: 0, R: -0.94 }
export function placards() {
  const height = 1200
  const c = canvas(1024, height)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const ink = '#232420',
    cream = '#efe3c4'
  function text(s: string, x: number, y: number, size: number, width: number, color = cream) {
    c.fillStyle = color
    c.font = 'bold ' + size + 'px sans-serif'
    c.fillText(s, x, y, width)
  }
  function tile(x: number, y: number, w: number, h: number, paper = false) {
    c.fillStyle = paper ? '#dccda7' : ink
    c.fillRect(x, y, w, h)
    c.strokeStyle = paper ? '#615540' : '#938977'
    c.lineWidth = 2
    c.strokeRect(x + 6, y + 6, w - 12, h - 12)
    return [x, y, w, h] as const
  }
  function dial(x: number, name: string, angles: Record<string, number>) {
    const area = tile(x, 0, 400, 400)
    for (const [label, angle] of Object.entries(angles)) {
      const dx = -Math.sin(angle),
        dy = -Math.cos(angle)
      const color = label === 'OFF' ? '#ff8151' : cream
      // Stand the word off its own mark by as much as it is wide in that direction.
      c.font = 'bold 27px sans-serif'
      const wide = Math.min(66, c.measureText(label).width)
      const out = 131 + (Math.abs(dx) * wide) / 2 + Math.abs(dy) * 11
      text(label, x + 200 + dx * out, 200 + dy * out, 27, wide, color)
      c.save()
      c.translate(x + 200, 200)
      c.rotate(-angle)
      c.fillStyle = color
      c.fillRect(-3.5, -125, 7, 22)
      c.restore()
    }
    if (name === 'FUEL') {
      text('FUEL', x + 82, 302, 28, 120)
      text('U.S. GAL', x + 82, 339, 18, 120)
      text(tanks.map((tank) => tank.gal).join(' + '), x + 314, 320, 26, 116)
    } else text(name, x + 200, 358, 24, 148)
    return area
  }
  const areas = {
    ignition: dial(0, 'IGNITION', magnetoAngles),
    valve: dial(400, 'FUEL', selectorAngles),
    sight: tile(800, 0, 168, 512, true),
    throttle: tile(0, 400, 800, 112),
    friction: tile(0, 512, 384, 96),
    flaps: tile(384, 512, 640, 96),
    deviation: tile(0, 608, 512, 208, true),
    identity: tile(512, 608, 512, 208),
    latch: tile(0, 816, 448, 96),
    cargo: tile(448, 816, 576, 96),
    trim: tile(0, 912, 512, 112),
    door: tile(512, 912, 512, 112, true),
    limits: tile(0, 1024, 512, 176),
  }
  for (let i = 0; i <= 12; i++) {
    const y = 462 - i * 34.33
    c.fillStyle = ink
    // The tube covers the middle. Marks run up beside it, numbers on one side and strokes on the other.
    c.fillRect(916, y - 1.5, i % 3 ? 18 : 40, i % 3 ? 3 : 5)
    if (i % 3) c.fillRect(840, y - 1.5, 12, 3)
    else text(['E', '¼', '½', '¾', 'F'][i / 3], 831, y + 1, 37, 40, ink)
  }
  // Arrows are drawn: not every machine has them in its letters.
  function arrow(x: number, y: number, way: number, size: number) {
    c.fillStyle = cream
    c.beginPath()
    c.moveTo(x + way * size, y)
    c.lineTo(x - way * size * 0.7, y - size * 0.8)
    c.lineTo(x - way * size * 0.7, y + size * 0.8)
    c.fill()
  }
  text('IDLE', 78, 439, 35, 110)
  text('T H R O T T L E', 400, 439, 35, 420)
  text('OPEN', 716, 439, 35, 120)
  arrow(158, 438, -1, 14)
  arrow(642, 438, 1, 14)
  for (let i = 0; i <= 30; i++) {
    c.fillStyle = cream
    c.fillRect(99 + 20 * i, i % 5 ? 490 : 474, 3, i % 5 ? 11 : 27)
  }
  text('−   FRICTION   +', 192, 563, 39, 344)
  text('FLAPS      0°    15°    30°    50°', 704, 544, 35, 590)
  // Match the airspeed dial's 80 kt white arc so cockpit guidance stays consistent.
  text('MAX EXTENDED     80 KT', 704, 583, 27, 530, '#ffc784')
  text('N72AK    •    NORMAL CATEGORY', 256, 1056, 28, 460)
  text('GROSS WT   ' + limits.gross + ' LB      BAGGAGE   ' + limits.baggage + ' LB', 256, 1101, 26, 465)
  text('NEVER EXCEED    132 KT', 256, 1153, 30, 451, '#ffc784')
  text('N72AK    MAG COMPASS    JUN 97', 256, 634, 23, 470, ink)
  for (let row = 0; row < 4; row++) {
    const y = 669 + row * 37
    c.fillStyle = '#73654f'
    c.fillRect(14, y - 19, 484, 1)
    text(row % 2 ? 'STEER' : 'FOR', 64, y, 21, 87, ink)
    for (let i = 0; i < 6; i++) {
      const x = 145 + i * 64
      c.fillRect(x - 32, y - 19, 1, 37)
      const bearing = (i + 6 * Math.floor(row / 2)) * 30
      text(String(bearing || 360).padStart(3, '0'), x, y, 24, 52, row % 2 ? '#294467' : ink)
    }
  }
  text('LOCK HAVEN  AIRCRAFT  WORKS', 768, 642, 28, 455)
  text('MODEL     PA–18–150', 768, 689, 36, 445)
  text('REG.    N72AK          ENGINE    O–320', 768, 737, 25, 450)
  text('FUEL     ' + tanks.length + ' × ' + tanks[0].gal + ' U.S. GAL      100 LL', 768, 780, 24, 430)
  text('LOCK   /   RELEASE', 206, 866, 37, 330)
  c.save()
  c.translate(398, 865)
  c.rotate(-Math.PI / 4)
  c.fillStyle = cream
  c.fillRect(-19, -2.5, 24, 5)
  arrow(9, 0, 1, 10)
  c.restore()
  text('SECURE BAGGAGE BEFORE FLIGHT', 736, 865, 35, 525)
  text('NOSE  TRIM', 256, 967, 43, 300)
  arrow(68, 966, -1, 17)
  arrow(444, 966, 1, 17)
  text('LATCH WINDOW BEFORE FLIGHT', 768, 969, 32, 465, ink)
  const rng = random(93)
  for (let i = 0; i < 6000; i++) {
    c.fillStyle = i % 3 ? '#362d2033' : '#fbdfa738'
    c.fillRect(rng() * 1024, rng() * height, 1 + rng() ** 6 * 8, 1)
  }
  const map = texture(c)
  const material = new T.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: 0x4d4940,
    roughness: 0.73,
    fog: false,
  })
  return (
    parent: T.Group,
    name: keyof typeof areas,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
  ) => {
    const [u, v, width, tileHeight] = areas[name]
    const g = new T.PlaneGeometry(w, h)
    const uv = g.attributes.uv
    for (let i = 0; i < 4; i++)
      uv.setXY(
        i,
        (u + 2 + (width - 4) * uv.getX(i)) / 1024,
        1 - (v + 2 + (tileHeight - 4) * (1 - uv.getY(i))) / height,
      )
    return mesh(parent, g, material, x, y, z)
  }
}

export type Placard = ReturnType<typeof placards>
