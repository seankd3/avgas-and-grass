import * as T from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import { createCareer } from './index'
import { healthy } from '../systems/maintenance'
import { Career, freshState } from './model'
import { office } from './office'
import { flat, places, strips } from './test/fixtures'

afterEach(() => vi.unstubAllGlobals())

function stubCanvas() {
  // Skip canvas rasterization only. Build the actual shell, board and targets.
  vi.stubGlobal('document', { createElement() {
    const canvas = { width: 0, height: 0 }
    const ctx = new Proxy({ canvas, measureText: (text: string) => ({ width: text.length * 8 }) }, {
      get: (obj, key) => Reflect.get(obj, key) ?? (() => ({ addColorStop() {} })),
    })
    return Object.assign(canvas, { getContext: () => ctx })
  } })
}

function openOffice() {
  stubCanvas()
  const career = new Career(places, freshState(7), { altitude: flat })
  career.advance(60)
  const shack = office(new T.Scene(), career.base, flat)
  shack.refresh(career, true)
  function view(distance: number, dark = false) {
    shack.update(career.state.minutes, dark, shack.position.clone().add(new T.Vector3(distance, 0, 0)))
    const visible: T.Mesh<T.BufferGeometry, T.MeshStandardMaterial | MeshStandardNodeMaterial>[] = []
    shack.group.traverseVisible(o => { if (o instanceof T.Mesh) visible.push(o) })
    return visible
  }
  return { shack, view }
}

it('prepares the posted jobs before warm-up, then keeps those sheets through launch and re-entry', () => {
  stubCanvas()
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('removeEventListener', () => {})
  const scene = new T.Scene()
  const machine = { wear: healthy(), fuel: { water: 0 }, serviceSystem: () => [] }
  const api = createCareer(scene, { strips, altitude: flat, seed: 7, machine, muted: () => true })
  const office = scene.getObjectByName('career-office')!
  const camera = new T.PerspectiveCamera()
  const plane = { x: 0, y: 10, z: 14, heading: 0, speed: 0, ground: true, crash: '', touchdown: 0, throttle: 0, agl: 0 }
  const frame = (mode: 'home' | 'walk' | 'flight') => {
    scene.updateMatrixWorld()
    camera.updateMatrixWorld()
    api.update(1 / 60, { mode, plane, camera, eye: camera.position })
  }
  type Page = T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial>
  const height = (m: Page) => (m.material.map!.image as HTMLCanvasElement).height
  function sheets() {
    const paper: Page[] = []
    office.traverse(o => {
      if (o instanceof T.Mesh && o.geometry instanceof T.PlaneGeometry && o.material.emissiveMap) paper.push(o)
    })
    return paper
  }
  const slips = () => sheets().filter(m => height(m) === 680)
  const posted = api.snapshot()
  const first = slips()[0]
  expect(slips()).toHaveLength(Math.min(6, posted.state.board.length))
  const versions = () => sheets().filter(m => [448, 640, 680].includes(height(m)))
    .map(m => [m.material.map!.id, m.material.map!.version])
  const squawk = sheets().find(m => height(m) === 704)!.material.map!
  const prepared = versions()
  const blank = new T.CanvasTexture(document.createElement('canvas')).version
  const quote = squawk.version
  expect(quote).toBeGreaterThan(blank)
  expect(prepared.length).toBe(slips().length + 4)
  expect(prepared.every(([, version]) => version > blank)).toBe(true)
  frame('home')
  expect(squawk.version).toBe(quote)
  expect(api.model().state.minutes).toBe(posted.state.minutes)
  api.resetFlight()
  frame('flight')
  expect(squawk.version).toBe(quote)
  expect(api.model().state.story.flags.preflight).toBeDefined()
  frame('home')
  expect(versions()).toEqual(prepared)
  api.model().pay(100, 'Retainer')
  frame('home')
  // A real payment repaints the ledger and catalog, leaving the board alone.
  expect(versions().filter(([, version], i) => version !== prepared[i][1])).toHaveLength(2)
  expect(slips()[0]).toBe(first)
  const center = first.getWorldPosition(new T.Vector3())
  camera.position.copy(center).addScaledVector(first.getWorldDirection(new T.Vector3()), 1)
  camera.lookAt(center)
  frame('walk')
  const job = api.hovered()!
  expect(job.kind).toBe('slip')
  expect(api.interact()).toBeNull()
  frame('walk')
  expect(api.hovered()).toBeUndefined()
  expect(api.model().activeJob(job.id)).toBeDefined()
  expect(slips()).not.toContain(first)
  api.restore(posted)
  frame('walk')
  expect(api.hovered()).toBeUndefined()
  frame('walk')
  expect(api.hovered()).toEqual(job)
  api.dispose()
})

it('rechecks the machine on the first ground reading even with a prepared quote', () => {
  stubCanvas()
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('removeEventListener', () => {})
  const scene = new T.Scene()
  const machine = { wear: healthy(), fuel: { water: 0 }, serviceSystem: () => [] }
  const api = createCareer(scene, { strips, altitude: flat, seed: 7, machine, muted: () => true })
  let sheet!: T.CanvasTexture
  scene.getObjectByName('career-office')!.traverse(o => {
    if (o instanceof T.Mesh && o.material.map?.image.height === 704) sheet = o.material.map
  })
  const prepared = sheet.version
  machine.fuel.water = 0.02
  const camera = new T.PerspectiveCamera()
  const plane = { x: 0, y: 10, z: 14, heading: 0, speed: 0, ground: true, crash: '', touchdown: 0, throttle: 0, agl: 0 }
  api.update(1 / 60, { mode: 'home', plane, camera })
  expect(api.model().state.plane.lineWater).toBe(0.02)
  expect(sheet.version).toBeGreaterThan(prepared)
  api.dispose()
})

