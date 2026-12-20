// The Spruce Creek Air Service office: a plywood shack facing the strip, with a porch. Work order
// slips hang on the corkboard by the door beside the calendar, Hank's squawk sheet and thank-you
// cards. The logbook, ledger, cash box, parts catalog and a returns tray sit on the window counter.
import { Lamp } from '../tsl/localLights'
import * as T from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { abs, attribute, cameraPosition, dot, float, Fn, mix as tslMix, normalWorld, normalize, positionWorld, pow, reflect, sin, smoothstep, texture, uv, vec3 } from 'three/tsl'
import { random } from '../land'
import { bake, mesh } from '../shapes'
import { hour } from './clock'
import type { Career } from './model'
import { beside, type Place } from './places'
import * as print from './paper'
import { deckPitch, deckStart, porchFinish } from './porch'
import { block, canvasTexture, cylinder, paint, release, type Altitude, type Target } from './props'
import { mix } from './rng'

export interface Sheet {
  mesh: T.Mesh
  draw(fn: (c: CanvasRenderingContext2D) => void): void
}
// A sheet of paper whose canvas can be redrawn. Faint self-light keeps it readable in porch shade.
export function sheet(parent: T.Object3D, w: number, h: number, cw: number, ch: number): Sheet {
  const el = document.createElement('canvas')
  el.width = cw
  el.height = ch
  const ctx = el.getContext('2d')!
  const map = new T.CanvasTexture(el)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  const mesh = new T.Mesh(
    new T.PlaneGeometry(w, h),
    new T.MeshStandardMaterial({ map, roughness: 0.92, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: 0.16 }),
  )
  mesh.receiveShadow = true
  parent.add(mesh)
  return {
    mesh,
    draw(fn) {
      fn(ctx)
      map.needsUpdate = true
    },
  }
}
// Flat on a counter, text reading away from someone standing in front (+x).
const onCounter = (m: T.Object3D) => m.rotation.set(-Math.PI / 2, 0, Math.PI / 2)
// Hung on the front wall, facing out (+x).
const onWall = (m: T.Object3D) => m.rotation.set(0, Math.PI / 2, 0)

export function homeLayout(base: Place) {
  const along = 0.332 * base.length
  return {
    office: beside(base, -(base.width + 7.5), along),
    pad: (n: number) => beside(base, -base.width - 3 - Math.floor(n / 6) * 1.3, along + ((n % 6) - 2.5) * 1.3),
    fuel: beside(base, -base.width - 4.5, along - 9),
    facing: -base.heading,
  }
}
export function awayLayout(p: Place) {
  return {
    pad: (n: number) => beside(p, 5 + Math.floor(n / 6) * 1.3, -0.3 * p.length + ((n % 6) - 2.5) * 1.3),
    fuel: beside(p, 7, -0.3 * p.length + 11),
  }
}

// Oil on the sash, dried rain on the pane. Keep the room visible through
// the clean centre and reflect more of the sky when viewed along the wall.
function officeGlass() {
  const map = canvasTexture(512, 420, (c) => {
    const rng = random(122)
    c.fillStyle = '#4e606a5e'
    c.fillRect(0, 0, 512, 420)
    for (let i = 0; i < 3000; i++) {
      const x = rng() * 512,
        y = rng() * 420
      c.fillStyle = i % 3 ? '#e4dbc716' : '#423d2e24'
      c.fillRect(x, y, 0.3 + rng() * 1.8, 0.5 + 42 * rng() ** 5)
    }
    for (let i = 0; i < 22; i++) {
      c.strokeStyle = '#9a896714'
      c.strokeRect(i, i, 512 - 2 * i, 420 - 2 * i)
    }
  })
  const mapTex = texture(map)
  const glass = new MeshStandardNodeMaterial({ map, transparent: true, roughness: 0.19, depthWrite: false, fog: true })
  const fresnelNode = Fn(() => {
    const ray = normalize(positionWorld.sub(cameraPosition))
    return pow(float(1).sub(abs(dot(ray, normalize(normalWorld)))), float(4))
  })
  glass.emissiveNode = Fn(() => {
    const ray = normalize(positionWorld.sub(cameraPosition))
    const n = normalize(normalWorld)
    const f = pow(float(1).sub(abs(dot(ray, n))), float(4))
    const r = reflect(ray, n)
    const line = float(0.055).add(sin(r.z.mul(69)).mul(0.012)).add(sin(r.z.mul(259)).mul(0.007))
    return vec3(0.45, 0.58, 0.74).mul(float(0.06).add(smoothstep(line.sub(0.01), line.add(0.01), r.y).mul(0.28))).mul(float(0.8).add(f))
  })()
  glass.opacityNode = tslMix(mapTex.sample(uv()).a, float(0.91), fresnelNode())
  return glass
}

