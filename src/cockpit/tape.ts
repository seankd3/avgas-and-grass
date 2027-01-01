// Two battered cassette players: a flat one propped on the airplane's dash, wired to its bus, and a
// bigger one on the hangar workbench, on the mains. Each is a thing with a place: its speaker is
// heard from there, through the cabin, the headset, the engine or a wall like anything else.
//
// The works are in deck.ts and the recordings in src/audio/tape.ts. This file is what you see, press
// and hear.
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Sound } from '../audio'
import { clack, sideLength, tapeRate, tapes, type Clack, type TapeId } from '../audio/tape'
import { absorptionCutoff } from '../audio/space'
import { random } from '../land'
import { group, knob, mesh } from '../shapes'
import { prompt } from '../ui/bindings'
import { Deck, keys, wow, type DeckKey } from './deck'
import type { CockpitControls } from './interaction'
import { cabinLight } from './materials'

// ── The machine ──

const W = 0.17, H = 0.05, D = 0.15
const pitch = 0.031 // between keys
const names: Record<DeckKey, string> = { rewind: 'Rewind', play: 'Play', forward: 'Fast forward', stop: 'Stop', eject: 'Eject' }
const paint = (color: number, roughness: number, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness })

function drawn(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d')!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return new T.MeshStandardMaterial({ map, roughness: 0.8 })
}
// The paper label of a home-made tape, in ballpoint.
const label = (id: TapeId) =>
  drawn(512, 192, (c) => {
    c.scale(2, 2)
    const t = tapes.find((x) => x.id === id)!
    c.fillStyle = '#e9e2cb'
    c.fillRect(0, 0, 256, 96)
    c.fillStyle = '#b4472f'
    c.fillRect(0, 0, 256, 12)
    c.fillStyle = '#26345e'
    c.font = "bold 32px 'Courier New', 'IBM Plex Mono', monospace"
    c.fillText(t.title, 14, 52, 228)
    c.font = "22px 'Courier New', 'IBM Plex Mono', monospace"
    c.fillText(t.kind, 14, 82, 228)
  })
