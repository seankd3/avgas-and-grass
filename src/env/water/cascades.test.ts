import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, headwaters, smooth } from '../../land'
import { cascadeGeometry, cascades, fallForm } from './cascades'

const falls = headwaters.filter((source) => source.rise > 0)
const columns = 19

it('gives the headwaters both a rope over a notch and a broad cataract', () => {
  const forms = falls.map(fallForm)
  expect(forms.some((f) => f.rope)).toBe(true)
  expect(forms.some((f) => !f.rope)).toBe(true)
})

it.each(falls.map((source) => [source.kind, source.x, source] as const))(
  'keeps the %s at x %d attached from feeder to pool',
  (_kind, _x, source) => {
    const form = fallForm(source)
    const geometry = cascadeGeometry(source)
    const position = geometry.getAttribute('position')
    const uv = geometry.getAttribute('uv')
    const span = geometry.getAttribute('span')
    // The same 18-column surface: 65 stream rows and 44 falling rows.
    expect(position.count).toBe(columns * 109)
    const rows = position.count / columns
    const at = (row: number) => row * columns + 9
    const crest = 64
    // The feeder meets the crest at the lip's width without a step.
    expect(span.getX(at(crest))).toBeCloseTo(form.lip, 5)
    expect(Math.abs(span.getX(at(crest + 1)) - span.getX(at(crest)))).toBeLessThan(0.5)
    if (form.rope) {
      // Quiet water gathers above the notch, pinches into it, then frays.
      expect(span.getX(at(crest - 8))).toBeGreaterThan(span.getX(at(crest)) * 1.5)
      expect(span.getX(at(rows - 1))).toBeGreaterThan(span.getX(at(crest)) * 3)
    } else {
      expect(form.lip).toBeGreaterThan(12)
      expect(span.getX(at(rows - 1))).toBeLessThan(form.lip * 1.5)
    }
    // Free fall: each step in time drops further than the one before.
    let step = 0
    for (let row = crest + 1; row < rows; row++) {
      const next = uv.getY(at(row)) - uv.getY(at(row - 1))
      expect(next).toBeGreaterThan(step)
      step = next
    }
    // Water never passes under the rock and ends at or below the pool.
    for (let i = crest * columns; i < position.count; i++) {
      const bed = altitude(position.getX(i), position.getZ(i))
      expect(position.getY(i)).toBeGreaterThanOrEqual(Math.min(bed + 0.6, form.height))
    }
    for (let j = 0; j < columns; j++) expect(position.getY((rows - 1) * columns + j)).toBeLessThanOrEqual(0)
    geometry.dispose()
  },
)

it('keeps gaps in the glacier sheets when distant noise averages to grey and fades both edges', () => {
  const scene = new T.Scene()
  cascades(scene, new T.Texture(), { value: 0 })
  const sheets = scene.children.filter((m): m is T.Mesh<T.BufferGeometry, T.ShaderMaterial> =>
    m instanceof T.Mesh && m.geometry.hasAttribute('curtain') && !m.material.uniforms.form.value.x)
  expect(sheets).toHaveLength(2)
  for (const { geometry, material } of sheets) {
    const profile = geometry.getAttribute('curtain')
    const middle = Array.from({ length: columns }, (_, i) => profile.getX(86 * columns + i))
    expect(middle.filter((v, i) => v < .1 && middle[i - 1] >= .1)).toHaveLength(3)
    expect(Math.max(...middle)).toBe(1)
    expect(profile.getY(64 * columns)).toBe(0)
    expect(profile.getY(108 * columns)).toBe(1)
    const body = material.fragmentShader.match(/float veilEdge\([^)]*\)\{([^}]+)\}/)![1]
    const edge = new Function('smoothstep', 'max', 'side', 'streak', 'grain', 'fall', body.replace('float ', 'const '))
    for (const noise of [0, .5, 1]) {
      expect(edge(smooth, Math.max, 1, noise, noise, 1)).toBe(0)
      expect(edge(smooth, Math.max, 0, noise, noise, 1)).toBe(1)
    }
    const feather = edge(smooth, Math.max, .75, .5, .5, .5)
    expect(feather).toBeGreaterThan(0)
    expect(feather).toBeLessThan(1)
    expect(edge(smooth, Math.max, .75, .7, .5, .5)).toBeLessThan(feather)
  }
})

it('batches spray over each landing stream within the original mist footprint', () => {
  const scene = new T.Scene()
  const time = { value: 0 }
  cascades(scene, new T.Texture(), time)
  const sprays = scene.children.filter((m): m is T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial> =>
    m instanceof T.InstancedMesh)
  const sheets = scene.children.filter((m): m is T.Mesh =>
    m instanceof T.Mesh && m.geometry.hasAttribute('curtain'))
  expect(scene.children).toHaveLength(2 * falls.length)
  expect(sprays).toHaveLength(falls.length)
  expect(new Set(sprays.map(m => m.material)).size).toBe(1)
  for (const [index, source] of falls.entries()) {
    const spray = sprays[index]
    const { geometry } = sheets[index]
    const position = geometry.getAttribute('position')
    const curtain = geometry.getAttribute('curtain')
    const last = position.count - columns
    const divides = [0]
    for (let j = 1; j < columns - 1; j++) {
      const rib = curtain.getX(last + j)
      if (rib < curtain.getX(last + j - 1) && rib <= curtain.getX(last + j + 1)) divides.push(j)
    }
    divides.push(columns - 1)
    expect(spray.count).toBe(source.kind === 'glacier' ? 4 : 1)
    expect(spray.count).toBe(divides.length - 1)
    expect(spray.material.uniforms.time).toBe(time)
    expect(spray.material.depthWrite).toBe(false)
    expect(spray.renderOrder).toBeGreaterThan(sheets[index].renderOrder)
    let area = 0
    const matrix = new T.Matrix4()
    for (let i = 0; i < spray.count; i++) {
      spray.getMatrixAt(i, matrix)
      const centre = new T.Vector3().setFromMatrixPosition(matrix).add(spray.position)
      const size = new T.Vector3().setFromMatrixScale(matrix)
      // Each plume follows its own jet into the pool, just downstream.
      const left = position.getX(last + divides[i])
      const right = position.getX(last + divides[i + 1])
      expect(centre.x).toBeGreaterThan(left)
      expect(centre.x).toBeLessThan(right)
      expect(size.x).toBeGreaterThan(right - left)
      expect(centre.y - size.y / 2).toBeCloseTo(-.5)
      expect(centre.z).toBeGreaterThan(source.z - source.radius)
      expect(centre.z).toBeLessThan(source.z)
      area += size.x * size.y
    }
    // Bound the total shaded quad area, including overlap.
    const form = fallForm(source)
    const r = form.rope ? .42 * source.rise : 2.65 * form.lip
    expect(area).toBeLessThanOrEqual(2 * r * .66 * r + .01)
  }
})

it('detaches all pools on shared mist disposal and sheets on individual disposal', () => {
  const scene = new T.Scene()
  const field = new T.Texture()
  cascades(scene, field, { value: 0 })
  const meshes = scene.children.slice() as T.Mesh<T.BufferGeometry, T.ShaderMaterial>[]
  meshes.find(mesh => mesh instanceof T.InstancedMesh)!.material.dispose()
  expect(scene.children).toHaveLength(falls.length)
  for (const mesh of meshes) {
    if (mesh instanceof T.InstancedMesh) mesh.dispose()
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
  expect(scene.children).toHaveLength(0)
  field.dispose()
})
