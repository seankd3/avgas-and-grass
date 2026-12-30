import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { canvas, texture } from '../cockpit/materials'
import { kt } from '../flight'
import { clamp, outposts, random, strips } from '../land'
import { bake, box, group, mesh, rod, sphere } from '../shapes'
import { chart, type Chart } from './chart'
import { angle, course, crossTrack, eteMinutes, formatEte, headingDeg, nearestStrips, nm, type Field, type Point } from './course'
import type { Shoreline } from './shorelines'

// A reflective 1990s LCD: near-black segments on a grey olive backing, lit by the cabin.
const dark = '#1d2119', lit = '#9da488'
const w = 360, h = 320
export const pages = ['nav', 'map', 'cdi', 'nrst'] as const
type Page = typeof pages[number]
type Fix = Point & { time: number; heading: number }

// The banks in short runs, so that only those on the screen are drawn.
type Run = { path: Path2D; west: number; east: number; north: number; south: number }
function runs(lines: readonly Shoreline[]) {
  const out: Run[] = []
  for (const line of lines) {
    const points = line.length / 2
    for (let from = 0; from < points - 1; from += 60) {
      const run: Run = { path: new Path2D(), west: Infinity, east: -Infinity, north: Infinity, south: -Infinity }
      for (let i = from; i <= Math.min(from + 60, points - 1); i++) {
        const x = line[i * 2], z = line[i * 2 + 1]
        run.path.lineTo(x, z)
        run.west = Math.min(run.west, x)
        run.east = Math.max(run.east, x)
        run.north = Math.min(run.north, z)
        run.south = Math.max(run.south, z)
      }
      out.push(run)
    }
  }
  return out
}
type Water = Pick<Chart, 'tints' | 'near' | 'far'> & { runs: Partial<Record<'near' | 'far', Run[]>> }

// Keep the destination on the scope, snapping range changes to powers of two.
const scope = (miles: number) => 2 ** Math.ceil(Math.log2(Math.max(0.25, miles * 1.18)))

/** Where names go: beside their fields, the nearest first, and only where nothing else is printed. */
export function roomFor<F>(marks: readonly { field: F; x: number; y: number }[], target: F) {
  // The airplane, the letter N and the two figures along the bottom.
  const taken = [[0, 0, 34, 34], [-152, -109, 14, 16], [-119, 108, 56, 16], [111, 108, 66, 16],
    ...marks.map(({ field, x, y }) => field === target ? [x, y, 21, 21] : [x, y, 6, 8])]
  const out: { field: F; x: number; y: number }[] = []
  for (const { field, x, y } of [...marks].sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))) {
    if (field === target) continue
    for (const side of x > 0 ? [-1, 1] : [1, -1]) {
      const at = x + side * 36
      if (Math.abs(at) > 154 || taken.some(([u, v, a, b]) => Math.abs(at - u) < a + 25 && Math.abs(y - v) < b + 11)) continue
      taken.push([at, y, 25, 11])
      out.push({ field, x: at, y })
      break
    }
  }
  return out
}

