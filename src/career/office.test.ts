import * as T from 'three'
import { MeshStandardNodeMaterial } from 'three/webgpu'
import { afterEach, expect, it, vi } from 'vitest'
import { Career, freshState } from './model'
import { office } from './office'
import { flat, places } from './test/fixtures'

afterEach(() => vi.unstubAllGlobals())

function openOffice() {
  // Skip canvas rasterization only. Build the actual shell, board and targets.
  vi.stubGlobal('document', { createElement() {
    const canvas = { width: 0, height: 0 }
    const ctx = new Proxy({ canvas, measureText: (text: string) => ({ width: text.length * 8 }) }, {
      get: (obj, key) => Reflect.get(obj, key) ?? (() => ({ addColorStop() {} })),
    })
    return Object.assign(canvas, { getContext: () => ctx })
  } })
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
