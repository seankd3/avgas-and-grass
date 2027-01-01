import * as T from 'three'
import { smooth } from '../../land'
import { faintest } from '../../sim/soft'
import { looks } from './ground'
import { fragmentShader, release, rings, size, stride, trackUniforms, trenched, trenches, trenchFade, trenchPace, vertexShader } from './shader'
import { capacity, shapes, type Mark, type Store } from './store'

/** First texel of a square around `focus`, counted from the world's origin. */
export const corner = (focus: number, texel: number, texels = size, step = stride) =>
  Math.floor(focus / (texel * step)) * step - texels / 2
/** Where a world position falls in a square that starts at `origin`. */
export const maskUv = (at: number, origin: number, width: number) => (at - origin) / width

/** One shape on the ground, starting at (x, z) and running along (sin, cos). Its last ones are rim, snow, tone and 1 for the tread of a tyre. */
export type Stroke = (x: number, z: number, sin: number, cos: number, length: number, width: number, depth: number,
  shape: number, rim: number, snow: number, tone: number, lugs?: number) => void
/** Ground worn for good: calls `stroke` for whatever lies in a square drawn at `texel` metres. */
export type Worn = (x0: number, z0: number, x1: number, z1: number, texel: number, stroke: Stroke) => void

/** Draws the marks near the eye into the texture that the terrain reads. */
export function trackMask(renderer: T.WebGLRenderer, store: Store, worn?: Worn) {
  const target = new T.WebGLArrayRenderTarget(size, size, rings.length, {
    depthBuffer: false,
    minFilter: T.LinearMipmapLinearFilter,
    magFilter: T.LinearFilter,
    generateMipmaps: true,
    wrapS: T.ClampToEdgeWrapping,
    wrapT: T.ClampToEdgeWrapping,
  })
  const geometry = new T.InstancedBufferGeometry()
  geometry.setAttribute('corner', new T.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2))
  geometry.setIndex([0, 1, 2, 2, 1, 3])
  const floats = 12
  const data = new T.InstancedInterleavedBuffer(new Float32Array(capacity * floats), floats)
  data.setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('place', new T.InterleavedBufferAttribute(data, 4, 0))
  geometry.setAttribute('form', new T.InterleavedBufferAttribute(data, 4, 4))
  geometry.setAttribute('look', new T.InterleavedBufferAttribute(data, 4, 8))
  const material = new T.RawShaderMaterial({
    glslVersion: T.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: { ring: { value: new T.Vector4() }, /** The point the marks are counted from, within the 64 m that torn ground repeats over. */ anchor: { value: new T.Vector2() } },
    // Marks that overlap keep the deeper one instead of adding up.
    blending: T.CustomBlending,
    blendEquation: T.MaxEquation,
    blendSrc: T.OneFactor,
    blendDst: T.OneFactor,
    depthTest: false,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const mesh = new T.Mesh(geometry, material), camera = new T.Camera(), tint = new T.Color()
  mesh.frustumCulled = false
  const state = rings.map(({ texel, ceiling }, layer) => ({
    // Nothing but worn ground shows from so far away.
    layer, texel, ceiling, marks: texel < 1,
    // The finest moves with the next, a metre at a time.
    step: Math.max(stride, 1 / texel), width: texel * size, i: NaN, j: NaN, drawn: false,
  }))
  type Ring = (typeof state)[number]
  let ax = 0, az = 0
  const at = { snow: 0, fill: 0, wear: 0, fresh: 0 }

  let n = 0
  const stroke: Stroke = (x, z, sin, cos, length, width, depth, shape, rim, snow, tone, lugs = 0) => {
    if (n === capacity) return
    const out = data.array as Float32Array, o = n++ * floats
    out[o] = x - ax
    out[o + 1] = z - az
    out[o + 2] = sin
    out[o + 3] = cos
    out[o + 4] = length
    out[o + 5] = width
    out[o + 6] = depth
    out[o + 7] = shape
    out[o + 8] = rim
    out[o + 9] = snow
    out[o + 10] = tone
    out[o + 11] = lugs
  }
  function load(marks: Iterable<Mark>) {
    for (const m of marks) {
      const depth = store.remaining(m)
      if (depth < faintest / 2) continue
      const { rim, tone } = looks[m.ground]
      stroke(m.x, m.z, Math.sin(m.heading), Math.cos(m.heading), m.length, m.width, depth,
        shapes.indexOf(m.shape), rim, m.ground === 'snow' ? 1 : 0, tone,
        m.shape === 'tyre' || m.shape === 'touch' || (m.shape === 'strip' && m.ground !== 'snow' && m.width > 0.12) ? 1 : 0)
    }
  }
  function send() {
    data.clearUpdateRanges()
    data.addUpdateRange(0, n * floats)
    if (n) data.needsUpdate = true
    geometry.instanceCount = n
    const sent = n
    n = 0
    return sent
  }
  function draw(ring: Ring, wipe: boolean, last: boolean) {
    // All layers share one mip chain. Rebuild it once, after the last of them.
    target.texture.mipmapsAutoUpdate = last
    material.uniforms.ring.value.set(ring.i * ring.texel - ax, ring.j * ring.texel - az, 1 / ring.width, ring.texel)
    material.uniforms.anchor.value.set(ax - 64 * Math.floor(ax / 64), az - 64 * Math.floor(az / 64))
    renderer.setRenderTarget(target, ring.layer)
    if (wipe) renderer.clear(true, false, false)
    renderer.render(mesh, camera)
  }
  function changed() {
    const e = store.exposure
    return Math.abs(e.fill - at.fill) > 5e-4 || Math.abs(e.snow - at.snow) > 5e-4 ||
      Math.abs(e.fresh - at.fresh) > 5e-4 || Math.abs(e.wear - at.wear) > 0.02
  }

  let dugX = NaN, dugZ = NaN, cutting = true
  /** Finds the metre squares near the eye that a deep mark runs through. */
  function dig(eye: { x: number; z: number }, above: number) {
    dugX = eye.x
    dugZ = eye.z
    const near = trenchFade[1], found = new Map<number, [number, number]>()
    if (cutting && above < near) for (const m of store.within(eye.x - near, eye.z - near, eye.x + near, eye.z + near)) {
      // Only a deep mark that reaches in is worth its sines.
      if (m.depth < trenched || Math.hypot(m.x - eye.x, m.z - eye.z) > near + m.length || store.remaining(m) < trenched) continue
      const sin = Math.sin(m.heading), cos = Math.cos(m.heading), side = m.width * (m.shape === 'gouge' ? 1 : 0.5) + 0.1
      for (let u = 0, end = false; !end; u += 0.5) {
        end = u >= m.length
        const x = m.x + sin * Math.min(u, m.length), z = m.z + cos * Math.min(u, m.length)
        if (Math.hypot(x - eye.x, z - eye.z) > near) continue
        for (let i = Math.floor(x - side); i <= Math.floor(x + side); i++)
          for (let j = Math.floor(z - side); j <= Math.floor(z + side); j++) found.set(i * 65536 + j, [i, j])
      }
    }
    const old = trenches.cells
    if (!found.size && !old.length) return
    // A yard trodden all over is drawn from its nearest part.
    const cells = [...found.values()].sort((a, b) => Math.hypot(a[0] - eye.x, a[1] - eye.z) - Math.hypot(b[0] - eye.x, b[1] - eye.z)).slice(0, 110)
    const chosen = new Set(cells.map(([x, z]) => x * 65536 + z))
    if (cells.length === old.length && old.every(([x, z]) => chosen.has(x * 65536 + z))) return
    trenches.cells = cells
    trenches.version++
  }

  /** Draws only when a square moves, a mark is made or the weather has worn them. `pace` is the airplane's, m/s. */
  function update(eye: { x: number; z: number }, above: number, pace = 0) {
    const all = store.stale || changed()
    const redraw: Ring[] = [], extend: Ring[] = []
    for (const ring of state) {
      const near = above < ring.ceiling && (ring.marks || !!worn) && !(ring.texel < 0.01 && pace > trenchPace[0])
      const i = corner(eye.x, ring.texel, size, ring.step), j = corner(eye.z, ring.texel, size, ring.step)
      const uniform = trackUniforms.trackRing.value[ring.layer]
      if (!near) {
        ring.i = NaN
        uniform.w = 0
      } else if (all || i !== ring.i || j !== ring.j) {
        ring.i = i
        ring.j = j
        redraw.push(ring)
      } else if (store.fresh.size && ring.marks) extend.push(ring)
    }
    if (all) {
      const { snow, fill, wear, fresh } = store.exposure
      Object.assign(at, { snow, fill, wear, fresh })
    }
    if (redraw.length || extend.length) {
      ax = Math.floor(eye.x)
      az = Math.floor(eye.z)
      const old = renderer.getRenderTarget(), layer = renderer.getActiveCubeFace(), auto = renderer.autoClear
      const alpha = renderer.getClearAlpha()
      renderer.getClearColor(tint)
      renderer.autoClear = false
      renderer.setClearColor(0, 0)
      try {
        if (extend.length) load(store.fresh)
        if (send()) extend.forEach((ring, k) => {
          draw(ring, false, !redraw.length && k === extend.length - 1)
          ring.drawn = true
        })
        // Each square holds only the marks that can reach it.
        let drew = extend.length > 0
        redraw.forEach((ring, k) => {
          const x = ring.i * ring.texel, z = ring.j * ring.texel
          if (ring.marks) load(store.within(x, z, x + ring.width, z + ring.width))
          worn?.(x, z, x + ring.width, z + ring.width, ring.texel, stroke)
          const n = send(), had = ring.drawn
          const last = k === redraw.length - 1
          ring.drawn = n > 0
          if (!n && !had && !(last && drew)) return
          draw(ring, true, last)
          drew = true
        })
      } finally {
        renderer.setClearColor(tint, alpha)
        renderer.autoClear = auto
        renderer.setRenderTarget(old, layer)
      }
      if (state.some(ring => ring.drawn)) trackUniforms.trackMask.value = target.texture
      for (const ring of state) trackUniforms.trackRing.value[ring.layer]
        .set(ring.i * ring.texel || 0, ring.j * ring.texel || 0, 1 / ring.width, ring.drawn && ring.i === ring.i ? 1 : 0)
    }
    // Flat by the time the fine mesh goes, so nothing jumps.
    const cut = trackUniforms.trackCut.value = 1 - smooth(...trenchPace, pace), was = cutting
    cutting = cut > 0
    if (all || cutting !== was || (cutting && store.fresh.size > 0) || !(Math.hypot(eye.x - dugX, eye.z - dugZ) < 0.7)) dig(eye, above)
    store.stale = false
    store.fresh.clear()
  }
  return {
    target, mesh, update,
    dispose() {
      release()
      target.dispose()
      geometry.dispose()
      material.dispose()
    },
  }
}