// Keep the base paints in linear floats on the vertices. Only structural
// wood samples the patterned parts of the shared porch texture.
// Never change the shared paint materials used by other career props.
function bakeShell(shell: T.Group, glass: T.Material, porch: ReturnType<typeof porchFinish>) {
  const finish = new MeshStandardNodeMaterial({ vertexColors: true, map: porch.map })
  finish.color.setScalar(porch.scale)
  finish.roughnessNode = attribute('surfaceRoughness', 'float')
  shell.traverse((part) => {
    if (!(part instanceof T.Mesh)) return
    const { material, geometry } = part
    if (!(material instanceof T.MeshStandardMaterial) || material.map || material.transparent || material.emissiveIntensity) return
    porch.panel(part)
    const { r, g, b } = material.color
    const n = geometry.attributes.position.count
    const tint = new T.BufferAttribute(new Float32Array(3 * n), 3)
    for (let i = 0; i < n; i++) tint.setXYZ(i, r, g, b)
    geometry.setAttribute('color', tint)
    geometry.setAttribute('surfaceRoughness', new T.BufferAttribute(new Float32Array(n).fill(material.roughness), 1))
    part.material = finish
  })
  bake(shell, true)
  for (const child of shell.children) if ((child as T.Mesh).material === glass) child.castShadow = false
}