// Everything but the paper labels wears one sheet of finishes, so the whole machine is one paint:
// each piece takes its part of the sheet, and its own colour over it. Pixels: x, y, width, height.
const sheet = {
  plastic: [0, 0, 512, 512], steel: [512, 0, 256, 256], cloth: [512, 256, 256, 256], grille: [768, 0, 256, 640],
  shell: [0, 896, 384, 128], deck: [0, 640, 768, 256], front: [384, 896, 640, 64],
  rewind: [0, 512, 144, 128], play: [144, 512, 144, 128], forward: [288, 512, 144, 128], stop: [432, 512, 144, 128], eject: [576, 512, 144, 128],
} as const
type Finish = keyof typeof sheet
function finishes(shell: number) {
  const rng = random(shell), tint = '#' + new T.Color(shell).getHexString()
  const surface = document.createElement('canvas')
  surface.width = surface.height = 1024
  const c = surface.getContext('2d')!
  // Green is roughness and blue is metalness, drawn at half size.
  const response = document.createElement('canvas')
  response.width = response.height = 512
  const o = response.getContext('2d')!
  o.scale(0.5, 0.5)
  const fill = (name: Finish, color: string, rough: number, metal = 0) => {
    const [x, y, w, h] = sheet[name]
    c.fillStyle = color
    c.fillRect(x, y, w, h)
    o.fillStyle = `rgb(0,${Math.round(255 * rough)},${255 * metal})`
    o.fillRect(x, y, w, h)
  }
  // Moulded plastic with a sprayed grain, polished and chipped along the edges where hands go.
  const moulded = (x: number, y: number, w: number, h: number, wear: number) => {
    for (let i = 0; i < w * h * 0.07; i++) {
      c.fillStyle = i % 2 ? '#ffffff20' : '#0000002c'
      c.fillRect(x + rng() * w, y + rng() * h, 1.6, 1.6)
    }
    for (let i = 0; i < 26 * wear; i++) {
      c.strokeStyle = i % 3 ? '#ffffff26' : '#00000030'
      c.lineWidth = 0.8
      const u = x + rng() * w, v = y + rng() * h, a = rng() * 6, l = 8 + rng() ** 3 * 70
      c.beginPath()
      c.moveTo(u, v)
      c.lineTo(Math.min(x + w, Math.max(x, u + l * Math.cos(a))), Math.min(y + h, Math.max(y, v + l * Math.sin(a))))
      c.stroke()
    }
  }
  fill('plastic', '#d8d8d8', 0.62)
  const [px, py, pw, ph] = sheet.plastic
  moulded(px, py, pw, ph, 3)
  for (let i = 0; i < 420; i++) {
    const along = rng() * pw, deep = rng() ** 3 * 13, side = i % 4
    const [x, y] = side === 0 ? [along, deep] : side === 1 ? [along, ph - deep] : side === 2 ? [deep, along] : [pw - deep, along]
    c.fillStyle = i % 5 ? '#ffffff66' : '#00000040'
    c.fillRect(px + x, py + y, side < 2 ? 2 + rng() * 20 : 1.4, side < 2 ? 1.4 : 2 + rng() * 20)
  }
  const brushed = (name: Finish) => {
    fill(name, '#a3a29c', 0.38, 1)
    const [x, y, w, h] = sheet[name]
    for (let i = 0; i < 700; i++) {
      c.fillStyle = i % 2 ? '#ffffff26' : '#3a393522'
      const u = rng() * w
      c.fillRect(x + u, y + rng() * h, Math.min(w - u, 6 + rng() * 60), 1)
    }
    for (let i = 0; i < 40; i++) {
      o.fillStyle = 'rgb(0,130,255)'
      const u = rng() * w
      o.fillRect(x + u, y + rng() * h, Math.min(w - u, 30), 2)
    }
  }
  brushed('steel')
  fill('cloth', '#a5a59d', 0.72)
  for (let i = 0; i < 256; i += 5) {
    c.fillStyle = '#5f605a38'
    c.fillRect(512 + i, 256, 1.6, 256)
    c.fillStyle = '#ffffff24'
    c.fillRect(512, 256 + i, 256, 1.6)
  }
  // The key signs, filled with black paint that thumbs have thinned.
  for (const key of keys) {
    brushed(key)
    const [x, y, w, h] = sheet[key], u = x + w / 2, v = y + h / 2
    c.fillStyle = '#1b1c1c'
    const arrow = (at: number, way: number) => {
      c.beginPath()
      c.moveTo(at - way * 15, v - 24)
      c.lineTo(at + way * 17, v)
      c.lineTo(at - way * 15, v + 24)
      c.fill()
    }
    if (key === 'rewind') arrow(u - 16, -1), arrow(u + 16, -1)
    if (key === 'play') arrow(u, 1)
    if (key === 'forward') arrow(u - 16, 1), arrow(u + 16, 1)
    if (key === 'stop') c.fillRect(u - 19, v - 20, 38, 40)
    if (key === 'eject') c.fillRect(u - 24, v + 13, 48, 10), c.beginPath(), c.moveTo(u - 25, v + 6), c.lineTo(u, v - 24), c.lineTo(u + 25, v + 6), c.fill()
    for (let i = 0; i < 26; i++) {
      c.fillStyle = '#b9b8b28c'
      c.fillRect(u - 34 + rng() * 60, v - 24 + rng() * 48, 3 + rng() * 9, 1.4)
    }
  }
  // Punched steel over the speaker, painted, with the dark cone behind its holes.
  fill('grille', '#3b3d3d', 0.5, 0.4)
  for (let row = 0; row * 17 < 640; row++)
    for (let i = 0; i < 14; i++) {
      const x = 768 + 18 + i * 17 + (row % 2) * 8.5, y = 10 + row * 17
      if (x > 1012) continue
      for (const [dy, r, ink] of [[1.6, 6.2, '#8b8d8c66'], [0, 5.6, '#050505']] as const) {
        c.fillStyle = ink
        c.beginPath()
        c.arc(x, y + dy, r, 0, 2 * Math.PI)
        c.fill()
      }
    }
  // A cassette's top: two hubs in a window, the tape wound on them, five little screws.
  fill('shell', '#26272a', 0.42)
  c.fillStyle = '#0c0a09'
  c.beginPath()
  c.roundRect(112, 911, 160, 54, 8)
  c.fill()
  c.fillStyle = '#3a261c'
  for (const [x, r] of [[122, 34], [262, 22]]) {
    c.save()
    c.beginPath()
    c.roundRect(114, 913, 156, 50, 7)
    c.clip()
    c.beginPath()
    c.arc(x, 938, r + 18, 0, 2 * Math.PI)
    c.fill()
    c.restore()
  }
  for (const [x, y] of [[12, 908], [372, 908], [12, 1012], [372, 1012], [192, 1010]]) {
    c.fillStyle = '#77787a'
    c.beginPath()
    c.arc(x, y, 5, 0, 2 * Math.PI)
    c.fill()
    c.fillStyle = '#1a1a1a'
    c.fillRect(x - 4, y - 0.8, 8, 1.6)
  }
  // The front of the top, screened in cream: maker, counter, and the marks round the volume wheel.
  const cream = '#d9d2bd', shade = '#0c0d0d'
  const text = (s: string, x: number, y: number, size: number, color: string = cream, align: CanvasTextAlign = 'left', style = 'bold ') => {
    c.fillStyle = color
    c.textAlign = align
    c.font = style + size + 'px sans-serif'
    c.fillText(s, x, y)
  }
  fill('deck', tint, 0.62)
  moulded(0, 640, 768, 256, 2)
  text('TAKU', 26, 716, 62, cream, 'left', 'italic 900 ')
  text('CASSETTE RECORDER  CR-210', 28, 752, 22)
  c.fillStyle = cream
  c.fillRect(28, 770, 330, 3)
  text('AUTO STOP', 28, 806, 20)
  text('MIC', 214, 806, 20)
  for (let i = 0; i < 7; i++) {
    c.fillStyle = shade
    c.beginPath()
    const a = (i * Math.PI) / 3
    c.arc(284 + (i ? 9 * Math.cos(a) : 0), 799 + (i ? 9 * Math.sin(a) : 0), 2.8, 0, 2 * Math.PI)
    c.fill()
  }
  c.fillStyle = shade
  c.beginPath()
  c.roundRect(410, 676, 124, 60, 6)
  c.fill()
  for (const [i, digit] of [...'047'].entries()) {
    const x = 418 + i * 37, drum = c.createLinearGradient(0, 682, 0, 730)
    for (const [t, ink] of [[0, '#6f6d65'], [0.45, '#efece0'], [1, '#5d5b54']] as const) drum.addColorStop(t, ink)
    c.fillStyle = drum
    c.fillRect(x, 682, 34, 48)
    text(digit, x + 17, 719, 36, '#17181a', 'center')
  }
  text('COUNTER', 472, 762, 18, cream, 'center')
  text('VOLUME', 662, 872, 20, cream, 'center')
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * (0.8 + i * 0.14)
    c.strokeStyle = cream
    c.lineWidth = 3
    c.beginPath()
    c.moveTo(662 + 84 * Math.cos(a), 766 + 84 * Math.sin(a))
    c.lineTo(662 + (i % 5 ? 92 : 98) * Math.cos(a), 766 + (i % 5 ? 92 : 98) * Math.sin(a))
    c.stroke()
  }
  fill('front', tint, 0.55)
  moulded(384, 896, 640, 64, 1)
  for (const [i, word] of ['REW', 'PLAY', 'F.FWD', 'STOP', 'EJECT'].entries())
    text(word, 384 + 320 + ((i - 2) * pitch * 640) / (W - 0.016), 941, 34, cream, 'center')
  const map = new T.CanvasTexture(surface), gloss = new T.CanvasTexture(response)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  return new T.MeshStandardMaterial({ map, roughnessMap: gloss, metalnessMap: gloss, metalness: 1, vertexColors: true, envMap: cabinLight(), envMapIntensity: 0.7 })
}
/** Lays a piece's own unwrap on its part of the sheet, in its own colour. */
function wear(g: T.BufferGeometry, finish: Finish, color = 0xffffff) {
  const [x, y, w, h] = sheet[finish], { uv } = g.attributes, tint = new T.Color(color).toArray()
  const box = new T.Box2(), at = new T.Vector2()
  for (let i = 0; i < uv.count; i++) box.expandByPoint(at.fromBufferAttribute(uv as T.BufferAttribute, i))
  box.getSize(at)
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, (x + 2 + ((w - 4) * (uv.getX(i) - box.min.x)) / (at.x || 1)) / 1024, 1 - (y + 2 + (h - 4) * (1 - (uv.getY(i) - box.min.y) / (at.y || 1))) / 1024)
  g.setAttribute('color', new T.Float32BufferAttribute(Array.from({ length: uv.count }, () => tint).flat(), 3))
  return g
}