function movingMap(c: CanvasRenderingContext2D, p: Fix, target: Field, miles: number, track: number, water?: Water) {
  // North up.
  const range = scope(miles)
  const zoom = 116 / (range * nm)
  c.save()
  c.beginPath()
  c.rect(0, 54, w, h - 54)
  c.clip()
  c.translate(180, 187)
  if (water) {
    c.globalAlpha = 0.27
    for (const { image, left, top, scale } of water.tints)
      c.drawImage(image, (left - p.x) * zoom, (top - p.z) * zoom, image.width / scale * zoom, image.height / scale * zoom)
    c.globalAlpha = 0.8
    const detail = range > 6 ? 'far' : 'near', w2 = 190 / zoom, h2 = 150 / zoom
    c.save()
    c.scale(zoom, zoom)
    c.translate(-p.x, -p.z)
    c.lineWidth = 1.7 / zoom
    c.lineJoin = 'round'
    for (const run of water.runs[detail] ??= runs(water[detail]))
      if (run.west < p.x + w2 && run.east > p.x - w2 && run.north < p.z + h2 && run.south > p.z - h2) c.stroke(run.path)
    c.restore()
    c.globalAlpha = 1
  }
  c.lineWidth = 3
  c.setLineDash([4, 9])
  c.beginPath()
  c.arc(0, 0, 116, 0, Math.PI * 2)
  c.stroke()
  c.setLineDash([12, 6])
  c.beginPath()
  c.moveTo(0, 0)
  c.lineTo((target.x - p.x) * zoom, (target.z - p.z) * zoom)
  c.stroke()
  c.setLineDash([])
  // Close in a runway is drawn to its length, and from far off as a tick.
  const marks = [...strips, ...outposts].map(field => ({ field, x: (field.x - p.x) * zoom, y: (field.z - p.z) * zoom }))
    .filter(({ x, y }) => Math.abs(x) < 220 && Math.abs(y) < 180)
  const thick = range > 6 ? 6 : 10
  for (const { field, x, y } of marks) {
    c.save()
    c.translate(x, y)
    c.rotate(field.heading ?? 0)
    const length = Math.max(2.4 * thick, field.length * zoom)
    c.fillRect(-thick / 2, -length / 2, thick, length)
    if (field === target) {
      c.lineWidth = 5
      c.strokeRect(-18, -18, 36, 36)
    }
    c.restore()
  }
  c.font = 'bold 26px monospace'
  for (const { field, x, y } of roomFor(marks, target)) c.fillText(field.name.slice(0, 3).toUpperCase(), x, y + 8)
  c.rotate(track)
  const aircraft = new Path2D('M0 -31 L20 20 L0 11 L-20 20 Z')
  c.lineWidth = 9
  c.strokeStyle = lit
  c.stroke(aircraft)
  c.fill(aircraft)
  c.restore()
  c.font = 'bold 30px monospace'
  c.fillText('N', 28, 89)
  c.fillText(range + 'NM', 291, 305, 125)
  c.fillText(miles.toFixed(2), 61, 305, 105)
}

// Drawn, since not every machine has a typeface with arrows in it.
function arrow(c: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, size: number) {
  c.beginPath()
  c.moveTo(x + dx * size, y + dy * size)
  c.lineTo(x - (dx * 0.7 + dy) * size, y - (dy * 0.7 + dx) * size)
  c.lineTo(x - (dx * 0.7 - dy) * size, y - (dy * 0.7 - dx) * size)
  c.closePath()
  c.fill()
}

function deviation(c: CanvasRenderingContext2D, dtk: number | undefined, track: number | undefined, xtk: number, ete: number | null) {
  // The needle shows where the course lies. Right of track calls for a left correction.
  c.lineWidth = 4
  for (let dot = -2; dot <= 2; dot++) {
    c.beginPath()
    c.arc(180 + 62 * dot, 179, dot ? 7 : 13, 0, Math.PI * 2)
    if (dot) c.fill()
    else c.stroke()
  }
  if (dtk !== undefined) {
    c.fillRect(175 - Math.round(clamp(xtk, -1, 1) * 124), 149, 10, 60)
    if (Math.abs(xtk) > 1) arrow(c, xtk > 0 ? 21 : 339, 179, xtk > 0 ? -1 : 1, 0, 12)
  }

  c.font = 'bold 30px monospace'
  c.fillText('DTK', 90, 84)
  c.fillText('TRK', 270, 84)
  c.fillText('XTK NM', 90, 242)
  c.fillText('ETE', 270, 242)
  c.font = 'bold 54px monospace'
  c.fillText(dtk === undefined ? '---' : angle(dtk), 90, 135)
  c.fillText(track === undefined ? '---' : angle(track), 270, 135)
  const side = xtk > 0 ? 'R' : 'L'
  const xtkLabel = dtk === undefined ? '---' : Math.abs(xtk) < 0.005 ? 'ON CRS' : Math.abs(xtk).toFixed(2) + side
  c.fillText(xtkLabel, 90, 299, 161)
  c.fillText(formatEte(ete), 270, 299, 161)
}

