import survey from '../survey.json'
import { chart, freshwaterKind, heldSize, inland, region, worldReady } from '../worldsim'
import { altitude, clamp, random, strips } from '../land'
import { nameSurvey } from '../names'
import { layLabels, type Style } from '../names/labels'
// Feet per meter; imported here instead of from the flight model so flight edits don't reload the page.
const ft = 3.28084
import { labelBox, placeFields } from './fieldLabels'
import type { Plate } from './chart'
import { coast, shorelines, strands, surveyed, within, type Shoreline } from './shorelines'
import { bottom, height, margin, nm, projection, runwayHeadings, top, width, type Field } from './course'

const sheet = new OffscreenCanvas(width, height)
// Kept in ordinary memory. A busy graphics card can drop a canvas this size, and the print comes out black.
const kept = { willReadFrequently: true } as const
const c = sheet.getContext('2d', { alpha: false, ...kept })!
const { project, scale, x0, y0 } = projection(strips)
const rng = random(1997)
const ink = '#253b47', paper = '#f3e6c5', plum = '#803854'
const interval = scale > 0.15 ? 100 : 500

// Sample at half print resolution. Keep the hydrography tied to the same shoreline
// used by the plane, including water where a river is interrupted by a gravel bar.
function relief() {
  const w = (width - 2 * margin) / 2, h = (bottom - top) / 2
  const tile = new OffscreenCanvas(w, h)
  const ctx = tile.getContext('2d', kept)!
  const raster = ctx.createImageData(w, h)
  const levels = new Float32Array(w * h)
  const tints = [[180, 203, 160], [206, 216, 165], [236, 218, 168],
    [224, 191, 145], [203, 164, 129], [197, 180, 157], [238, 232, 217]]
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x
    const u = (margin + 2 * x - x0) / scale, v = (top + 2 * y - y0) / scale
    const a = worldReady && freshwaterKind(u, v) === 'lake' && inland(u, v) > 0.05 ? 0 : altitude(u,v) * ft
    levels[i] = a
    const west = x ? levels[i - 1] : a, north = y ? levels[i - w] : a
    const water = a <= 0
    const band = Math.floor(a / interval)
    const edge = water !== (west <= 0) || water !== (north <= 0)
    const contour = band !== Math.floor(west / interval) || band !== Math.floor(north / interval)
    const shade = water ? 0 : clamp((2 * a - west - north) * scale * 4, -32, 32)
    const light = shade + rng() * 10 - 5 - (edge ? 64 : !water && contour ? (band % 5 ? 27 : 55) : 0)
    const tint = water ? [126, 193, 207] : tints[Math.min(6, Math.floor(Math.sqrt(a / interval * 1.6)))]
    for (let k = 0; k < 3; k++) raster.data[i * 4 + k] = tint[k] + light
    raster.data[i * 4 + 3] = 255
  }
  ctx.putImageData(raster, 0, 0)
  c.drawImage(tile, margin, top, 2 * w, 2 * h)
}

type Placed = { x0: number; y0: number; scale: number }
function banks(to: OffscreenCanvasRenderingContext2D, lines: readonly Shoreline[], { x0, y0, scale }: Placed) {
  to.beginPath()
  for (const line of lines) {
    to.moveTo(x0 + line[0] * scale, y0 + line[1] * scale)
    for (let i = 2; i < line.length; i += 2) to.lineTo(x0 + line[i] * scale, y0 + line[i + 1] * scale)
  }
}
/** Every creek a pilot could follow, in ink. The sea and lakes under them have their tint already. */
function rivers() {
  c.save()
  c.beginPath()
  c.rect(margin, top, width - 2 * margin, bottom - top)
  c.clip()
  c.lineJoin = 'round'
  const edge = surveyed(region!)
  for (const [basin, weight, color] of [[1.2, 0.5, '#5f9fb4b0'], [6, 1.3, '#4a90a8d0'], [18, 2, '#3f87a1']] as const) {
    const lines = shorelines(region!, basin)
    banks(c, lines, { x0, y0, scale })
    c.fillStyle = '#7ec1cf'
    c.fill()
    banks(c, strands(lines, (x, z) => within(edge, x, z)), { x0, y0, scale })
    c.strokeStyle = color
    c.lineWidth = weight
    c.stroke()
  }
  c.restore()
}
/** Water in one tint over a stretch of country, for the moving map to lay its banks over. */
function tint(lines: readonly Shoreline[], left: number, top: number, w: number, h: number, scale: number, hole?: { left: number; top: number }): Plate {
  const plate = new OffscreenCanvas(Math.round(w * scale), Math.round(h * scale)), to = plate.getContext('2d', kept)!
  banks(to, lines, { x0: -left * scale, y0: -top * scale, scale })
  to.fillStyle = '#17291c'
  to.fill()
  if (hole) to.clearRect((hole.left - left) * scale, (hole.top - top) * scale, heldSize * scale, heldSize * scale)
  return { image: plate.transferToImageBitmap(), left, top, scale }
}