it('draws the static office in one shadow-casting mesh and keeps the glass separate', () => {
  const { shack, view } = openOffice()
  const exterior = view(86)
  const casters = exterior.filter(m => m.castShadow)
  expect(casters).toHaveLength(1)
  const [shell] = casters
  if (!(shell.material instanceof MeshStandardNodeMaterial)) throw new Error('Missing shell paint')
  expect(shell.receiveShadow).toBe(true)
  expect(shell.material.vertexColors).toBe(true)
  expect(shell.material.roughnessNode).toBeTruthy()
  const atlas = shell.material.map!
  expect(atlas).toBeInstanceOf(T.CanvasTexture)
  expect(atlas.image).toMatchObject({ width: 512, height: 512 })
  const released = vi.fn()
  atlas.addEventListener('dispose', released)
  const { position, uv, normal, color, surfaceRoughness } = shell.geometry.attributes
  expect(position.count).toBe(1948 * 3)
  for (const attribute of [normal, uv, color, surfaceRoughness]) expect(attribute.count).toBe(position.count)
  const finishes = new Set<string>()
  const tint = new T.Color()
  for (let i = 0; i < position.count; i++) {
    finishes.add(tint.fromBufferAttribute(color, i).getHexString() + '/' + surfaceRoughness.getX(i).toFixed(2))
  }
  expect(finishes).toEqual(new Set([
    '6a5a44/0.95', '7b6a52/0.95', '6a5a45/0.95', '3f5a49/0.85', 'b0a070/0.30',
    '5a4630/0.90', 'd8cfb8/0.85', '8b9294/0.55', 'b08452/1.00', '2a6ac0/0.40',
    '6a4e34/0.80', '999999/0.30', '2a3a5c/0.70',
  ]))
  const pane = exterior.find(m => m.material.transparent)!
  if (!(pane.material instanceof MeshStandardNodeMaterial)) throw new Error('Missing reflective glass')
  expect(pane.castShadow).toBe(false)
  expect(pane.material.map).toBeInstanceOf(T.CanvasTexture)
  expect(pane.material.emissiveNode).toBeTruthy()
  expect(pane.geometry.attributes.uv.count).toBe(6)
  shack.dispose()
  expect(released).toHaveBeenCalledTimes(1)
})

it('continues the siding across window openings and runs the deck grain along the long boards', () => {
  const { shack, view } = openOffice()
  const shell = view(2).find(m => m.castShadow)!
  function hits(x: number, y: number, z: number, deck = false) {
    const origin = shack.group.localToWorld(new T.Vector3(x, y, z))
    const ray = deck ? new T.Vector3(0, -1, 0) : new T.Vector3(-1, 0, 0)
    return new T.Raycaster(origin, ray.transformDirection(shack.group.matrixWorld)).intersectObject(shell)
  }
  // Both the end of the side wall and the front siding cover this corner.
  const corner = hits(0.8, 0.6, 2.165).filter(hit => hit.distance < 0.81)
  expect(corner).toHaveLength(2)
  expect(corner[0].uv!.distanceTo(corner[1].uv!)).toBeLessThan(1e-6)
  const below = hits(0.8, 0.5, -1.45)[0].uv!, above = hits(0.8, 2.35, -1.45)[0].uv!
  expect(below.x).toBeCloseTo(above.x)
  expect(above.y).toBeGreaterThan(below.y)
  const back = hits(0.34, 0.7, 0, true)[0].uv!, front = hits(1.54, 0.7, 0, true)[0].uv!
  expect(front.x).toBeCloseTo(back.x)
  expect(front.y).toBeLessThan(back.y)
  expect(front.y).toBeGreaterThan(above.y)
  expect(hits(1.54, 0.7, -1.5, true)[0].uv!.x).toBeGreaterThan(front.x)
  shack.dispose()
})

it('keeps the original visibility ranges, porch lamps and independent hover targets', () => {
  const { shack, view } = openOffice()
  expect(view(2601)).toHaveLength(0)
  const exterior = view(2599, true)
  expect(exterior).toHaveLength(5)
  const bulbs = exterior.filter(m => m.geometry instanceof T.SphereGeometry)
  expect(bulbs.map(m => m.material.emissiveIntensity).sort()).toEqual([2, 3])
  expect(view(85)).toHaveLength(exterior.length)
  expect(bulbs.map(m => m.material.emissiveIntensity)).toEqual([0, 0])
  const near = view(84)
  const targets = shack.targets()
  const slip = targets.find(t => t.kind === 'slip')!.object
  const cash = targets.find(t => t.kind === 'cash')!.object
  expect(near).toContain(slip)
  const x = slip.position.x
  shack.hover(slip)
  expect(slip.position.x).toBeCloseTo(x + 0.025)
  shack.hover(cash)
  expect(slip.position.x).toBe(x)
  expect(cash.scale.x).toBe(1.03)
  shack.hover(undefined)
  expect(cash.scale.x).toBe(1)
  shack.dispose()
})