const surfaces = { gravel: 'GRVL', grass: 'GRAS', rock: 'ROCK', sand: 'SAND', ice: 'ICE' }

function nearest(c: CanvasRenderingContext2D, p: Point) {
  c.save()
  for (const [i, { field, bearing, distance }] of nearestStrips(p, [...strips, ...outposts]).entries()) {
    const y = 54 + i * 66
    if (i) c.fillRect(8, y, w - 16, 2)
    c.textAlign = 'left'
    c.font = 'bold 32px monospace'
    c.fillText(field.name.toUpperCase(), 12, y + 29, 212)
    c.font = 'bold 26px monospace'
    c.fillText(Math.round(field.length) + 'M ' + surfaces[field.surface], 12, y + 57, 212)
    c.textAlign = 'right'
    c.font = 'bold 32px monospace'
    c.fillText(angle(bearing), 348, y + 29)
    c.fillText(distance.toFixed(1) + 'NM', 348, y + 59, 114)
  }
  c.restore()
}

function display() {
  const c = canvas(w, h)
  const map = texture(c)
  const glass = canvas(w, h)
  const rng = random(29)
  // Bezel shade along the upper and outer edges and fine scratches in the polarizer. Daylight
  // glare comes from the lit material, not from paint.
  const tint = glass.createLinearGradient(21, 0, 135, h)
  tint.addColorStop(0, '#13200fb0')
  tint.addColorStop(0.07, '#13200f22')
  tint.addColorStop(0.5, '#13200f00')
  tint.addColorStop(0.94, '#2a361e10')
  tint.addColorStop(1, '#2a361e48')
  glass.fillStyle = tint
  glass.fillRect(0, 0, w, h)
  glass.fillStyle = '#1720100f'
  for (let y = 0; y < h; y += 3) glass.fillRect(0, y, w, 1)
  for (let i = 0; i < 110; i++) {
    glass.strokeStyle = i % 3 ? '#dfe3cc1c' : '#23300c2a'
    glass.beginPath()
    glass.arc(rng() * w, rng() * h, 83, i, i + rng() ** 4 * 0.58)
    glass.stroke()
  }
  let water: Water | undefined
  chart().then(data => { water = { ...data, runs: {} } }).catch(() => { /* Bearings still work without the chart. */ })
  let previous: Fix | undefined, last = ''
  /** Everything the page is about to show, as finely as the glass can show it. */
  function shown(p: Fix, target: Field | undefined, page: Page, leg: Point, speed: number, track: number | undefined, facing: number) {
    if (!target) return page
    if (page === 'nrst') return [page, ...nearestStrips(p, [...strips, ...outposts]).map(n => n.field.name + n.field.length + n.bearing + n.distance.toFixed(1))].join()
    const { bearing, distance } = course(p, target), head = [page, target.name, distance.toFixed(2), speed, track]
    if (page === 'nav') return [...head, bearing].join()
    if (page === 'cdi') return [...head, bearing, Object.values(crossTrack(leg, target, p)).map(v => v?.toFixed(3))].join()
    const pixel = 116 / (scope(distance) * nm)
    return [...head, Math.round(p.x * pixel * 2), Math.round(p.z * pixel * 2), Math.round(facing * 60), strips.length, !!water].join()
  }
  function draw(p: Fix, target: Field | undefined, page: Page, leg: Point) {
    // Use successive ground fixes, so a crosswind or sideslip changes TRK independently of HDG.
    const dt = previous ? p.time - previous.time : 0
    const motion = previous && dt > 0 && dt < 2 ? course(previous, p) : undefined
    const groundSpeed = motion ? motion.distance * nm / dt * kt : 0
    const speed = Math.round(groundSpeed)
    const track = speed && motion ? motion.bearing : undefined
    const exactTrack = speed && previous && motion ? headingDeg(previous, p) : undefined
    previous = { x: p.x, z: p.z, heading: p.heading, time: p.time }
    const facing = exactTrack === undefined ? p.heading : exactTrack * Math.PI / 180
    const next = shown(p, target, page, leg, speed, track, facing)
    if (next === last) return
    last = next
    c.fillStyle = lit
    c.fillRect(0, 0, w, h)
    c.textAlign = 'center'
    // Dark segments read best on a reflective face. Rule the destination off from the page.
    c.fillStyle = c.strokeStyle = dark
    c.fillRect(0, 50, w, 4)
    c.fillRect(9, 8, 84, 36)
    c.fillStyle = lit
    c.font = 'bold 30px monospace'
    c.fillText(page.toUpperCase(), 51, 37, 78)
    c.fillStyle = dark
    c.font = 'bold 38px monospace'
    if (!target) {
      c.fillText('NO STRIPS', 222, 39, 246)
    } else if (page === 'nrst') {
      c.fillText('NEAREST', 222, 39)
      nearest(c, p)
    } else {
      arrow(c, 109, 27, 1, 0, 11)
      c.fillText(target.name.toUpperCase(), 238, 39, 226)
      const { bearing, distance } = course(p, target)
      if (page === 'map') {
        movingMap(c, p, target, distance, facing, water)
      } else if (page === 'cdi') {
        const { dtk, xtk } = crossTrack(leg, target, p)
        deviation(c, dtk, track, xtk, eteMinutes(distance, groundSpeed, headingDeg(p, target), exactTrack))
      } else {
        c.fillRect(178, 54, 4, h - 54)
        c.fillRect(0, 190, w, 4)
        const cell = (x: number, y: number, label: string, value: string) => {
          c.font = 'bold 36px monospace'
          c.fillText(label, x, y, 161)
          c.font = 'bold 76px monospace'
          c.fillText(value, x, y + 76, 161)
        }
        cell(90, 98, 'BRG', distance < 0.001 ? '---' : angle(bearing))
        cell(270, 98, 'DIS NM', distance.toFixed(distance < 10 ? 2 : 1))
        cell(90, 234, 'GS KT', String(speed))
        cell(270, 234, 'TRK', track === undefined ? '---' : angle(track))
      }
    }
    c.drawImage(glass.canvas, 0, 0)
    map.needsUpdate = true
  }
  return { map, draw }
}