function line(x: number, y: number, dx: number, dy: number) {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(x + dx, y + dy)
  c.stroke()
}

function furniture() {
  c.strokeStyle = ink
  c.lineWidth = 4
  c.strokeRect(margin, top, width - 2 * margin, bottom - top)
  const mile = nm * scale, step = mile > 360 ? mile / 2 : mile > 110 ? mile : mile * 4
  c.lineWidth = 1.6
  for (let i = 1; i * step / 10 < bottom - top; i++) {
    const d = i * step / 10, tick = i % 5 ? 9 : 21
    c.strokeStyle = ink
    line(margin, top + d, tick, 0)
    line(width - margin, top + d, -tick, 0)
    if (d < width - 2 * margin) {
      line(margin + d, top, 0, tick)
      line(margin + d, bottom, 0, -tick)
    }
    if (i % 10) continue
    c.strokeStyle = '#51405776'
    line(margin, top + d, width - 2 * margin, 0)
    if (d < width - 2 * margin) line(margin + d, top, 0, bottom - top)
  }
  c.fillStyle = ink
  c.font = 'bold 57px serif'
  c.fillText('ALASKA', 42, 87)
  c.font = 'bold 27px monospace'
  c.fillText('VFR   /   FIELD SHEET', 44, 123)
  c.fillText('ED.  06   •   JUN 1997', 995, 81)
  c.fillText('CONTOURS   ' + interval + ' FT', 995, 121)
  c.font = 'bold 28px monospace'
  c.fillText('ELEV FT  /  RWY TRUE', 48, 1682)
  const miles = mile > 360 ? 0.5 : mile > 110 ? 1 : 4
  const bar = mile * miles
  c.strokeStyle = ink
  c.strokeRect(48, 1711, bar, 14)
  for (let i = 0; i < 4; i += 2) c.fillRect(48 + bar * i / 4, 1711, bar / 4, 14)
  c.fillText(miles + ' NM', 65 + bar, 1730)
  c.save()
  c.translate(181, top + 154)
  c.strokeStyle = '#70435a'
  c.fillStyle = '#70435a'
  c.lineWidth = 3
  c.beginPath()
  c.arc(0, 0, 88, 0, 2 * Math.PI)
  c.stroke()
  for (let i = 0; i < 72; i++) {
    line(0, -88, 0, i % 6 === 0 ? 21 : i % 2 ? 7 : 13)
    c.rotate(Math.PI / 36)
  }
  c.font = 'bold 35px serif'
  c.fillText('N', -13, -98)
  c.fill(new Path2D('M0 -68 L14 33 L0 16 L-14 33 Z'))
  c.restore()
}

// Reserve the symbols before placing type.
const occupied = strips.map(field => ({ ...project(field), halfWidth: 37, halfHeight: 38 }))
const rose = { x: 181, y: top + 140, halfWidth: 98, halfHeight: 114 }
occupied.push(rose)

