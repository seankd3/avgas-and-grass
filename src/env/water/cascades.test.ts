import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, falls, smooth } from '../../land'
import { cascadeGeometry, cascades, fallForm, impact } from './cascades'

const columns = 19, crest = 16, rows = 61

/** Distance out from the lip, in the fall's own frame. */
const out = (f: (typeof falls)[number], x: number, z: number) =>
  -(x - f.lip.x) * Math.sin(f.heading) + (z - f.lip.z) * Math.cos(f.heading)

it('finds waterfalls in the land, each one a real drop into its pool', () => {
  expect(falls.length).toBeGreaterThan(2)
  for (const f of falls) {
    expect(f.rise).toBeGreaterThan(20)
    const lip = altitude(f.lip.x, f.lip.z), foot = altitude(f.x, f.z)
    expect(lip - foot).toBeGreaterThan(f.rise * 0.6)
  }
})

it.each(falls.map(f => [f.rise, f] as const))('keeps the %d m fall attached from lip to pool', (_rise, source) => {
  const form = fallForm(source)
  const geometry = cascadeGeometry(source)
  const position = geometry.getAttribute('position')
  const uv = geometry.getAttribute('uv'), span = geometry.getAttribute('span')
  const normals = geometry.getAttribute('normal')
  expect(position.count).toBe(columns * rows)
  const at = (row: number) => row * columns + 9
  // The stream meets the crest at the lip's width without a step.
  expect(span.getX(at(crest))).toBeCloseTo(form.lip, 5)
  expect(Math.abs(span.getX(at(crest + 1)) - span.getX(at(crest)))).toBeLessThan(0.5)
  // The curtain folds in depth on its way down, but always outward in all.
  for (let i = crest + 6; i < rows; i++) {
    expect(out(source, position.getX(at(i)), position.getZ(at(i))))
      .toBeGreaterThan(out(source, position.getX(at(i - 6)), position.getZ(at(i - 6))))
    expect(uv.getY(at(i))).toBeGreaterThan(uv.getY(at(i - 1)))
  }
  for (let i = 0; i < position.count; i++) {
    const n = new T.Vector3().fromBufferAttribute(normals, i)
    if (Math.abs(n.lengthSq() - 1) > 1e-5 || !Number.isFinite(n.y)) throw Error('Invalid sheet normal')
    // Nothing is drawn under the rock.
    expect(position.getY(i)).toBeGreaterThan(altitude(position.getX(i), position.getZ(i)))
  }
  const pool = impact(source)
  expect(Math.abs(out(source, pool.x, pool.z) - source.reach)).toBeLessThan(0.01)
  expect(Math.hypot(position.getX(at(rows - 1)) - pool.x, position.getZ(at(rows - 1)) - pool.z)).toBeLessThan(pool.width + 6)
  geometry.dispose()
})

it('keeps gaps in the glacier sheets when distant noise averages to grey and fades both edges', () => {
  const scene = new T.Scene()
  cascades(scene, new T.Texture(), { value: 0 })
  const sheets = scene.children.filter((m): m is T.Mesh<T.BufferGeometry, T.ShaderMaterial> =>
    m instanceof T.Mesh && m.geometry.hasAttribute('curtain') && !m.material.uniforms.form.value.x)
  expect(sheets).toHaveLength(falls.filter(f => !f.rope).length)
  for (const { geometry, material } of sheets) {
    expect(material.fragmentShader.match(/texture2D\(field,/g)).toHaveLength(4)
    const profile = geometry.getAttribute('curtain')
    const middle = Array.from({ length: columns }, (_, i) => profile.getX(38 * columns + i))
    expect(middle.filter((v, i) => v < .1 && middle[i - 1] >= .1)).toHaveLength(3)
    expect(Math.max(...middle)).toBe(1)
    expect(profile.getY(crest * columns)).toBe(0)
    expect(profile.getY((rows - 1) * columns)).toBe(1)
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
    expect(spray.count).toBe(source.rope ? 1 : 4)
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
      // Each plume stands on the pool where its own jet lands.
      const mid = last + Math.floor((divides[i] + divides[i + 1]) / 2)
      expect(centre.x).toBeCloseTo(position.getX(mid), 3)
      expect(centre.z).toBeCloseTo(position.getZ(mid), 3)
      expect(centre.y - size.y / 2).toBeCloseTo(source.y - 0.5, 3)
      area += size.x * size.y
    }
    expect(area).toBeLessThan((source.rise + 2 * source.width) ** 2)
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
