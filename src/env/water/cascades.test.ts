// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, headwaters, smooth } from '../../land'
import { loadRegion, region } from '../../worldsim'
import { cascadeGeometry, cascades, fallForm, impact } from './cascades'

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
    expect(material.fragmentShader.match(/texture2D\(field,/g)).toHaveLength(3)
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
    expect(spray.material.fragmentShader.match(/texture2D\(field,/g)).toHaveLength(2)
    expect(spray.geometry.index!.count / 3).toBeLessThanOrEqual(20)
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

it('spreads spray over the pool in plan view, with the densest rows close to the water', () => {
  const scene = new T.Scene(), stageM = { value: 0 }
  cascades(scene, new T.Texture(), { value: 0 }, stageM)
  const spray = scene.children.find(m => m instanceof T.InstancedMesh) as T.InstancedMesh<T.PlaneGeometry, T.ShaderMaterial>
  expect(spray.material.uniforms.stageM).toBe(stageM)
  const fade = spray.material.fragmentShader.match(/float mistBase\([^)]*\)\{([^}]+)\}/)![1]
  const base = new Function('smoothstep', 'height', 'foam', 'eddy', fade.replace('float ', 'const '))
  for (const noise of [0, .5, 1]) {
    expect(base(smooth, 0, noise, noise)).toBe(0)
    expect(base(smooth, .1, noise, noise)).toBeLessThan(.02)
    expect(base(smooth, 3.1, noise, noise)).toBe(1)
  }
  const shader = spray.material.vertexShader
  const rows = [...new Set(spray.geometry.getAttribute('uv').array.filter((_, i) => i % 2 === 1))].sort((a, b) => a - b)
  const profile = new Function('plume',
    [ 'foot', 'curl', 'lift' ].map(name => shader.match(new RegExp('float ' + name + '=[^;]+;'))![0]
      .replace('float ', 'const ')).join('\n') + '\nreturn { curl, lift }')
  const curve = rows.map(y => profile({ y }))
  expect(curve[0].lift).toBeCloseTo(0)
  expect(curve.at(-1).lift).toBeCloseTo(1)
  expect(curve[0].curl - curve.at(-1).curl).toBeGreaterThan(.4)
  expect(curve.filter(p => p.lift < .25)).toHaveLength(3)
  for (let i = 1; i < curve.length; i++) {
    expect(curve[i].lift).toBeGreaterThan(curve[i - 1].lift)
    expect(curve[i].curl).toBeLessThan(curve[i - 1].curl)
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

async function survey() {
  if (!region) await loadRegion(async (r, c) => gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`)))
}

it('keeps the steep feeder against the bed and aerates it between quiet shelves', async () => {
  await survey()
  const scene = new T.Scene()
  cascades(scene, new T.Texture(), { value: 0 })
  const sheets = scene.children.filter((m): m is T.Mesh<T.BufferGeometry, T.ShaderMaterial> =>
    m instanceof T.Mesh && m.geometry.hasAttribute('curtain'))
  const { geometry, material } = sheets[falls.findIndex(s => s.x === 355)]
  const p = geometry.getAttribute('position')
  const normals = geometry.getAttribute('normal')
  const uv = geometry.getAttribute('uv')
  const expression = material.fragmentShader.match(/float rapid=([^;]+);/)![1]
  const rapid = new Function('smoothstep', 'n', 'd', 'return ' + expression)
  const foam = (i: number) => rapid(smooth, new T.Vector3().fromBufferAttribute(normals, i), uv.getY(i))
  // Take the steepest and the flattest step of the feeder, whichever survey
  // it crosses. Leave out the last rows, which gather speed at the lip.
  const rows = Array.from({ length: 52 }, (_, k) => (4 + k) * columns + 8)
  rows.sort((a, b) => normals.getY(a) - normals.getY(b))
  const chute = rows[0], shelf = rows[rows.length - 1]
  const height = p.getY(chute) - altitude(p.getX(chute), p.getZ(chute))
  expect(height).toBeGreaterThan(.3)
  expect(height).toBeLessThan(.6)
  expect(foam(chute)).toBeGreaterThan(.95)
  expect(foam(shelf)).toBe(0)
  expect(foam(86 * columns + 8)).toBe(0)
})

it('launches each strand at the surveyed lip, folds in depth and meets the mapped impacts', async () => {
  await survey()
  for (const source of falls) {
    const geometry = cascadeGeometry(source)
    const p = geometry.getAttribute('position')
    const uv = geometry.getAttribute('uv')
    const normals = geometry.getAttribute('normal')
    const n = new T.Vector3()
    expect(normals.count).toBe(p.count)
    for (let i = 0; i < p.count; i++) {
      n.fromBufferAttribute(normals, i)
      if (Math.abs(n.lengthSq() - 1) > 1e-5 || !Number.isFinite(n.y)) throw Error('Invalid sheet normal')
      if (i < 64 * columns && n.y <= 0) throw Error('Inverted feeder normal')
    }
    const pool = impact(source)
    const form = fallForm(source)
    const depth: number[] = []
    for (let j = 0; j < columns; j++) {
      const crest = 64 * columns + j
      const mid = crest + 22 * columns
      const last = crest + 44 * columns
      const height = p.getY(crest)
      // A nominal launch height left a vertical wall up to 40 m tall here.
      expect(Math.abs(height - altitude(p.getX(crest), p.getZ(crest)) - 1.45)).toBeLessThan(.02)
      expect(p.getY(crest + columns)).toBeCloseTo(height - height / 44 ** 2, 4)
      expect(uv.getY(mid)).toBeCloseTo(height / 4, 4)
      depth.push(p.getZ(mid))
      for (let i = crest + columns; i <= last; i += columns) {
        expect(p.getZ(i)).toBeGreaterThan(p.getZ(i - columns))
        if (j) expect(p.getX(i)).toBeGreaterThan(p.getX(i - 1))
      }
      expect(p.getY(last)).toBe(0)
      expect(Math.abs(p.getZ(last) - pool.z)).toBeLessThan(3.11)
      expect(Math.abs(p.getX(last) - pool.x)).toBeLessThan(pool.width * 1.1)
    }
    expect(Math.max(...depth) - Math.min(...depth)).toBeGreaterThan(form.lip * .35)
    geometry.dispose()
  }
})