function airfields() {
  const fields = strips.map(field => {
    const name = field.name.toUpperCase(), info = Math.round(field.y * ft) + '′  ' + runwayHeadings(field)
    c.font = 'bold 45px sans-serif'
    const wide = c.measureText(name).width
    c.font = 'bold 35px monospace'
    return { field, name, info, ...project(field), span: Math.min(450, Math.max(wide, c.measureText(info).width)) }
  })
  const labels = placeFields(fields, [rose], { left: margin, right: width - margin, top, bottom })
  c.save()
  for (const [i, { away, x, y, align }] of labels.entries()) if (away) {
    c.strokeStyle = plum
    c.lineWidth = 3
    const at = fields[i], side = align === 'left' ? 1 : -1
    line(at.x + 20 * side, at.y + 26 * Math.sign(y - at.y), x - 6 * side - at.x - 20 * side, y - at.y - 26 * Math.sign(y - at.y))
  }
  for (const { field, x, y } of fields) airfield(field, x, y)
  c.lineJoin = 'round'
  c.strokeStyle = '#f8f0d9'
  for (const [i, label] of labels.entries()) {
    const { x, y, size, align } = label
    occupied.push(labelBox(label))
    c.textAlign = align
    c.lineWidth = 11 * size
    for (const [k, text] of [fields[i].name, fields[i].info].entries()) {
      c.font = k ? `bold ${35 * size}px monospace` : `bold ${45 * size}px sans-serif`
      c.fillStyle = k ? ink : '#692540'
      c.strokeText(text, x, y + (k * 42 - 8) * size, 450 * size)
      c.fillText(text, x, y + (k * 42 - 8) * size, 450 * size)
    }
  }
  c.restore()
}

function airfield(field: Field, x: number, y: number) {
  const size = Math.max(44, field.length * scale)
  c.save()
  c.translate(x, y)
  c.rotate(field.heading ?? 0)
  c.strokeStyle = plum
  c.fillStyle = paper
  c.lineWidth = 6
  c.beginPath()
  c.arc(0, 0, 29, 0, Math.PI * 2)
  c.fill()
  c.stroke()
  c.fillStyle = plum
  c.fillRect(-8, -size / 2, 16, size)
  c.restore()
}

const type: Record<Style, { font: string; ink: string }> = {
  water: { font: 'italic SIZEpx serif', ink: '#1f5680' },
  ice: { font: 'italic SIZEpx serif', ink: '#3b6f94' },
  land: { font: 'bold SIZEpx sans-serif', ink: '#4b3a2b' },
  range: { font: 'SIZEpx sans-serif', ink: '#5a4636' },
}
function landNames() {
  const font = (style: Style, size: number) => { c.font = type[style].font.replace('SIZE', String(size)) }
  const labels = layLabels(names, {
    project, scale, taken: occupied, printed: strips.map(s => s.name),
    left: margin, right: width - margin, top, bottom,
    measure(text, style, size) {
      font(style, size)
      return c.measureText(text).width
    },
  })
  c.save()
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  for (const { style, size, glyphs, symbol } of labels) {
    font(style, size)
    c.strokeStyle = '#f8f0d9b8'
    c.fillStyle = type[style].ink
    if (symbol) {
      c.lineWidth = 3
      if (symbol.kind === 'peak') c.fill(new Path2D(`M${symbol.x - 8} ${symbol.y + 6} L${symbol.x} ${symbol.y - 8} L${symbol.x + 8} ${symbol.y + 6} Z`))
      else {
        // The two walls of a pass.
        c.strokeStyle = type[style].ink
        c.stroke(new Path2D(`M${symbol.x - 8} ${symbol.y - 8} q7 8 0 16 M${symbol.x + 8} ${symbol.y - 8} q-7 8 0 16`))
        c.strokeStyle = '#f8f0d9b8'
      }
    }
    c.lineWidth = 6
    for (const pass of ['stroke', 'fill'] as const) for (const g of glyphs) {
      c.save()
      c.translate(g.x, g.y)
      c.rotate(g.angle)
      if (pass === 'stroke') c.strokeText(g.text, 0, 0)
      else c.fillText(g.text, 0, 0)
      c.restore()
    }
  }
  c.restore()
}