export function office(scene: T.Scene, base: Place, altitude: Altitude) {
  const layout = homeLayout(base)
  const g = new T.Group()
  g.name = 'career-office'
  const ground = Math.max(0, altitude(layout.office.x, layout.office.z))
  g.position.set(layout.office.x, ground, layout.office.z)
  g.rotation.y = layout.facing
  scene.add(g)

  const siding = paint(0x7b6a52, 0.95),
    trim = paint(0xd8cfb8, 0.85),
    deck = paint(0x6a5a44, 0.95),
    roof = paint(0x8b9294, 0.55),
    door = paint(0x3f5a49, 0.85),
    cork = paint(0xb08452, 1),
    frame = paint(0x5a4630, 0.9)
  const shell = new T.Group()
  g.add(shell)
  const porch = porchFinish()
  // Deck and body.
  porch.plank('deck', shell, deck, -0.7, 0.07, 0, 5.2, 0.15, 4.7)
  porch.plank('wall', shell, siding, -3.15, 1.4, 0, 0.1, 2.5, 4.4)
  for (const s of [-1, 1]) porch.plank('wall', shell, siding, -1.6, 1.4, s * 2.15, 3.2, 2.5, 0.1)
  const wall = (z0: number, z1: number, y0: number, y1: number) =>
    porch.plank('wall', shell, siding, -0.05, (y0 + y1) / 2, (z0 + z1) / 2, 0.1, y1 - y0, z1 - z0)
  wall(1.95, 2.2, 0.15, 2.65)
  wall(1.15, 1.95, 2.15, 2.65)
  wall(-0.75, 1.15, 0.15, 2.65)
  wall(-1.85, -0.75, 0.15, 1.05)
  wall(-1.85, -0.75, 1.95, 2.65)
  wall(-2.2, -1.85, 0.15, 2.65)
  const batten = paint(0x6a5a45, 0.95)
  for (let z = -2.1; z <= 2.1; z += 0.4)
    if (z < -1.9 || (z > -0.7 && z < 1.1) || z > 2.0) porch.plank('batten', shell, batten, 0.01, 1.4, z, 0.025, 2.5, 0.05)
  porch.plank('wall', shell, door, -0.06, 1.15, 1.55, 0.06, 2.0, 0.8)
  cylinder(shell, paint(0xb0a070, 0.3), 0.0, 1.1, 1.25, 0.025, 0.06).rotation.z = Math.PI / 2
  // Window into a dim office with a lamp on the desk.
  const glass = officeGlass()
  onWall(mesh(shell, new T.PlaneGeometry(1.1, 0.9), glass, -0.041, 1.5, -1.3))
  for (const z of [-1.819, -1.3, -0.781]) {
    block(shell, frame, -0.024, 1.5, z, 0.071, 0.868, 0.038)
    block(shell, trim, 0.015, 1.5, z, 0.017, 0.866, 0.029)
  }
  block(shell, trim, 0.009, 1.643, -1.3, 0.048, 0.034, 1.07)
  block(shell, roof, 0.024, 2.003, -1.3, 0.17, 0.017, 1.25)
  block(shell, frame, -0.98, 1.016, -1.28, 0.73, 0.064, 1.48)
  for (const y of [1.18, 1.57, 1.97]) {
    block(shell, frame, -2.53, y, -1, 0.49, 0.05, 1.94)
    for (let i = 0; i < 12; i++) {
      const h = 0.21 + 0.078 * Math.sin(i * 7 + y * 23)
      block(
        shell,
        [door, deck, cork, frame][i % 4],
        -2.5,
        y + 0.025 + h / 2,
        -1.72 + i * 0.134,
        0.29,
        h,
        0.123,
      )
      block(shell, trim, -2.35, y + 0.09, -1.72 + i * 0.134, 0.015, 0.026, 0.085)
    }
  }
  cylinder(shell, frame, -0.8, 1.07, -1.5, 0.12, 0.046)
  cylinder(shell, frame, -0.8, 1.19, -1.5, 0.018, 0.22)
  mesh(shell, new T.CylinderGeometry(0.08, 0.164, 0.143, 20, 1, true), door, -0.8, 1.335, -1.5)
  for (let i = 0; i < 4; i++)
    block(shell, i % 2 ? trim : deck, -0.88, 1.06 + i * 0.02, -1.09, 0.315, 0.018, 0.23).rotation.y = 0.11 * i
  for (const z of [-1.85, -0.75]) block(shell, trim, 0.0, 1.5, z, 0.06, 0.95, 0.06)
  for (const y of [1.05, 1.95]) block(shell, trim, 0.0, y, -1.3, 0.06, 0.06, 1.16)
  const lamp = new T.Mesh(new T.SphereGeometry(0.07, 12, 8), new T.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffc070, emissiveIntensity: 0 }))
  lamp.position.set(-0.8, 1.25, -1.5)
  g.add(lamp)
  // Shed roof over body and porch, porch posts, and the sign.
  const slab = block(shell, roof, -0.75, 2.78, 0, 5.4, 0.05, 4.9)
  slab.rotation.z = -0.1
  for (const s of [-1, 1]) porch.plank('post', shell, trim, 1.75, 1.3, s * 2.15, 0.12, 2.3, 0.12)
  porch.plank('beam', shell, trim, 1.8, 2.45, 0, 0.14, 0.12, 4.5)
  const name = base.name.toUpperCase() + ' AIR SERVICE'
  const signMap = new T.CanvasTexture(
    (() => {
      const el = document.createElement('canvas')
      el.width = 1024
      el.height = 128
      const c = el.getContext('2d')!
      c.fillStyle = '#efe6cf'
      c.fillRect(0, 0, 1024, 128)
      c.strokeStyle = '#90352a'
      c.lineWidth = 3
      c.strokeRect(8, 8, 1008, 112)
      const rng = random(177)
      for (let i = 0; i < 1700; i++) {
        c.fillStyle = '#38201425'
        c.fillRect(rng() * 1024, 128 * rng(), rng() * 2, 1 + 7 * rng())
      }
      c.fillStyle = '#9b2a1c'
      c.font = `bold 74px ${print.type}`
      c.textAlign = 'center'
      c.fillText(name, 512, 92, 980)
      return el
    })(),
  )
  signMap.colorSpace = T.SRGBColorSpace
  const sign = new T.Mesh(new T.PlaneGeometry(3.8, 0.47), new T.MeshStandardMaterial({ map: signMap, roughness: 0.8 }))
  sign.position.set(1.9, 2.76, 0)
  onWall(sign)
  g.add(sign)
  // Porch light.
  const bulb = new T.Mesh(new T.SphereGeometry(0.05, 10, 8), new T.MeshStandardMaterial({ color: 0xfff0d0, emissive: 0xffd9a0, emissiveIntensity: 0 }))
  bulb.position.set(0.5, 2.38, 0.25)
  g.add(bulb)
  const light = new Lamp(0xffd29a, 0, 9, 2)
  light.position.copy(bulb.position)
  // Change only the intensity at dawn and dusk. Adding a point light
  // after warm-up rebuilds every lit shader, including both aircraft views.
  light.layers.enable(1)
  g.add(light)

  // Fine porch/counter clutter hidden when viewed from a distance.
  const interior = new T.Group()
  g.add(interior)

  // Corkboard.
  const board = new T.Group()
  board.position.set(0.02, 1.6, 0.225)
  interior.add(board)
  const boardStatic = new T.Group()
  boardStatic.position.copy(board.position)
  shell.add(boardStatic)
  block(boardStatic, frame, 0, 0, 0, 0.04, 1.0, 1.5)
  block(boardStatic, cork, 0.022, 0, 0, 0.01, 0.94, 1.44)
  const layer = (m: T.Object3D, y: number, z: number, d = 0.03) => {
    m.position.set(d, y, z)
    onWall(m)
  }
  const pin = (parent: T.Object3D, seed: number, y: number, z: number) => {
    const m = new T.Mesh(new T.SphereGeometry(0.009, 8, 6), paint([0xc0302a, 0x2a6ac0, 0xe0c020, 0x30a050][seed % 4], 0.4))
    m.position.set(0.045, y, z)
    parent.add(m)
  }
  const cal = sheet(board, 0.25, 0.292, 384, 448)
  layer(cal.mesh, 0.27, 0.585)
  pin(boardStatic, 1, 0.405, 0.585)
  block(boardStatic, paint(0x6a4e34, 0.8), 0.033, 0.0, -0.6, 0.008, 0.33, 0.215)
  block(boardStatic, paint(0x999999, 0.3), 0.043, 0.15, -0.6, 0.014, 0.03, 0.09)
  const squawk = sheet(board, 0.2, 0.275, 512, 704)
  layer(squawk.mesh, -0.02, -0.6, 0.04)
  const slips: { mesh: T.Mesh; sheet: Sheet; id: string; base: T.Vector3 }[] = []
  const slots = [0.205, -0.2].flatMap((y) => [0.255, -0.03, -0.315].map((z) => [y, z] as const))
  const notes: Sheet[] = []

  // Counter under the window.
  const counter = new T.Group()
  counter.position.set(0.2, 1.02, 0)
  interior.add(counter)
  const counterStatic = new T.Group()
  counterStatic.position.copy(counter.position)
  shell.add(counterStatic)
  porch.plank('counter', counterStatic, trim, 0, 0, -1.15, 0.42, 0.04, 1.6)
  for (const z of [-1.8, -0.5]) block(counterStatic, frame, -0.1, -0.12, z, 0.2, 0.2, 0.03)
  const book = sheet(counter, 0.42, 0.2625, 1024, 640)
  book.mesh.position.set(0, 0.03, -0.86)
  onCounter(book.mesh)
  block(counterStatic, paint(0x2a3a5c, 0.7), 0, 0.022, -0.86, 0.28, 0.006, 0.44)
  const led = sheet(counter, 0.2, 0.25, 512, 640)
  led.mesh.position.set(0, 0.03, -1.18)
  onCounter(led.mesh)
  const cat = sheet(counter, 0.2, 0.25, 512, 640)
  cat.mesh.position.set(0, 0.03, -1.82)
  onCounter(cat.mesh)
  // Cash box with its lid open and the money inside in banded stacks.
  const cash = new T.Group()
  cash.position.set(-0.02, 0.02, -1.5)
  counter.add(cash)
  const steel = paint(0x3d4f47, 0.45)
  const cashBody = new T.Group()
  cash.add(cashBody)
  block(cashBody, steel, 0, 0.005, 0, 0.2, 0.01, 0.28)
  for (const s of [-1, 1]) {
    block(cashBody, steel, s * 0.095, 0.045, 0, 0.01, 0.09, 0.28)
    block(cashBody, steel, 0, 0.045, s * 0.135, 0.2, 0.09, 0.01)
  }
  const lid = block(cashBody, steel, -0.1, 0.15, 0, 0.012, 0.2, 0.28)
  lid.rotation.z = -0.25
  bake(cashBody)
  for (const child of cashBody.children) child.castShadow = false
  const bills = new T.Group()
  cash.add(bills)
  const tray = new T.Group()
  tray.position.set(0, 0.02, -0.5)
  counter.add(tray)
  const wood = paint(0x8a6a44, 0.9)
  const trayBody = new T.Group()
  tray.add(trayBody)
  for (const s of [-1, 1]) {
    block(trayBody, wood, s * 0.12, 0.03, 0, 0.01, 0.06, 0.22)
    block(trayBody, wood, 0, 0.03, s * 0.11, 0.24, 0.06, 0.01)
  }
  block(trayBody, wood, 0, 0.005, 0, 0.24, 0.01, 0.22)
  bake(trayBody)
  for (const child of trayBody.children) child.castShadow = false
  const trayLabel = sheet(tray, 0.16, 0.04, 256, 64)
  trayLabel.mesh.position.set(0.125, 0.04, 0)
  trayLabel.mesh.rotation.y = Math.PI / 2
  trayLabel.draw((c) => {
    print.paper(c, '#efe6cf', 5)
    c.fillStyle = '#22252e'
    c.font = `bold 40px ${print.type}`
    c.fillText('RETURNS', 30, 46)
  })

  for (let i = 0; i < 10; i++) block(shell, frame, deckStart + i * deckPitch, 0.145, 0, 0.009, 0.005, 4.66)
  mesh(shell, new T.CylinderGeometry(0.046, 0.158, 0.087, 16, 1, true), roof, 0.5, 2.46, 0.25)
  cylinder(shell, frame, 0.5, 2.59, 0.25, 0.019, 0.2)
  bakeShell(shell, glass, porch)

  // Clock above the door.
  const clock = new T.Group()
  clock.position.set(0.02, 2.38, 1.55)
  interior.add(clock)
  const face = sheet(clock, 0.3, 0.3, 256, 256)
  onWall(face.mesh)
  face.mesh.position.x = 0.01
  face.draw((c) => {
    c.fillStyle = '#20242a'
    c.fillRect(0, 0, 256, 256)
    c.fillStyle = '#f4efe2'
    c.beginPath()
    c.arc(128, 128, 120, 0, Math.PI * 2)
    c.fill()
    c.fillStyle = '#22252e'
    c.font = `bold 30px ${print.type}`
    c.textAlign = 'center'
    for (let i = 1; i <= 12; i++) c.fillText(String(i), 128 + 96 * Math.sin((i / 6) * Math.PI), 139 - 96 * Math.cos((i / 6) * Math.PI))
  })
  const hand = (len: number, w: number) => {
    const pivot = new T.Group()
    pivot.position.x = 0.02
    clock.add(pivot)
    const b = block(pivot, paint(0x111111, 0.5), 0, len / 2, 0, 0.004, len, w)
    b.castShadow = false
    return pivot
  }
  const hourHand = hand(0.08, 0.012),
    minuteHand = hand(0.12, 0.008)

  // Targets for looking and using.
  const restSign = sheet(interior, 0.24, 0.12, 256, 128)
  restSign.mesh.position.set(-0.02, 1.62, 1.55)
  onWall(restSign.mesh)
  restSign.draw((c) => {
    print.paper(c, '#e6dcc0', 9)
    c.fillStyle = '#22252e'
    c.font = `bold 34px ${print.type}`
    c.fillText('BACK AT 6', 36, 58)
    c.font = `24px ${print.hand}`
    c.fillText('cot is inside', 50, 100)
  })
  const fixed: Target[] = [
    { object: squawk.mesh, kind: 'squawk', id: 'squawk', reach: 2.4 },
    { object: cat.mesh, kind: 'catalog', id: 'catalog', reach: 2.4 },
    { object: restSign.mesh, kind: 'rest', id: 'rest', reach: 2.6 },
    { object: tray, kind: 'tray', id: 'tray', reach: 2.4 },
    { object: book.mesh, kind: 'logbook', id: 'logbook', reach: 2.4 },
    { object: cash, kind: 'cash', id: 'cash', reach: 2.4 },
  ]

  function refresh(career: Career, all = false, what: Partial<Record<'board' | 'money' | 'log' | 'plane' | 'memory' | 'calendar', boolean>> = {}) {
    const base = career.base.name
    if (all || what.board) {
      // Story work orders go up first, where Marge said she pinned them.
      const jobs = [...career.state.board].sort((a, b) => Number(!!b.scenario) - Number(!!a.scenario) || Number(!!b.circuit) - Number(!!a.circuit)).slice(0, slots.length)
      for (const s of slips.splice(0)) release(s.mesh)
      jobs.forEach((job, i) => {
        const [y, z] = slots[i]
        const sh = sheet(board, 0.27, 0.359, 512, 680)
        const tilt = ((mix(job.id) % 100) / 100 - 0.5) * 0.06
        layer(sh.mesh, y, z, 0.03 + i * 0.0004)
        sh.mesh.rotation.x = tilt
        sh.draw((c) => print.slip(c, job, career, base))
        const head = new T.Mesh(new T.SphereGeometry(0.009, 8, 6), paint([0xc0302a, 0x2a6ac0, 0xe0c020, 0x30a050][job.serial % 4], 0.4))
        head.position.set(0, 0.16, 0.012)
        sh.mesh.add(head)
        slips.push({ mesh: sh.mesh, sheet: sh, id: job.id, base: sh.mesh.position.clone() })
      })
    }
    if (all || what.calendar) cal.draw((c) => print.calendar(c, career.state.minutes))
    if (all || what.plane) squawk.draw((c) => print.squawkSheet(c, career))
    if (all || what.log) book.draw((c) => print.logbook(c, career))
    if (all || what.money) {
      led.draw((c) => print.ledger(c, career))
      cat.draw((c) => print.catalog(c, career.state.upgrades, career.money))
      for (const child of [...bills.children]) (child as T.Mesh).geometry?.dispose()
      bills.clear()
      const stacks = Math.max(0, Math.min(12, Math.round(career.money / 400)))
      for (let i = 0; i < stacks; i++) {
        block(bills, paint(0x8fae78, 0.9), 0.04 - (i % 2) * 0.08, 0.016 + Math.floor(i / 4) * 0.014, -0.065 + (Math.floor(i / 2) % 2) * 0.13, 0.07, 0.012, 0.12)
      }
      if (stacks) {
        bake(bills)
        for (const child of bills.children) child.castShadow = false
      }
    }
    if (all || what.memory) {
      for (const n of notes.splice(0)) release(n.mesh)
      career.state.memory.slice(-3).forEach((m, i) => {
        const n = sheet(board, 0.24, 0.16, 384, 256)
        layer(n.mesh, -0.23 + i * 0.035, 0.585 - i * 0.02, 0.034 + i * 0.002)
        n.mesh.rotation.x = (i - 1) * 0.07
        n.draw((c) => print.note(c, m))
        notes.push(n)
      })
    }
  }

  const origin = new T.Vector3(layout.office.x, ground, layout.office.z)
  // Freeze static root and shell transforms so scene.updateMatrixWorld skips them.
  g.updateMatrixWorld(true)
  for (const node of [g, interior, board, counter, clock]) {
    node.matrixAutoUpdate = false
  }
  for (const node of [shell, sign, lamp, bulb, light]) {
    node.matrixAutoUpdate = false
    node.matrixWorldAutoUpdate = false
  }
  shell.traverse((o) => {
    o.matrixAutoUpdate = false
    o.matrixWorldAutoUpdate = false
  })

  let hovered: T.Object3D | undefined
  return {
    group: g,
    position: origin,
    // Approximate footprint for the collision world.
    obstacles: [{ x: layout.office.x - 1.6 * Math.cos(layout.facing), z: layout.office.z + 1.6 * Math.sin(layout.facing), y: ground, w: 3.2, d: 4.4, h: 2.7 }],
    targets(): Target[] {
      return [...slips.map((s) => ({ object: s.mesh, kind: 'slip' as const, id: s.id, reach: 2.4 })), ...fixed]
    },
    hover(o: T.Object3D | undefined) {
      if (hovered === o) return
      for (const s of slips) s.mesh.position.copy(s.base)
      if (hovered) hovered.scale.setScalar(1)
      hovered = o
      const slip = slips.find((s) => s.mesh === o)
      if (slip) slip.mesh.position.x += 0.025 // lift the slip off the cork
      else if (o && fixed.some((f) => f.object === o)) o.scale.setScalar(1.03)
    },
    refresh,
    update(minutes: number, isDark: boolean, cameraPos?: T.Vector3) {
      let visible = true
      if (cameraPos) {
        const dx = cameraPos.x - origin.x,
          dz = cameraPos.z - origin.z
        const d2 = dx * dx + dz * dz
        visible = d2 < 2600 ** 2
        shell.visible = sign.visible = lamp.visible = bulb.visible = visible
        interior.visible = d2 < 85 ** 2
      }
      const on = isDark ? 1 : 0
      light.intensity = on * 7
      if (!visible) return
      ;(bulb.material as T.MeshStandardMaterial).emissiveIntensity = on * 3
      ;(lamp.material as T.MeshStandardMaterial).emissiveIntensity = on * 2
      if (interior.visible) {
        const h = hour(minutes)
        hourHand.rotation.x = -((h % 12) / 12) * Math.PI * 2
        minuteHand.rotation.x = -((h % 1) * Math.PI * 2)
      }
    },
    dispose() {
      release(g)
    },
  }
}
export type Office = ReturnType<typeof office>