/** Draws the pieces that move together as one. */
function fuse(part: T.Group, paint: T.Material) {
  const pieces = part.children.filter((o): o is T.Mesh<T.BufferGeometry> => o instanceof T.Mesh && o.material === paint)
  const shapes = pieces.map((o) => {
    o.updateMatrix()
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrix)
    o.geometry.dispose()
    return g
  })
  part.remove(...pieces)
  mesh(part, mergeGeometries(shapes), paint)
  for (const g of shapes) g.dispose()
}

/** The player's meshes, base centre at the origin and its keys facing +z. */
function machine(shell: number) {
  const root = new T.Group()
  root.name = 'tape player'
  const paint = finishes(shell), black = 0x3a3b3b, worn = 0xd6cfbd
  const labels = Object.fromEntries(tapes.map((t) => [t.id, label(t.id)])) as Record<TapeId, T.MeshStandardMaterial>
  const solid = (parent: T.Group, finish: Finish, color: number, x: number, y: number, z: number, w: number, h: number, d: number, edge = 0.0015, steps = 1) =>
    mesh(parent, wear(new RoundedBoxGeometry(w, h, d, steps, Math.min(edge, w * 0.49, h * 0.49, d * 0.49)), finish, color), paint, x, y, z)
  // A printed or punched face, `w` × `d`, lying on top of something.
  const top = (parent: T.Group, finish: Finish, x: number, y: number, z: number, w: number, d: number) =>
    mesh(parent, wear(new T.PlaneGeometry(w, d).rotateX(-Math.PI / 2), finish), paint, x, y, z)
  const bar = (parent: T.Group, finish: Finish, color: number, a: number[], b: number[], r: number, r2 = r, edge = 0.0012) => {
    const o = knob(parent, paint, a, b, r, r2, edge)
    wear(o.geometry, finish, color)
    return o
  }
  // Two mouldings that meet in a groove, on rubber feet.
  solid(root, 'plastic', shell, 0, H / 2 + 0.0015, 0, W, H - 0.003, D, 0.0075, 3)
  solid(root, 'plastic', 0x101111, 0, 0.0245, 0, W + 0.0003, 0.0011, D + 0.0003, 0.0005)
  for (const x of [-1, 1]) for (const z of [-1, 1]) bar(root, 'plastic', black, [x * 0.068, 0, z * 0.058], [x * 0.068, 0.004, z * 0.058], 0.008)
  // The printed front of the top, and the names over the keys.
  top(root, 'deck', -0.008, H + 0.0003, 0.049, 0.142, 0.0415)
  mesh(root, wear(new T.PlaneGeometry(W - 0.016, 0.0075), 'front'), paint, 0, 0.0442, D / 2 + 0.0004)
  const wheel = [-0.008 + (662 / 768 - 0.5) * 0.142, 0.049 + (126 / 256 - 0.5) * 0.0415]
  bar(root, 'plastic', black, [wheel[0], H, wheel[1]], [wheel[0], H + 0.0065, wheel[1]], 0.0125, 0.0118, 0.0018)
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12, x = wheel[0] + 0.0122 * Math.cos(a), z = wheel[1] + 0.0122 * Math.sin(a)
    solid(root, 'plastic', black, x, H + 0.003, z, 0.0012, 0.0048, 0.0012, 0.0005).rotation.y = -a
  }
  solid(root, 'plastic', 0xffffff, wheel[0] - 0.004, H + 0.0066, wheel[1] - 0.005, 0.0011, 0.0006, 0.007, 0.0002).rotation.y = 0.67
  bar(root, 'plastic', 0xb1281a, [0.0565, H, 0.0335], [0.0565, H + 0.0012, 0.0335], 0.0017)
  // The speaker behind its punched plate, in a pressed rim.
  solid(root, 'plastic', black, 0.06, H, -0.0225, 0.043, 0.0024, 0.092, 0.001)
  top(root, 'grille', 0.06, H + 0.00135, -0.0225, 0.0385, 0.0875)
  // A split corner bound with cloth tape.
  solid(root, 'cloth', 0xffffff, -W / 2 + 0.0163, H - 0.0145, -D / 2 + 0.0163, 0.034, 0.0305, 0.034, 0.0078, 3)
  // A carrying handle, folded back, and the stub of a snapped-off aerial.
  for (const x of [-1, 1]) bar(root, 'plastic', black, [x * W * 0.46, H * 0.7, -D / 2 + 0.004], [x * W * 0.46, H * 0.7, -D / 2 - 0.024], 0.0052, 0.0046, 0.002)
  bar(root, 'steel', 0xffffff, [-W * 0.46, H * 0.7, -D / 2 - 0.02], [W * 0.46, H * 0.7, -D / 2 - 0.02], 0.0035, 0.0035, 0.001)
  bar(root, 'plastic', black, [-0.052, H * 0.7, -D / 2 - 0.02], [0.052, H * 0.7, -D / 2 - 0.02], 0.0058, 0.0058, 0.0025)
  bar(root, 'steel', 0xffffff, [0.073, H - 0.006, -D / 2 - 0.004], [0.03, H - 0.006, -D / 2 - 0.004], 0.0026, 0.0024, 0.0008)

  // The lid lifts at its back edge with the cassette in it.
  const lid = group(root, -0.022, H, -0.062)
  solid(root, 'plastic', 0x17181a, -0.022, H - 0.0006, -0.024, 0.11, 0.002, 0.074, 0.0008)
  const cassette = group(lid, 0, 0.002, 0.038)
  const tape = (parent: T.Group, h: number) => {
    solid(parent, 'plastic', 0x2f3033, 0, 0, 0, 0.1, h, 0.064, 0.0016)
    top(parent, 'shell', 0, h / 2 + 0.0002, 0, 0.097, 0.061)
  }
  tape(cassette, 0.009)
  const card = mesh(cassette, new T.PlaneGeometry(0.09, 0.032), labels['gravel-bar'], 0, 0.0049, 0.0095)
  card.rotation.x = -Math.PI / 2
  const spools = [-0.021, 0.021].map((x) => {
    const hub = group(cassette, x, 0.0049, -0.0181)
    bar(hub, 'plastic', 0xe8e4d8, [0, -0.001, 0], [0, 0.0004, 0], 0.0056)
    bar(hub, 'plastic', 0x101010, [0, -0.001, 0], [0, 0.0006, 0], 0.0038)
    for (let i = 0; i < 3; i++) solid(hub, 'plastic', 0xe8e4d8, 0, 0.0004, 0, 0.0013, 0.0012, 0.0084, 0.0004).rotation.y = (i * Math.PI) / 3
    return hub
  })
  for (const x of [-0.0535, 0.0535]) solid(lid, 'plastic', shell, x, 0.005, 0.038, 0.0062, 0.011, 0.082, 0.0022, 2)
  for (const z of [0.0005, 0.0758]) solid(lid, 'plastic', shell, 0, 0.005, z, 0.112, 0.011, 0.0062, 0.0022, 2)
  solid(lid, 'steel', 0xffffff, 0, 0.0092, 0.0768, 0.03, 0.0034, 0.0056, 0.0012) // where a finger lifts it
  // The next tape, lying beside the machine where a hand finds it.
  const spare = group(root, W / 2 + 0.062, 0.006, 0.02)
  spare.rotation.y = -0.12
  tape(spare, 0.012)
  const spareCard = mesh(spare, new T.PlaneGeometry(0.09, 0.032), labels['late-light'], 0, 0.0065, 0.0095)
  spareCard.rotation.x = -Math.PI / 2

  // Pressed steel keys, bent over at 40 degrees so the sign on each faces whoever leans in.
  const profile = new T.Shape([[-0.003, 0.0088], [0.0015, 0.0088], [0.0172, -0.0044], [0.0172, -0.0074], [-0.003, -0.0074]].map(([z, y]) => new T.Vector2(z, y)))
  const slope = Math.atan2(0.0132, 0.0157)
  const caps = keys.map((key, i) => {
    const cap = group(root, (i - 2) * pitch, 0.032, D / 2)
    cap.name = 'tape ' + key
    const edge = 0.0011, width = pitch - 0.0035
    const g = new T.ExtrudeGeometry(profile, { depth: width - 2 * edge, bevelEnabled: true, bevelSize: edge, bevelThickness: edge, bevelSegments: 2 })
    mesh(cap, wear(g.rotateY(-Math.PI / 2), 'steel', key === 'play' ? worn : 0xffffff), paint, width / 2 - edge, 0, 0)
    const face = mesh(cap, wear(new T.PlaneGeometry(width - 0.0035, 0.0165), key, key === 'play' ? worn : 0xffffff), paint, 0, 0.0022 + 0.00118 * Math.cos(slope), 0.00935 + 0.00118 * Math.sin(slope))
    face.rotation.x = slope - Math.PI / 2
    return cap
  })
  for (const part of [root, lid, cassette, spare, ...spools, ...caps]) fuse(part, paint)
  root.traverse((o) => {
    if (o instanceof T.Mesh) o.castShadow = false
  })
  return {
    root,
    caps,
    cassette,
    speaker: new T.Vector3(0.06, H, -0.012),
    pose(deck: Deck, next: TapeId, dt: number) {
      const ease = 1 - Math.exp(-dt * 26)
      for (const [i, key] of keys.entries())
        caps[i].rotation.x += ((deck.key === key ? 0.42 : 0) - caps[i].rotation.x) * ease
      lid.rotation.x += ((deck.open ? -0.85 : 0) - lid.rotation.x) * (1 - Math.exp(-dt * 11))
      cassette.visible = !!deck.tape
      if (deck.tape) card.material = labels[deck.tape]
      spareCard.material = labels[next]
      const way = deck.key === 'rewind' ? -14 : deck.key === 'forward' ? 14 : 2.4
      for (const hub of spools) hub.rotation.y -= way * deck.speed * dt
    },
    dispose() {
      root.removeFromParent()
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        o.geometry.dispose()
        if (o.material instanceof T.ShaderMaterial) return // the cockpit's shared outline
        ;(o.material as T.MeshStandardMaterial).map?.dispose()
        ;(o.material as T.MeshStandardMaterial).roughnessMap?.dispose()
        ;(o.material as T.Material).dispose()
      })
      for (const m of Object.values(labels)) m.map?.dispose(), m.dispose()
    },
  }
}