// Pencil strokes, independent of operating system script fonts.
function notes() {
  c.save()
  c.translate(740, 1730)
  c.transform(1.35, -0.10, -0.25, 1.35, 0, 0)
  c.strokeStyle = '#404246bc'
  c.lineWidth = 3
  c.lineCap = 'round'
  c.lineJoin = 'round'
  // "check windsock!" and a rough drawing of the sock.
  c.stroke(new Path2D(
    'M21 -17 Q19 -26 9 -18 Q-7 4 16 -1 L28 -8 L30 -39 L27 0 Q45 -35 44 -9 T66 -13 Q68 -27 56 -17 Q45 10 75 -5 ' +
    'M93 -18 Q88 -26 79 -15 Q65 12 98 -4 M101 -40 L99 1 M119 -23 L100 -10 L120 0 ' +
    'M144 -21 Q137 18 156 -15 Q158 14 171 -21 M184 -22 Q174 6 191 -2 M186 -34 l1 -2 ' +
    'M198 -20 L195 1 Q216 -39 214 -10 T224 -3 M246 -18 Q237 -26 229 -12 Q219 13 245 -8 L249 -42 Q239 9 254 -2 ' +
    'M274 -20 Q247 -19 269 -9 Q282 2 255 1 M293 -20 C275 -23 274 9 291 -2 Q305 -21 289 -20 ' +
    'M322 -17 C323 -31 294 -2 308 0 L327 -5 M332 -40 L328 0 M347 -23 L330 -10 L348 0 M367 -38 L362 -9 M360 -1 l0 1 ' +
    'M139 9 Q221 5 334 11 M145 12 L251 7 M392 0 L394 -47 L445 -27 L441 -17 L394 -26 M410 -39 L408 -22 M426 -33 L425 -20'))
  c.restore()
}

function age() {
  for (const horizontal of [false, true]) {
    c.save()
    if (horizontal) c.transform(0, 1, 1, 0, 0, 0)
    const center = horizontal ? height / 2 : width / 2
    const fold = c.createLinearGradient(center - 35, 0, center + 35, 0)
    for (const [offset, color] of [[0, '#45291200'], [0.46, '#51301945'], [0.51, '#fffbd79e'],
      [0.58, '#fffbd736'], [1, '#fffbd700']] as const) fold.addColorStop(offset, color)
    c.fillStyle = fold
    c.fillRect(center - 35, 0, 70, height)
    for (let i = 0; i < 700; i++) {
      c.fillStyle = i % 3 ? '#fffce757' : '#573e2527'
      c.fillRect(center + rng() * 9 - 5, rng() * height, 2, rng() * 12)
    }
    c.restore()
  }
  for (let i = 0; i < 4800; i++) {
    c.fillStyle = '#84522525'
    const x = rng() ** 4 * 44, y = rng() * height
    c.fillRect(i % 2 ? x : width - x, y, rng() * 6, rng() * 7)
  }
  for (const [x, y] of [[1390, 1410], [20, 630], [190, 1800]]) {
    const stain = c.createRadialGradient(x, y, 0, x, y, 168)
    stain.addColorStop(0, '#84521c1c')
    stain.addColorStop(0.77, '#86450c24')
    stain.addColorStop(0.82, '#79340940')
    stain.addColorStop(0.9, '#84401c00')
    c.fillStyle = stain
    c.fillRect(x - 168, y - 168, 336, 336)
  }
}

if (worldReady) await worldReady
const names = nameSurvey()
c.fillStyle = paper
c.fillRect(0, 0, width, height)
relief()
if (region) rivers()
furniture()
airfields()
landNames()
notes()
age()
const bitmap = sheet.transferToImageBitmap()
// What the moving map shows close in and from further off. Past the surveyed square it has the chart of the whole country.
const near: Shoreline[] = [], far: Shoreline[] = [], tints: Plate[] = []
if (region && chart) {
  const here = surveyed(region), close = shorelines(region, 3), { map } = survey, all = coast(chart, map)
  const inner = surveyed(region, 0), country = { left: map.west, top: map.north, right: map.west + map.cols * map.cell, bottom: map.north + map.rows * map.cell }
  const beyond = strands(all, (x, z) => !within(inner, x, z) && within(country, x, z)), kept = (x: number, z: number) => within(here, x, z)
  near.push(...strands(close, kept), ...beyond)
  far.push(...strands(shorelines(region, 18), kept), ...beyond)
  // As far past the map as the scope can see from its edge.
  const pad = 92000
  tints.push(tint(all, map.west - pad, map.north - pad, map.cols * map.cell + 2 * pad, map.rows * map.cell + 2 * pad, 0.004, region),
    tint(close, region.left, region.top, heldSize, heldSize, 0.034))
}
const buffers = new Set([...near, ...far].map(l => l.buffer))
self.postMessage({ sheet: bitmap, tints, near, far, names }, { transfer: [bitmap, ...tints.map(t => t.image), ...buffers] as Transferable[] })
