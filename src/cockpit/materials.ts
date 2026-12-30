import * as T from 'three'
import { random } from '../land'

export function canvas(width: number, height = width) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  // Chrome can hand back a blank canvas from GPU memory when the card runs
  // short, which turned half the fuselage black. Paint in main memory.
  return el.getContext('2d', { willReadFrequently: true })!
}

export function texture(c: CanvasRenderingContext2D) {
  const map = new T.CanvasTexture(c.canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

// Pre-bake a tangent-space normal map from a height canvas so fragments do one
// normalMap fetch instead of bumpMap's three fetches plus screen-space derivatives.
export function normalMapFromCanvas(
  c: CanvasRenderingContext2D,
  strength: number,
  wrap = true,
  repeat?: [number, number],
  channel = 0,
) {
  const { width: w, height: h } = c.canvas
  const src = c.getImageData(0, 0, w, h).data
  const out = new Uint8Array(w * h * 4)
  const sample = (x: number, y: number) => {
    const u = wrap ? ((x % w) + w) % w : Math.max(0, Math.min(w - 1, x))
    const v = wrap ? ((y % h) + h) % h : Math.max(0, Math.min(h - 1, y))
    const idx = (v * w + u) * 4
    if (channel < 0) return (src[idx] * 0.299 + src[idx + 1] * 0.587 + src[idx + 2] * 0.114) / 255
    return src[idx + channel] / 255
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = (sample(x - 1, y) - sample(x + 1, y)) * strength
      const ny = (sample(x, y + 1) - sample(x, y - 1)) * strength
      const inv = 1 / Math.hypot(nx, ny, 1)
      const k = (y * w + x) * 4
      out[k] = Math.round(127.5 + 127.5 * nx * inv)
      out[k + 1] = Math.round(127.5 + 127.5 * ny * inv)
      out[k + 2] = Math.round(127.5 + 127.5 * inv)
      out[k + 3] = 255
    }
  }
  const map = new T.DataTexture(out, w, h)
  map.flipY = true
  if (wrap) map.wrapS = map.wrapT = T.RepeatWrapping
  if (repeat) map.repeat.set(repeat[0], repeat[1])
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

// Broad strips of sky, sunlit windows and dark upholstery in the polished hardware.
// Three prefilters this once, without a reflection camera or a scene-wide light change.
let light: T.Texture | undefined
export const cabinLight = () => (light ??= windows())
function windows() {
  const c = canvas(256, 128)
  const sky = c.createLinearGradient(0, 0, 0, 128)
  for (const [at, color] of [
    [0, '#445469'],
    [0.31, '#bedcee'],
    [0.49, '#ffe6bd'],
    [0.52, '#74624c'],
    [0.65, '#241815'],
    [1, '#0c0b09'],
  ] as const)
    sky.addColorStop(at, color)
  c.fillStyle = sky
  c.fillRect(0, 0, 256, 128)
  c.fillStyle = '#161a1f'
  c.fillRect(0, 0, 256, 26)
  for (const x of [9, 72, 112, 137, 195, 245]) c.fillRect(x, 26, 5, 45)
  c.fillStyle = '#fffefa'
  c.fillRect(38, 30, 12, 28)
  const map = texture(c)
  map.mapping = T.EquirectangularReflectionMapping
  return map
}

function grain(weave: boolean) {
  const rng = random(346)
  const c = canvas(256)
  const data = c.createImageData(256, 256)
  for (let i = 0; i < 256 * 256; i++) {
    const thread = weave ? ((i & 2) === ((i >> 8) & 2) ? 40 : -40) : 0
    const n = 153 + (rng() - 0.5) * 105 + thread
    data.data.set([n, n, n, 255], i * 4)
  }
  c.putImageData(data, 0, 0)
  const map = new T.CanvasTexture(c.canvas)
  map.wrapS = map.wrapT = T.RepeatWrapping
  if (weave) map.repeat.set(2, 4)
  const normal = normalMapFromCanvas(c, weave ? 0.5 : 0.25, true, weave ? [2, 4] : undefined)
  return { map, normal }
}

function plexiglass(envMap: T.Texture) {
  const c = canvas(1024, 512)
  const rng = random(928)
  const tint = c.createLinearGradient(0, 0, 0, 512)
  tint.addColorStop(0, '#97c3da21')
  tint.addColorStop(0.24, '#dceffc08')
  tint.addColorStop(0.73, '#f8ead405')
  tint.addColorStop(1, '#b8d4e523')
  c.fillStyle = tint
  c.fillRect(0, 0, 1024, 512)
  // A few incomplete wiping arcs and pits catch the light, mostly by the seal.
  for (let i = 0; i < 220; i++) {
    c.beginPath()
    c.strokeStyle = 'rgba(255,247,218,' + rng() * 0.16 + ')'
    const start = 3.2 + rng() * 2.9
    c.arc(502, 531, 160 + rng() * 530, start, start + rng() ** 3 * 0.32)
    c.lineWidth = 0.25 + rng() * 0.5
    c.stroke()
  }
  for (let i = 0; i < 950; i++) {
    c.fillStyle = rng() > 0.5 ? '#48332129' : '#fff9db44'
    c.fillRect(rng() * 1024, rng() * 512, 1.4 * rng(), rng() * 1.4)
  }
  return new T.MeshStandardMaterial({
    map: texture(c),
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    envMap,
    roughness: 0.13,
    envMapIntensity: 0.48,
    forceSinglePass: true,
    fog: false,
  })
}

// Smooth value noise that tiles across the map, in -1..1.
function field(rand: () => number, cells: number) {
  const g = Array.from({ length: cells * cells }, () => rand() * 2 - 1)
  const at = (i: number, j: number) => g[(i % cells) + (j % cells) * cells]
  return (u: number, v: number) => {
    const x = u * cells,
      y = v * cells,
      i = Math.floor(x),
      j = Math.floor(y)
    const sx = (x - i) ** 2 * (3 - 2 * (x - i)),
      sy = (y - j) ** 2 * (3 - 2 * (y - j))
    const top = at(i, j) + (at(i + 1, j) - at(i, j)) * sx
    return top + (at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx - top) * sy
  }
}

// Surface colour carries broad handling wear. The fine grain in roughness and normal relief
// remains independent so it survives a change in sun angle. Both maps keep their contrast low
// at the scale of a few texels, so a lining panel across the cabin settles to an even tone.
//
// The vinyl: sun-faded saddle brown, rubbed lighter at the edges of each panel, with a dull
// thumb-polished patch where the belt latch rests (the cushion's middle, see outfit.ts) and a
// stitched repair in its front corner on the door side.
function vinylLining(c: CanvasRenderingContext2D, rand: () => number) {
  const broad = field(rand, 5),
    mottle = field(rand, 19),
    pebble = field(rand, 170)
  const image = c.createImageData(512, 512)
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const u = x / 512,
        v = y / 512
      const edge = Math.min(u, v, 1 - u, 1 - v)
      const value = 197 + 10 * broad(u, v) + 5 * mottle(u, v) + 5 * pebble(u, v) + (rand() - 0.5) * 4 + 12 * Math.exp(-edge * 16)
      image.data.set([value, value, value, 255], 4 * (512 * y + x))
    }
  c.putImageData(image, 0, 0)
  // Soft creases: a dark fold with a faint lit lip beside it.
  for (let i = 0; i < 46; i++) {
    const x = rand() * 512,
      y = rand() * 512,
      dx = 14 + rand() * 30,
      dy = (rand() - 0.5) * 20
    for (const [shift, color] of [
      [0, '#3d241926'],
      [1.4, '#fff1d614'],
    ] as const) {
      c.strokeStyle = color
      c.lineWidth = 1 + rand() * 1.2
      c.beginPath()
      c.moveTo(x, y + shift)
      c.quadraticCurveTo(x + dx / 2, y + dy + shift + (rand() - 0.5) * 8, x + dx, y + dy / 2 + shift)
      c.stroke()
    }
  }
  // Where the latch rubs: the grain polished flat and the brown worn toward tan.
  const rub = c.createRadialGradient(256, 250, 4, 256, 250, 54)
  rub.addColorStop(0, '#f2dcc038')
  rub.addColorStop(0.65, '#e9d0b01c')
  rub.addColorStop(1, '#e9d0b000')
  c.save()
  c.translate(256, 250)
  c.scale(1, 0.52)
  c.translate(-256, -250)
  c.fillStyle = rub
  c.fillRect(190, 140, 132, 220)
  c.restore()
  for (let i = 0; i < 14; i++) {
    c.strokeStyle = '#fff3df18'
    c.lineWidth = 0.8
    c.beginPath()
    c.ellipse(256 + (rand() - 0.5) * 30, 250 + (rand() - 0.5) * 10, 18 + rand() * 24, 5 + rand() * 8, 0, Math.PI * (1 + rand()), Math.PI * (1.3 + rand()))
    c.stroke()
  }
  // The repair: a newer, less faded piece, its edge lifted a little and its stitches pulled in.
  c.fillStyle = '#5a2c1630'
  c.beginPath()
  c.roundRect(340, 99, 74, 54, 7)
  c.fill()
  c.strokeStyle = '#fff0d424'
  c.lineWidth = 1
  c.beginPath()
  c.roundRect(340.5, 98.5, 74, 54, 7)
  c.stroke()
  c.setLineDash([2.2, 1.8])
  c.strokeStyle = '#26170e70'
  c.beginPath()
  c.roundRect(344, 103, 66, 46, 5)
  c.stroke()
  c.setLineDash([])
}

export const stringerHeights = [-0.145, 0.112] as const

// The cloth: a sun-faded tan lining laced to the longerons at the top and bottom of each panel and
// sewn at two seams near the uprights. Between laces the edge sags; from each lace short draw
// lines pull into the cloth, and a few long tension lines run across the field.
function clothLining(c: CanvasRenderingContext2D, rand: () => number) {
  const broad = field(rand, 6),
    slub = field(rand, 64)
  const image = c.createImageData(512, 512)
  for (let y = 0; y < 512; y++)
    for (let x = 0; x < 512; x++) {
      const u = x / 512,
        v = y / 512
      const edge = Math.min(u, v, 1 - u, 1 - v)
      const sag = Math.abs(Math.sin((Math.PI * (x - 16)) / 32))
      const scallop = -13 * sag * (Math.exp(-y / (5 + 9 * sag)) + Math.exp(-(511 - y) / (5 + 9 * sag)))
      const thread = ((x ^ y) & 1 ? 2.5 : -2.5) + ((y >> 1) & 1 ? 1.5 : -1.5)
      const value =
        168 + 9 * (1 - v) ** 2 + 6 * broad(u, v) + 3 * slub(u, v) + thread + (rand() - 0.5) * 6 + scallop - 34 * Math.exp(-edge * 28)
      image.data.set([value, value, value, 255], 4 * (512 * y + x))
    }
  c.putImageData(image, 0, 0)
  const line = (color: string | CanvasGradient, width: number, points: number[]) => {
    c.strokeStyle = color
    c.lineWidth = width
    c.beginPath()
    c.moveTo(points[0], points[1])
    c.quadraticCurveTo(points[2], points[3], points[4], points[5])
    c.stroke()
  }
  // Draw lines from each lace, top and bottom, fading into the panel.
  for (let x = 16; x < 512; x += 32)
    for (const [y0, dir] of [
      [1, 1],
      [511, -1],
    ])
      for (const s of [-1, 1]) {
        const reach = 26 + rand() * 18,
          spread = s * (10 + rand() * 9)
        const fade = c.createLinearGradient(x, y0, x + spread, y0 + dir * reach)
        fade.addColorStop(0, '#3a2b1e2e')
        fade.addColorStop(1, '#3a2b1e00')
        line(fade, 1.6, [x, y0, x + spread * 0.4, y0 + dir * reach * 0.5, x + spread, y0 + dir * reach])
        const lit = c.createLinearGradient(x, y0, x + spread, y0 + dir * reach)
        lit.addColorStop(0, '#fff4dc1e')
        lit.addColorStop(1, '#fff4dc00')
        line(lit, 1.2, [x + s * 1.5, y0, x + spread * 0.4 + s * 1.5, y0 + dir * reach * 0.5, x + spread + s * 1.5, y0 + dir * reach])
      }
  // Double lockstitch either side of each raised stringer. The face
  // of the sidewall box runs from y = .315 to -.347 in cabin space.
  for (const height of stringerHeights) {
    const y = (0.315 - height) * 512 / 0.662
    const ridge = c.createLinearGradient(0, y - 16, 0, y + 16)
    ridge.addColorStop(0, '#261b1200')
    ridge.addColorStop(0.35, '#fff5d435')
    ridge.addColorStop(0.69, '#24170b52')
    ridge.addColorStop(1, '#261b1200')
    c.fillStyle = ridge
    c.fillRect(0, y - 16, 512, 32)
    for (const edge of [y - 8, y + 8])
      for (let x = 0; x < 512; x += 4) {
        c.fillStyle = '#27191388'
        c.fillRect(x, edge, 3.4, 1.9)
        c.fillStyle = '#f8e6bdad'
        c.fillRect(x, edge - 0.4, 2.8, 1.1)
      }
  }
  // Long tension lines between the seams.
  for (let i = 0; i < 9; i++) {
    const x = 150 + rand() * 60,
      y = 60 + rand() * 390,
      length = 120 + rand() * 120,
      rise = (rand() - 0.5) * 50
    line('#3a2b1e14', 3, [x, y, x + length / 2, y + rise / 2 + (rand() - 0.5) * 14, x + length, y + rise])
    line('#fff4dc10', 2, [x, y + 2.5, x + length / 2, y + rise / 2 + 2.5, x + length, y + rise + 2.5])
  }
  // Seams near the uprights: a crease, the ridges of the turned allowance, the stitch line and
  // small puckers where the thread has drawn the cloth in.
  for (const x of [138, 374]) {
    c.fillStyle = '#fff4dc14'
    c.fillRect(x - 6, 0, 4, 512)
    c.fillRect(x + 3, 0, 4, 512)
    c.fillStyle = '#2e22174d'
    c.fillRect(x - 1, 0, 2, 512)
    c.fillStyle = '#e8d9bb38'
    for (let y = 1; y < 512; y += 5) c.fillRect(x + 4, y, 1, 3)
    c.strokeStyle = '#3a2b1e1c'
    c.lineWidth = 1
    for (let y = 3; y < 512; y += 7) {
      c.beginPath()
      c.moveTo(x - 2, y)
      c.lineTo(x - 7, y + 4)
      c.moveTo(x + 2, y)
      c.lineTo(x + 8, y + 4)
      c.stroke()
    }
  }
}

function lining(leather: boolean) {
  const c = canvas(512)
  ;(leather ? vinylLining : clothLining)(c, random(leather ? 594 : 168))
  return texture(c)
}

// The plywood floor, 0.734 m across and 1.924 m long with the nose at the top. Varnish holds along
// the walls. Boots have scoured it pale where the heels rest, and the silt they carried in has dried
// in smears along the line of the feet, in tread prints, and in drifts against the edges.
export function floorboards() {
  const w = 512, h = 1344, wide = 0.734, long = 1.924
  const c = canvas(w, h), rng = random(272)
  const waves = field(rng, 5), blotch = field(rng, 23), fibre = field(rng, 151), speck = field(rng, 311)
  const step = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
  }
  // Boot prints: middle of the sole across and along the floor, m, and the way it points.
  const prints = [
    [-0.2, 0.78, 0.12, 1], [0.17, 0.72, -0.16, 1], [-0.06, 1.0, 0.3, 0.8], [0.25, 1.16, -0.1, 0.9], [-0.24, 1.3, 0.06, 0.7], [0.08, 1.45, -0.2, 0.75],
  ].map(([x, y, turn, fresh]) => ({ x, y, c: Math.cos(turn), s: Math.sin(turn), fresh }))
  const image = c.createImageData(w, h)
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const u = i / w, v = j / h, x = (u - 0.5) * wide, y = v * long
      const bend = 0.02 + 0.02 * waves(u, v)
      const grain = 0.6 * fibre(u + bend, v * 0.045) + 0.4 * fibre((u + bend) * 0.43 + 0.3, v * 0.021)
      const ring = Math.sin(70 * (u + 3 * bend) + 6 * waves(u * 0.5, v * 0.3))
      const patch = blotch(u, v * 0.7), fine = speck(u, v), streak = fibre(u, v * 0.16)
      // The heels rest and slide here, between the pedals and the seat.
      const heel = (px: number, py: number, rx: number, ry: number) => Math.exp(-(((x - px) / rx) ** 2) - ((y - py) / ry) ** 2)
      const tread = Math.max(heel(-0.15, 0.5, 0.075, 0.2), heel(0.15, 0.5, 0.075, 0.2), 0.75 * heel(0, 1.05, 0.2, 0.3))
      const wear = step(0.32, 0.72, tread + 0.22 * patch + 0.16 * streak)
      let r = 98 + 17 * grain + 9 * ring + 7 * patch, g = 66 + 13 * grain + 7 * ring + 5 * patch, b = 40 + 9 * grain + 5 * ring + 3 * patch
      const bare = 142 + 24 * grain + 8 * streak
      r += (bare - r) * wear * 0.8
      g += (bare * 0.8 - g) * wear * 0.8
      b += (bare * 0.59 - b) * wear * 0.8
      // Silt: thick against the walls and the firewall, thin and drawn out where feet drag it.
      const wall = Math.exp(-(wide / 2 - Math.abs(x)) / 0.035) + Math.exp(-y / 0.12) + 0.6 * Math.exp(-Math.abs(Math.abs(x) - 0.253) / 0.022) * step(0.85, 0.6, y)
      let mud = step(0.5, 1.1, 0.75 * wall + 0.5 * patch + 0.34 * waves(u, v) + 0.22 * fine)
      mud = Math.max(mud, 0.7 * step(0.42, 0.95, 0.5 * tread + 0.75 * streak * (0.6 + patch) + 0.25 * fine))
      for (const p of prints) {
        const dx = x - p.x, dy = y - p.y
        if (Math.abs(dx) > 0.19 || Math.abs(dy) > 0.19) continue
        const a = dx * p.c + dy * p.s, l = dy * p.c - dx * p.s // across the sole, and toward the heel
        const half = l < 0.04 ? 0.049 - 0.018 * step(-0.06, -0.15, l) - 0.006 * step(-0.02, 0.04, l) : 0.037
        const sole = step(0.006, -0.004, Math.abs(a) - half) * step(0.156, 0.146, Math.abs(l)) * step(0.004, 0.012, Math.abs(l - 0.052))
        if (!sole) continue
        const lug = step(-0.1, 0.35, Math.sin(l * 330 + (l < 0.05 ? 90 * Math.abs(a) : 0))) * step(0.003, 0.007, Math.abs(a))
        mud = Math.max(mud, 0.85 * p.fresh * sole * lug * step(-0.45, 0.25, patch + 0.5 * fine + 0.4 * waves(v, u)))
      }
      const silt = 112 + 12 * patch + 15 * fine
      r += (silt - r) * mud * 0.86
      g += (silt * 0.85 - g) * mud * 0.86
      b += (silt * 0.64 - b) * mud * 0.86
      const k = 4 * (j * w + i)
      image.data[k] = r
      image.data[k + 1] = g
      image.data[k + 2] = b
      image.data[k + 3] = 255
    }
  c.putImageData(image, 0, 0)
  // The joints of three boards, and the shade in them.
  for (const x of [w / 3, (2 * w) / 3]) {
    c.fillStyle = '#120c0799'
    c.fillRect(x - 1, 0, 2, h)
    c.fillStyle = '#d9b48626'
    c.fillRect(x + 1.2, 0, 1, h)
  }
  // Scratches run the way the feet do, a dark cut with a lit burr.
  c.lineCap = 'round'
  for (let i = 0; i < 230; i++) {
    const side = rng() < 0.5 ? -1 : 1
    const x = w / 2 + side * (0.15 + (rng() - 0.5) * 0.17) * (w / wide), y = (0.28 + rng() * 0.95) * (h / long)
    const run = (6 + rng() ** 3 * 120), lean = (rng() - 0.5) * 0.5, bow = (rng() - 0.5) * 9
    for (const [shift, ink] of [[0, '#1d130b'], [0.9, '#e2c19a']] as const) {
      c.strokeStyle = ink + (shift ? '3a' : '66')
      c.lineWidth = 0.6 + rng() * 0.7
      c.beginPath()
      c.moveTo(x + shift, y)
      c.quadraticCurveTo(x + shift + (lean * run) / 2 + bow, y + run / 2, x + shift + lean * run, y + run)
      c.stroke()
    }
  }
  // Loose grit off the strip: broken stones, no two alike, swept into the corners.
  for (let i = 0; i < 210; i++) {
    const edge = i % 3 > 0
    const x = edge ? (rng() < 0.5 ? rng() ** 2 * 60 : w - rng() ** 2 * 60) : rng() * w, y = edge ? rng() * h : rng() ** 2 * h * 0.7
    const size = 0.9 + rng() ** 4 * 4, tone = 88 + rng() * 74, turn = rng() * 6
    for (const [ox, oy, ink] of [[size * 0.5, size * 0.6, '#0a070488'], [0, 0, `rgb(${tone},${tone * 0.96},${tone * 0.9})`], [-size * 0.2, -size * 0.25, '#fff4dd38']] as const) {
      c.fillStyle = ink
      c.beginPath()
      for (let k = 0; k < 6; k++) {
        const a = turn + k * 1.047, r = size * (0.62 + 0.5 * Math.abs(Math.sin(k * 7.3 + i))) * (ox < 0 ? 0.5 : 1)
        c.lineTo(x + ox + r * Math.cos(a), y + oy + r * 0.8 * Math.sin(a))
      }
      c.fill()
    }
  }
  const map = texture(c)
  const normalMap = normalMapFromCanvas(c, 0.75, false, undefined, -1)
  return new T.MeshStandardMaterial({ map, roughness: 0.88, normalMap, fog: false })
}