// ── Its sound ──

/** Where a player is heard from and through what, filled in each frame. */
type Hearing = { x: number; y: number; z: number; open: number; near: boolean }

function speaker(ctx: BaseAudioContext, out: AudioNode, sideOf: (id: TapeId) => AudioBuffer | undefined) {
  const gain = (value: number) => {
    const g = ctx.createGain()
    g.gain.value = value
    return g
  }
  const filter = (type: BiquadFilterType, hz: number, q = 0.7, db = 0) => {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = hz
    f.Q.value = q
    f.gain.value = db
    return f
  }
  // A paper cone the size of a jar lid: no bass, a honk near 1.2 kHz, nothing above 5.
  const cone = filter('highpass', 210)
  const wall = filter('lowpass', 20000, 0.5)
  const place = new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 0.6, rolloffFactor: 1.1, maxDistance: 1000 })
  const level = gain(0.9)
  cone.connect(filter('peaking', 1250, 1.1, 5)).connect(filter('lowpass', 5200)).connect(level).connect(wall)
  wall.connect(place).connect(out)
  // The motor: gears and brushes, a little whine that follows its speed.
  const whirr = ctx.createOscillator(), hum = gain(0)
  whirr.type = 'triangle'
  whirr.frequency.value = 0
  whirr.connect(filter('lowpass', 1400)).connect(hum).connect(wall)
  whirr.start()
  const lfos = wow.map(({ hz, share }) => {
    const osc = ctx.createOscillator(), depth = gain(share)
    osc.frequency.value = hz
    osc.connect(depth)
    osc.start()
    return { osc, depth }
  })
  const clacks = new Map<Clack, AudioBuffer>()
  let music: AudioBufferSourceNode | undefined
  let playing: TapeId | undefined
  let rate = 0, whine = 0
  const heard = { x: NaN, y: NaN, z: NaN, cut: 20000, level: 0.9, hrtf: false }

  function silence() {
    if (!music) return
    for (const { depth } of lfos) depth.disconnect()
    music.stop()
    music.disconnect()
    music = playing = undefined
  }
  return {
    ctx,
    clack(kind: Clack) {
      let buffer = clacks.get(kind)
      if (!buffer) {
        const data = clack(kind, ctx.sampleRate)
        buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
        buffer.copyToChannel(data, 0)
        clacks.set(kind, buffer)
      }
      const hit = ctx.createBufferSource()
      hit.buffer = buffer
      hit.connect(gain(0.22)).connect(wall)
      hit.onended = () => hit.disconnect()
      hit.start()
    },
    update(deck: Deck, on: boolean, h: Hearing) {
      const t = ctx.currentTime
      const side = deck.tape && sideOf(deck.tape)
      const sounding = on && deck.sounding && !!side
      if (!sounding || playing !== deck.tape) silence()
      if (sounding && !music) {
        music = ctx.createBufferSource()
        music.buffer = side!
        music.playbackRate.value = rate = deck.speed
        for (const { depth } of lfos) depth.connect(music.playbackRate)
        music.connect(cone)
        music.start(0, deck.at)
        playing = deck.tape
      }
      if (music && Math.abs(deck.speed - rate) > 0.002) music.playbackRate.setTargetAtTime((rate = deck.speed), t, 0.01)
      const spin = on ? deck.speed * (deck.key && deck.key !== 'play' ? 3.1 : 1) : 0
      if (Math.abs(spin - whine) > 0.01 || (!spin && whine)) {
        whine = spin
        whirr.frequency.setTargetAtTime(118 * spin, t, 0.03)
        hum.gain.setTargetAtTime(spin ? 0.006 + 0.006 * spin : 0, t, 0.03)
      }
      if (h.near === heard.hrtf) place.panningModel = (heard.hrtf = !h.near) ? 'HRTF' : 'equalpower'
      if (!(Math.abs(h.x - heard.x) + Math.abs(h.y - heard.y) + Math.abs(h.z - heard.z) < 0.01)) {
        const first = Number.isNaN(heard.x)
        for (const [param, v] of [[place.positionX, (heard.x = h.x)], [place.positionY, (heard.y = h.y)], [place.positionZ, (heard.z = h.z)]] as const)
          if (first) param.value = v
          else param.setTargetAtTime(v, t, 0.03)
      }
      // A wall or a shut door takes the highs and most of the level.
      const cut = Math.min(absorptionCutoff(Math.hypot(h.x, h.y, h.z)), 650 * (20000 / 650) ** h.open)
      if (Math.abs(cut - heard.cut) > 20) wall.frequency.setTargetAtTime((heard.cut = cut), t, 0.12)
      const loud = 0.9 * (0.3 + 0.7 * h.open)
      if (Math.abs(loud - heard.level) > 0.004) level.gain.setTargetAtTime((heard.level = loud), t, 0.12)
    },
    dispose() {
      silence()
      whirr.stop()
      for (const { osc } of lfos) osc.stop()
      place.disconnect()
    },
  }
}