// The face reflects cabin light like the rest of the panel. A small lamp under the lower
// bezel adds a faint pool that only reads once the cabin is dark, and the segments block it.
function backlit(map: T.Texture) {
  const c = canvas(64, 64)
  const pool = c.createRadialGradient(22, 70, 4, 22, 70, 92)
  pool.addColorStop(0, '#ffffff')
  pool.addColorStop(0.55, '#b8b8b8')
  pool.addColorStop(1, '#787878')
  c.fillStyle = pool
  c.fillRect(0, 0, 64, 64)
  const material = new T.MeshStandardMaterial({
    map, emissiveMap: texture(c), emissive: 0x9dbf62, emissiveIntensity: 0.34, roughness: 0.42, fog: false,
  })
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= diffuseColor.rgb;')
  }
  return material
}

export function gps(parent: T.Group) {
  const bracket = group(parent)
  const metal = new T.MeshStandardMaterial({ color: 0x777775, metalness: 0.45, roughness: 0.39, fog: false })
  const rubber = new T.MeshStandardMaterial({ color: 0x181b1a, fog: false })
  const plastic = new T.MeshStandardMaterial({ color: 0x464943, roughness: 0.68, fog: false })
  const key = new T.MeshStandardMaterial({ color: 0x676864, fog: false })
  const amber = new T.MeshStandardMaterial({ color: 0xc66828, fog: false })
  // Clamp jaws over the port coaming, ball joint and a short articulated arm.
  for (const y of [0.474, 0.511]) box(bracket, rubber, -0.322, y, -0.577, 0.041, 0.013, 0.076)
  box(bracket, metal, -0.322, 0.493, -0.542, 0.04, 0.052, 0.012)
  rod(bracket, metal, [-0.322, 0.518, -0.568], [-0.322, 0.535, -0.568], 0.007)
  rod(bracket, rubber, [-0.322, 0.53, -0.568], [-0.322, 0.541, -0.568], 0.014, 0.014, 8)
  rod(bracket, metal, [-0.322, 0.493, -0.54], [-0.306, 0.565, -0.396], 0.012)
  sphere(bracket, rubber, -0.306, 0.565, -0.396, 0.025, 0.025, 0.025)
  const unit = group(bracket, -0.289, 0.586, -0.365)
  unit.rotation.set(-0.47, 0.79, 0, 'YXZ')
  function molded(m: T.Material, x: number, y: number, z: number, a: number, b: number, d: number, r: number) {
    mesh(unit, new RoundedBoxGeometry(a, b, d, 2, r), m, x, y, z)
  }
  molded(rubber, 0, 0, -0.008, 0.142, 0.193, 0.046, 0.014)
  molded(plastic, 0, 0, 0.012, 0.139, 0.19, 0.023, 0.01)
  molded(rubber, 0, 0.018, 0.023, 0.127, 0.118, 0.009, 0.004)
  // Flexible stub antenna, ferrule and strain relief.
  rod(unit, metal, [-0.045, 0.09, -0.006], [-0.045, 0.106, -0.006], 0.011)
  rod(unit, rubber, [-0.045, 0.105, -0.006], [-0.045, 0.198, -0.006], 0.011, 0.006)
  sphere(unit, rubber, -0.045, 0.198, -0.006, 0.006, 0.006, 0.006)
  for (let i = 0; i < 6; i++) {
    const y = 0.106 + 0.004 * i
    rod(unit, plastic, [-0.045, y, -0.006], [-0.045, y + 0.002, -0.006], 0.012 - i * 0.0004)
  }
  for (const x of [-0.057, 0.057]) for (const y of [-0.084, 0.084]) {
    rod(unit, metal, [x, y, 0.023], [x, y, 0.024], 0.0033, 0.0031, 12)
    box(unit, rubber, x, y, 0.0241, 0.004, 0.0008, 0.0003).rotation.z = x * 66 + y * 93
  }
  const print = canvas(560, 760)
  print.textAlign = 'center'
  print.fillStyle = '#edd6a0'
  print.font = 'italic bold 39px sans-serif'
  print.fillText('R I D G E    92', 280, 58)
  for (const [i, label] of ['PAGE', 'WPT', 'ENT', 'QUIT', '▲', '▼'].entries()) {
    const x = (i % 3 - 1) * 0.039, y = i < 3 ? -0.055 : -0.078
    molded(rubber, x, y, 0.024, 0.036, 0.022, 0.005, 0.002)
    molded(i === 2 ? amber : key, x, y, 0.026, 0.033, 0.019, 0.009, 0.004)
    print.fillStyle = '#ffffed'
    print.font = 'bold 36px sans-serif'
    if (i > 3) arrow(print, 280 + x * 4000, 379 - y * 4000, 0, i === 4 ? -1 : 1, 15)
    else print.fillText(label, 280 + x * 4000, 392 - y * 4000, 110)
  }
  mesh(unit, new T.PlaneGeometry(0.14, 0.19),
    new T.MeshStandardMaterial({ map: texture(print), alphaTest: 0.35, roughness: 0.91, fog: false }), 0, 0, 0.0306)
  const lcd = display()
  mesh(unit, new T.PlaneGeometry(0.116, 0.103), backlit(lcd.map), 0, 0.018, 0.0277)
  bake(bracket, true)
  return lcd.draw
}