function wornSteel(chipped = false) {
  const c = canvas(128, 512)
  const rng = random(430)
  const shade = c.createLinearGradient(0, 0, 0, 512)
  shade.addColorStop(0, '#343431')
  shade.addColorStop(0.17, '#737366')
  shade.addColorStop(0.53, '#686d66')
  shade.addColorStop(0.9, '#555951')
  shade.addColorStop(1, '#38382f')
  c.fillStyle = shade
  c.fillRect(0, 0, 128, 512)
  for (let j = 0; j < 280; j++) {
    c.save()
    c.translate(rng() * 128, rng() * 512)
    c.rotate(rng() - 0.5)
    c.fillStyle = j % 4 ? '#3a352e45' : '#e1d8c666'
    c.fillRect(0, 0, rng() * 2, rng() ** 4 * 13)
    c.restore()
  }
  if (!chipped) return c
  // Worn primer around a smaller core of exposed metal, mostly near the
  // welded ends. Drag marks follow the length of the tube.
  for (let i = 0; i < 58; i++) {
    const x = rng() * 128,
      y = 256 + (i % 2 ? 1 : -1) * 256 * Math.sqrt(rng())
    c.fillStyle = '#d2c19755'
    c.fillRect(x, y, 1.3, 4 + rng() ** 3 * 25)
    for (let j = 0; j < 7; j++) {
      const u = x + rng() * 5,
        v = y + rng() * 9
      c.fillStyle = '#503a22bc'
      c.fillRect(u - 0.8, v - 0.5, 2.8, 2.4)
      c.fillStyle = '#d7cfb9bf'
      c.fillRect(u, v, 1.6, 1.3)
    }
  }
  return c
}