// ── Both players in the world ──

type Pose = { x: number; y: number; z: number; yaw: number }
export type TapeDeps = {
  aircraft: T.Object3D
  scene: T.Object3D
  controls: CockpitControls
  sound: Pick<Sound, 'context' | 'bus'>
  bench: Pose // where the hangar's player stands
  indoors: (at: T.Vector3) => boolean // inside the hangar
  recorder?: (id: TapeId, done: (side: Float32Array<ArrayBuffer>) => void) => () => void
}
/** What a frame tells the players. `volts` is on the airplane's bus. */
export type TapeFrame = { run: boolean; seated: boolean; door: number; volts: number; camera: T.Camera }

const REACH = 1.7 // m from the eye to a key, on foot
const MAINS = 12

// Recorded in a worker the first time a tape is put in.
const recordInWorker: NonNullable<TapeDeps['recorder']> = (id, done) => {
  const worker = new Worker(new URL('../audio/tape.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) => (worker.terminate(), done(data))
  worker.postMessage(id)
  return () => worker.terminate()
}

export function createTapes(d: TapeDeps) {
  const recorder = d.recorder ?? recordInWorker
  const sides = new Map<TapeId, Float32Array<ArrayBuffer>>()
  const buffers = new Map<TapeId, AudioBuffer>()
  const pending = new Map<TapeId, () => void>()
  let bufferCtx: BaseAudioContext | undefined

  const following = (id?: TapeId) => tapes[(tapes.findIndex((t) => t.id === id) + 1) % tapes.length].id
  function player(shell: number, bus: 'effects' | 'environment', first: TapeId) {
    const deck = new Deck(sideLength)
    deck.load(first)
    const made = machine(shell)
    let voice: ReturnType<typeof speaker> | undefined
    const at = new T.Vector3()
    const hearing: Hearing = { x: 0, y: 0, z: 0, open: 1, near: true }
    return {
      deck,
      made,
      at,
      hearing,
      press(key: DeckKey) {
        // With the lid up, Eject takes the tape beside the machine, and shuts it.
        const said: Clack | undefined = key === 'eject' && deck.open ? (deck.load(following(deck.tape)), 'seat') : deck.press(key)
        if (said) voice?.clack(said)
      },
      /** What a key would do now, for a hint. */
      says: (key: DeckKey) =>
        key === 'eject' ? (deck.open ? 'Put in ' + title(following(deck.tape)) : 'Eject') : names[key] + (key === 'play' && deck.tape ? ' ' + title(deck.tape) : ''),
      update(dt: number, f: TapeFrame, volts: number) {
        if (f.run && deck.step(dt, volts)) voice?.clack('up')
        made.pose(deck, following(deck.tape), dt)
        const ctx = d.sound.context, out = d.sound.bus(bus)
        if (voice && voice.ctx !== ctx) voice = (voice.dispose(), undefined)
        // Too far off to hear, or not yet touched: no nodes at all.
        const audible = at.distanceToSquared(f.camera.position) < 80 * 80
        if (!voice && ctx && out && audible && deck.key) voice = speaker(ctx, out, sideOf)
        voice?.update(deck, f.run && audible, hearing)
      },
      dispose() {
        voice?.dispose()
        made.dispose()
      },
    }
  }
  const title = (id: TapeId) => tapes.find((t) => t.id === id)!.title.toLowerCase().replace(/^./, (c) => c.toUpperCase())

  // The buffer for a side, or undefined while it is being recorded. Tapes out of both machines go.
  function sideOf(id: TapeId) {
    const ctx = d.sound.context
    if (!ctx) return undefined
    if (bufferCtx !== ctx) buffers.clear(), (bufferCtx = ctx)
    const ready = buffers.get(id)
    if (ready) return ready
    const data = sides.get(id)
    if (data) {
      const buffer = ctx.createBuffer(1, data.length, tapeRate)
      buffer.copyToChannel(data, 0)
      sides.delete(id) // the audio system has its own copy now
      buffers.set(id, buffer)
      return buffer
    }
    if (!pending.has(id)) pending.set(id, recorder(id, (side) => (pending.delete(id), void sides.set(id, side))))
    return undefined
  }

  const cockpit = player(0x34383a, 'effects', 'gravel-bar'),
    hangar = player(0x6d2f28, 'environment', 'fuel-stop')
  const players = [cockpit, hangar]
  // Propped level on the sloping dash by a block of foam, left of the compass and below the horizon.
  cockpit.made.root.position.set(-0.1, 0.515, -0.677)
  cockpit.made.root.rotation.x = 0.1
  const foam = mesh(cockpit.made.root, new T.BoxGeometry(0.15, 0.07, 0.05), paint(0x59544a, 0.98), 0, -0.036, -0.045)
  foam.castShadow = false
  cockpit.made.root.userData.interior = true
  d.aircraft.add(cockpit.made.root)
  hangar.made.root.position.set(d.bench.x, d.bench.y, d.bench.z)
  hangar.made.root.rotation.y = d.bench.yaw
  hangar.made.root.scale.setScalar(1.5)
  d.scene.add(hangar.made.root)
  const detach = d.controls.attach(
    keys.map((key, i) => ({ key: `tape ${key}` as const, part: cockpit.made.caps[i], center: [0, 0, 0.012], radius: 0.012, tap: () => cockpit.press(key) })),
  )

  const ray = new T.Vector3(), to = new T.Vector3(), turn = new T.Quaternion(), rel = new T.Vector3()
  let under: DeckKey | undefined
  /** The hangar player's key under the dot, on foot. */
  function aim(camera: T.Camera) {
    under = undefined
    if (hangar.at.distanceToSquared(camera.position) > REACH * REACH) return
    camera.getWorldDirection(ray)
    let best = 0.0012 // 1 - cos of about 3°
    for (const [i, key] of keys.entries()) {
      const cap = hangar.made.caps[i]
      const miss = 1 - cap.localToWorld(to.set(0, 0, 0.012)).sub(camera.position).normalize().dot(ray)
      if (miss < best) (best = miss), (under = key)
    }
  }
  return {
    cockpit: cockpit.deck,
    hangar: hangar.deck,
    /** Whether the airplane's player is drawing on the bus. */
    get drawing() {
      return cockpit.deck.key !== undefined
    },
    /** Each frame, after the camera is placed. `walking` on foot, when the dot can work the hangar's keys. */
    update(dt: number, f: TapeFrame, walking: boolean) {
      if (walking) aim(f.camera)
      else under = undefined
      turn.copy(f.camera.quaternion).invert()
      for (const p of players) {
        p.made.root.localToWorld(p.at.copy(p.made.speaker))
        rel.copy(p.at).sub(f.camera.position).applyQuaternion(turn)
        p.hearing.x = rel.x
        p.hearing.y = rel.y
        p.hearing.z = rel.z
      }
      cockpit.hearing.near = f.seated
      cockpit.hearing.open = f.seated ? 1 : f.door
      hangar.hearing.near = f.seated
      hangar.hearing.open = d.indoors(f.camera.position) ? 1 : 0.25
      cockpit.update(dt, f, f.volts)
      hangar.update(dt, f, MAINS)
      const wanted = players.map((p) => p.deck.tape)
      for (const id of buffers.keys()) if (!wanted.includes(id)) buffers.delete(id)
    },
    usable: () => under !== undefined,
    /** The use button on foot. Says nothing: the key does. Undefined when no key is under the dot. */
    use() {
      if (!under) return undefined
      hangar.press(under)
      return ''
    },
    hint: (pad: boolean) => (under ? prompt('foot', pad, 'a', 'KeyE') + ' ' + hangar.says(under) : ''),
    /** Both players' keys, for the test-only list of controls (src/ui/tree.ts). */
    list: () =>
      ([['Cockpit tape player', cockpit], ['Hangar tape player', hangar]] as const).flatMap(([where, p]) =>
        keys.map((key) => ({
          name: where + ': ' + p.says(key),
          state: key === 'eject' ? (p.deck.open ? 'open' : 'shut') : p.deck.key === key ? 'down' : 'up',
          focused: p === cockpit ? d.controls.target === `tape ${key}` : under === key,
        })),
      ),
    dispose() {
      detach()
      for (const stop of pending.values()) stop()
      for (const p of players) p.dispose()
    },
  }
}
