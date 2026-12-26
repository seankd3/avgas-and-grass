import * as T from 'three'
import { expect, it, vi } from 'vitest'
import { glsl, matrix } from '../../../tests/glsl'
import { eyeClip, heightRow, solidScene } from '../../render/solids'
import { compile, hasCompiler } from '../../render/shaderTest'
import { glacialRiver } from '../river'
import { fragmentShader } from './shader'
import { sierraOptics } from './sierraOptics'
import { sunkenReach, sunkenSolids } from './sunken'

// The evaluator knows no loops, so write each pass out.
function unroll(source: string): string {
  const start = source.search(/for\(int k=0;k<\d+;k\+\+\)\{/)
  if (start < 0) return source
  const open = source.indexOf('{', start)
  let end = open, depth = 0
  do depth += source[end] === '{' ? 1 : source[end] === '}' ? -1 : 0
  while (end++ < source.length && depth)
  const times = Number(source.slice(start).match(/k<(\d+)/)![1])
  return unroll(source.slice(0, start) + source.slice(open, end).repeat(times) + source.slice(end))
}

const size = [320, 180]
type Solid = { min: number[]; max: number[] }

/** Traces boxes over a sloping bed into the texture the shader reads, then runs the shader's own search. */
function pond(eye: T.Vector3, target: T.Vector3, boxes: Solid[], bed = (_x: number, _z: number) => -1.5 as number, reach = sunkenReach) {
  const camera = new T.PerspectiveCamera(55, size[0] / size[1], 0.45, 17000)
  camera.position.copy(eye)
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const ray = new T.Vector3(), clip = new T.Matrix4()
  const cache = new Map<number, number[]>()
  const texel = (px: number, py: number) => {
    const key = py * size[0] + px
    const old = cache.get(key)
    if (old) return old
    ray.set((px + 0.5) / size[0] * 2 - 1, (py + 0.5) / size[1] * 2 - 1, 0.5).unproject(camera).sub(eye).normalize()
    let near = Infinity, colour = [0, 0, 0]
    for (let t = 0; t < 60; t += 0.02) {
      if (eye.y + ray.y * t > bed(eye.x + ray.x * t, eye.z + ray.z * t)) continue
      near = t
      colour = [0, 0, 1]
      break
    }
    for (const { min, max } of boxes) {
      const [lo, hi] = min.reduce(([a, b], _, i) => {
        const o = eye.getComponent(i), d = ray.getComponent(i) || 1e-9
        const u = (min[i] - o) / d, v = (max[i] - o) / d
        return [Math.max(a, Math.min(u, v)), Math.min(b, Math.max(u, v))]
      }, [0, Infinity])
      if (lo < hi && lo < near) {
        near = lo
        colour = [1, 0, 0]
      }
    }
    const height = near === Infinity ? (ray.y > 0 ? 6e4 : -6e4) : T.DataUtils.fromHalfFloat(T.DataUtils.toHalfFloat(ray.y * near))
    const value = [...colour, height]
    cache.set(key, value)
    return value
  }
  const globals: Record<string, unknown> = {
    solids: 0, solidReach: reach, solidShare: 0, solidClip: matrix(eyeClip(camera, clip)),
    textureSize: () => size, texelFetch: (_: unknown, p: number[]) => texel(p[0], p[1]),
  }
  const shader = glsl(unroll(sunkenSolids), globals)
  /** Look at a point of a flat surface at height zero. */
  return (x: number, z: number) => {
    const at = [x - eye.x, -eye.y, z - eye.z], far = Math.hypot(...at)
    const view = at.map(v => v / far)
    const down = Math.sqrt(1 - (1 - view[1] ** 2) / 1.333 ** 2)
    const bent = [view[0] / 1.333, -down, view[2] / 1.333]
    const deep = -bed(x, z)
    const fall = [bed(x + 0.5, z) - bed(x - 0.5, z), bed(x, z + 0.5) - bed(x, z - 0.5)]
    const [r, , , drop] = shader.solidBelow(at, bent, deep / down, at[1] - deep, fall, far)
    const share = globals.solidShare as number
    return { share, red: r as number, drop: drop as number, bent, down }
  }
}
const grid = (visit: (x: number, z: number) => void) => {
  for (let x = -2; x <= 2; x += 0.23) for (let z = -7; z <= -1.4; z += 0.23) visit(x, z)
}
const boulder = { min: [-0.5, -1.6, -4.5], max: [0.5, -0.8, -3.5] }

it('finds a boulder where the bent ray meets it, at its own depth', () => {
  const look = pond(new T.Vector3(0, 1.7, 0), new T.Vector3(0, -1, -4), [boulder])
  let found = 0, missed = 0
  grid((x, z) => {
    const { share, red, drop, bent, down } = look(x, z)
    // Where the ray really passes the level of the top.
    const t = 0.8 / down, u = x + bent[0] * t, v = z + bent[2] * t
    const inside = Math.min(0.5 - Math.abs(u), 0.5 - Math.abs(v + 4))
    if (inside > 0.08) {
      if (share > 0.95) found++
      else missed++
      expect(red).toBeCloseTo(1)
      expect(drop).toBeCloseTo(0.8, 1)
    }
    // Off to the side there is only the painted bed.
    if (Math.abs(x) > 0.9) expect(share).toBe(0)
  })
  expect(found).toBeGreaterThan(8)
  expect(missed).toBe(0)
})

it('lifts what lies on the bed toward the surface, as the eye sees it from the bank', () => {
  const look = pond(new T.Vector3(0, 1.7, 0), new T.Vector3(0, -1, -4), [boulder])
  // Straight lines from the eye would show its foot at -2 and end at -3.06.
  expect(look(0, -2).share).toBe(0)
  expect(look(0, -3.4).share).toBeGreaterThan(0.9)
})

it('never takes anything at or above the surface', () => {
  const { solidCover } = glsl(unroll(sunkenSolids), { textureSize: () => size })
  for (let height = -3; height < 3; height += 0.01)
    for (const margin of [0.05, 0.5]) if (height >= 0) expect(solidCover(height, 0, -1.5, margin)).toBe(0)
  // A mooring post and an overhanging branch, both seen against the water.
  const post = { min: [-0.3, -1.5, -3.3], max: [0.3, 1, -2.7] }
  const branch = { min: [-2, 0.2, -5], max: [2, 0.4, -4.4] }
  const look = pond(new T.Vector3(0, 1.7, 0), new T.Vector3(0, -1, -4), [post, branch, boulder])
  let under = 0
  grid((x, z) => {
    const { share, drop } = look(x, z)
    if (!share) return
    under++
    expect(drop).toBeGreaterThan(0)
    expect(drop).toBeLessThan(1.5)
  })
  expect(under).toBeGreaterThan(0)
})

it('leaves an empty bed painted, flat or sloping', () => {
  for (const bed of [() => -1.5, (_: number, z: number) => -1.5 + 0.28 * (z + 4), (x: number) => -2 + 0.4 * x]) {
    const look = pond(new T.Vector3(0, 1.7, 0), new T.Vector3(0, -1, -4), [], bed)
    grid((x, z) => expect(look(x, z).share).toBe(0))
  }
})

it('keeps a boulder in view down to the edge of the picture', () => {
  // The bent ray to the boulder leaves the frame, the boulder does not.
  const eye = new T.Vector3(0, 1.7, 0)
  const look = pond(eye, new T.Vector3(0, 0.7, -4), [{ min: [-9, -1.6, -9], max: [9, -0.8, -0.1] }])
  let seen = 0
  for (let z = -7; z < -1; z += 0.05) {
    const point = new T.Vector3(0, 0, z), camera = new T.PerspectiveCamera(55, size[0] / size[1], 0.45, 17000)
    camera.position.copy(eye)
    camera.lookAt(0, 0.7, -4)
    camera.updateMatrixWorld()
    if (point.project(camera).y < -0.99 || point.y > 1) continue
    expect(look(0, z).share).toBeGreaterThan(0.95)
    seen++
  }
  expect(seen).toBeGreaterThan(20)
})

it('leaves dry land and the far view as they were', () => {
  // Fades to nothing before the reach, so there is no edge where the search stops.
  const eye = new T.Vector3(0, 1.7, 0), target = new T.Vector3(0, -1, -4), far = Math.hypot(1.7, 3.2)
  const at = (reach: number) => pond(eye, target, [boulder], undefined, reach)(0, -3.2).share
  expect(at(far / 0.69)).toBeGreaterThan(0.9)
  expect(at(far / 0.85)).toBeLessThan(0.6)
  expect(at(far)).toBe(0)
  // One search, behind that reach, in the wet branch alone.
  expect(fragmentShader.match(/\bsolidBelow\(/g)).toHaveLength(2)
  const surface = fragmentShader.indexOf('vec4 surface('), main = fragmentShader.indexOf('void main()')
  const guard = fragmentShader.indexOf('if(dist<solidReach && depth>.02'), call = fragmentShader.indexOf('= solidBelow(')
  expect(surface < guard && guard < call && call < main).toBe(true)
  expect(fragmentShader.slice(main)).not.toContain('solid')
})

it('dims with depth by the water it lies in, green in a lake and quickly in silt', () => {
  const { columnLoss } = glsl(sierraOptics.slice(sierraOptics.indexOf('const vec3 lakeAbsorption'), sierraOptics.indexOf('// Fast water')),
    { climate: [0, 0, 1.2, 0] })
  const flour = [2.85 / 1.2, 1.8 / 1.2, 1.65 / 1.2]
  const light = (drop: number, load: number) => (columnLoss(drop, drop * 1.2, drop, load, 0, flour) as number[]).map(v => Math.exp(-v))
  for (const load of [0, 0.5, 1]) for (let d = 0.2; d < 6; d += 0.2)
    light(d, load).forEach((v, i) => expect(v).toBeLessThan(light(d - 0.2, load)[i]))
  expect(light(0, 0)).toEqual([1, 1, 1])
  // Red goes first, so a pale hull turns green.
  expect(light(3, 0)[1] / light(3, 0)[0]).toBeGreaterThan(2)
  expect(light(2, 0)[1]).toBeGreaterThan(0.5)
  expect(Math.max(...light(2, 1))).toBeLessThan(0.02)
})

it('packs the height of every pixel for a tilted, shifted lens', () => {
  const camera = new T.PerspectiveCamera(48, 1.7, 0.45, 17000)
  camera.position.set(12090, 60, -660)
  camera.rotation.set(-0.5, 0.8, 0.3, 'YXZ')
  camera.updateMatrixWorld()
  camera.projectionMatrix.elements[8] += 0.004
  camera.projectionMatrix.elements[9] -= 0.003
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  const row = heightRow(camera, new T.Vector3()), clip = eyeClip(camera, new T.Matrix4())
  for (const [x, y] of [[0, 0], [-0.9, 0.7], [0.8, -0.95]]) {
    const point = new T.Vector3(x, y, 0.93).unproject(camera)
    const ahead = -point.clone().applyMatrix4(camera.matrixWorldInverse).z
    expect(ahead * row.dot(new T.Vector3(x, y, 1))).toBeCloseTo(point.y - camera.position.y, 4)
    const from = point.clone().sub(camera.position).applyMatrix4(clip)
    expect(from.x).toBeCloseTo(x, 6)
    expect(from.y).toBeCloseTo(y, 6)
  }
})

function rig(samples: number) {
  const calls: string[] = []
  const world = new T.WebGLRenderTarget(64, 32, { samples, depthTexture: new T.DepthTexture(64, 32) })
  let target: T.WebGLRenderTarget | null = world
  const renderer = {
    autoClear: true, properties: { get: () => ({ __webglFramebuffer: 'resolved', __webglMultisampledFramebuffer: 'samples' }) },
    state: { bindFramebuffer: (_: number, f: unknown) => calls.push(`bind ${f}`) },
    getContext: () => ({ blitFramebuffer: () => calls.push('blit') }),
    getRenderTarget: () => target,
    setRenderTarget: (t: T.WebGLRenderTarget | null) => { target = t },
    render: vi.fn((o: T.Mesh) => {
      calls.push('draw')
      const { colour, depth } = (o.material as T.ShaderMaterial).uniforms
      expect(renderer.autoClear).toBe(false)
      expect(target).not.toBe(world)
      expect([colour.value, depth.value]).toEqual([world.texture, world.depthTexture])
    }),
  }
  return { renderer: renderer as unknown as T.WebGLRenderer, calls, world, draw: renderer.render, to: (t: T.WebGLRenderTarget | null) => { target = t } }
}

it('copies the world once mid-pass and hands the pass its own target back', () => {
  const camera = new T.PerspectiveCamera()
  for (const samples of [0, 4]) {
    const { renderer, calls, world, to } = rig(samples), scene = solidScene()
    const copy = scene.take(renderer, camera)!
    expect(copy.image).toMatchObject({ width: 64, height: 32 })
    expect(calls).toEqual(samples ? ['bind samples', 'bind resolved', 'blit', 'bind null', 'draw'] : ['draw'])
    expect(renderer.getRenderTarget()).toBe(world)
    expect(renderer.autoClear).toBe(true)
    // Drawn straight to the canvas there is no depth to read.
    to(null)
    expect(scene.take(renderer, camera)).toBeUndefined()
    scene.dispose()
    world.dispose()
  }
})

it('looks under the water only when some is near and in view', () => {
  const scene = new T.Scene()
  const pool = glacialRiver(scene, new T.Texture(), () => -2, false).createPool()
  const patch = pool.add({
    position: new Float32Array(9), lane: new Float32Array(6), flow: new Float32Array(12), response: new Float32Array(3),
    index: [0, 1, 2], sphere: new T.Sphere(new T.Vector3(0, 0, -20), 5),
  })
  pool.flush()
  const mesh = scene.children.find(o => o instanceof T.Mesh && o.geometry.hasAttribute('flow')) as T.Mesh<T.BufferGeometry, T.ShaderMaterial>
  const { renderer, draw, world } = rig(4), camera = new T.PerspectiveCamera(), u = mesh.material.uniforms
  const see = (x: number, y: number, z: number, turn = 0) => {
    camera.position.set(x, y, z)
    camera.rotation.y = turn
    camera.updateMatrixWorld()
    draw.mockClear()
    mesh.onBeforeRender(renderer, scene, camera, mesh.geometry, mesh.material, null!)
    expect(u.solidReach.value).toBe(draw.mock.calls.length ? sunkenReach : 0)
    expect(!!u.solids.value).toBe(!!draw.mock.calls.length)
    return draw.mock.calls.length
  }
  expect(see(0, 1.7, 0)).toBe(1)
  expect(see(0, 1.7, 0, Math.PI)).toBe(0)
  expect(see(0, 1.7, sunkenReach)).toBe(0)
  pool.setVisible(patch, false)
  expect(see(0, 1.7, 0)).toBe(0)
  mesh.material.dispose()
  world.dispose()
})

it.skipIf(!hasCompiler)('compiles the copy', () => {
  const scene = solidScene(), { renderer, draw, world } = rig(0)
  scene.take(renderer, new T.PerspectiveCamera())
  const { vertexShader, fragmentShader } = (draw.mock.calls[0][0] as T.Mesh).material as T.ShaderMaterial
  expect(compile(vertexShader, 'vert')).toBe('')
  expect(compile(fragmentShader, 'frag')).toBe('')
  world.dispose()
})