export function materials() {
  const envMap = cabinLight()
  const { map: noise, normal: noiseNormal } = grain(false)
  const { map: cloth, normal: clothNormal } = grain(true)
  const finish = (color: number, roughness: number, metalness = 0) =>
    new T.MeshStandardMaterial({
      color,
      roughness,
      roughnessMap: noise,
      metalness,
      envMap,
      envMapIntensity: 0.65,
      fog: false,
    })
  const paint = (color: number) =>
    new T.MeshPhysicalMaterial({
      color,
      roughness: 0.72,
      roughnessMap: noise,
      clearcoat: 0.32,
      clearcoatRoughness: 0.29,
      metalness: 0.24,
      envMap,
      envMapIntensity: 0.68,
      fog: false,
    })
  const vinyl = (color: number) =>
    new T.MeshStandardMaterial({
      color,
      roughness: 0.96,
      roughnessMap: noise,
      normalMap: noiseNormal,
      normalScale: new T.Vector2(0.65, 0.65),
      envMap,
      envMapIntensity: 0.45,
      fog: false,
    })
  const aluminum = finish(0xb6b2a8, 0.59, 0.78)
  aluminum.normalMap = noiseNormal
  aluminum.normalScale = new T.Vector2(0.2, 0.2)
  const rubber = vinyl(0x252425)
  rubber.roughnessMap = cloth
  const yellow = paint(0xffb218)
  yellow.side = T.DoubleSide
  yellow.normalMap = noiseNormal
  yellow.normalScale = new T.Vector2(0.45, 0.45)
  const linen = finish(0xffb818, 0.98)
  linen.side = T.DoubleSide
  linen.roughnessMap = cloth
  linen.normalMap = clothNormal
  linen.normalScale = new T.Vector2(0.8, 0.8)
  const tube = paint(0xffffff)
  tube.fog = true
  tube.map = texture(wornSteel())
  // Keep the engine exhaust finish separate from the chipped cabin enamel.
  const frame = tube.clone()
  frame.fog = false
  const enamel = wornSteel(true)
  frame.map = texture(enamel)
  frame.normalMap = normalMapFromCanvas(enamel, -0.43)
  frame.metalness = 0.1
  frame.clearcoatRoughness = 0.22
  frame.envMapIntensity = 0.94
  const seat = vinyl(0x985d42)
  seat.map = lining(true)
  const fabric = finish(0xb29972, 1)
  fabric.map = lining(false)
  fabric.envMapIntensity = 0.92
  fabric.roughnessMap = cloth
  fabric.normalMap = clothNormal
  fabric.normalScale = new T.Vector2(0.6, 0.6)
  fabric.side = T.DoubleSide
  const webbing = finish(0x514b39, 1)
  webbing.map = cloth
  webbing.normalMap = clothNormal
  webbing.normalScale = new T.Vector2(0.6, 0.6)
  return {
    tube,
    frame,
    webbing,
    yellow,
    linen,
    rubber,
    red: paint(0xaa2817),
    metal: aluminum,
    polish: finish(0xd9d9d6, 0.2, 1),
    rim: finish(0x393b3b, 0.38, 0.6),
    seal: vinyl(0x191b1d),
    stitch: finish(0xb1a180, 0.89),
    pad: vinyl(0x323434),
    seat,
    glass: plexiglass(envMap),
    fabric,
  }
}

export type Finishes = ReturnType<typeof materials>
