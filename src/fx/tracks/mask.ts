import * as T from 'three'
import { faintest, looks } from './ground'
import { fragmentShader, release, rings, size, stride, trackUniforms, vertexShader } from './shader'
import { capacity, shapes, type Mark, type Store } from './store'

/** First texel of a square around `focus`, counted from the world's origin. */
export const corner = (focus: number, texel: number, texels = size, step = stride) =>
  Math.floor(focus / (texel * step)) * step - texels / 2
/** Where a world position falls in a square that starts at `origin`. */
export const maskUv = (at: number, origin: number, width: number) => (at - origin) / width

/** Draws the marks near the eye into the texture that the terrain reads. */
export function trackMask(renderer: T.WebGLRenderer, store: Store) {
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
    uniforms: { ring: { value: new T.Vector4() } },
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
    layer, texel, ceiling, width: texel * size, i: NaN, j: NaN, drawn: false,
  }))
  type Ring = (typeof state)[number]
  let ax = 0, az = 0
  const at = { snow: 0, fill: 0, wear: 0, fresh: 0 }

  function load(marks: Iterable<Mark>) {
    const out = data.array as Float32Array
    let n = 0
    for (const m of marks) {
      const depth = store.remaining(m)
      if (depth < faintest / 2 || n === capacity) continue
      const { rim, tone } = looks[m.ground], o = n++ * floats
      out[o] = m.x - ax
      out[o + 1] = m.z - az
      out[o + 2] = Math.sin(m.heading)
      out[o + 3] = Math.cos(m.heading)
      out[o + 4] = m.length
      out[o + 5] = m.width
      out[o + 6] = depth
      out[o + 7] = shapes.indexOf(m.shape)
      out[o + 8] = rim
      out[o + 9] = m.ground === 'snow' ? 1 : 0
      out[o + 10] = tone
    }
    data.clearUpdateRanges()
    data.addUpdateRange(0, n * floats)
    if (n) data.needsUpdate = true
    geometry.instanceCount = n
    return n
  }
  function draw(ring: Ring, wipe: boolean, last: boolean) {
    // All layers share one mip chain. Rebuild it once, after the last of them.
    target.texture.mipmapsAutoUpdate = last
    material.uniforms.ring.value.set(ring.i * ring.texel - ax, ring.j * ring.texel - az, 1 / ring.width, ring.texel)
    renderer.setRenderTarget(target, ring.layer)
    if (wipe) renderer.clear(true, false, false)
    renderer.render(mesh, camera)
  }
  function changed() {
    const e = store.exposure
    return Math.abs(e.fill - at.fill) > 5e-4 || Math.abs(e.snow - at.snow) > 5e-4 ||
      Math.abs(e.fresh - at.fresh) > 5e-4 || Math.abs(e.wear - at.wear) > 0.02
  }

  /** Draws only when a square moves, a mark is made or the weather has worn them. */
  function update(eye: { x: number; z: number }, above: number) {
    const all = store.stale || changed()
    const redraw: Ring[] = [], extend: Ring[] = []
    for (const ring of state) {
      const near = above < ring.ceiling
      const i = corner(eye.x, ring.texel), j = corner(eye.z, ring.texel)
      const uniform = trackUniforms.trackRing.value[ring.layer]
      if (!near) {
        ring.i = NaN
        uniform.w = 0
      } else if (all || i !== ring.i || j !== ring.j) {
        ring.i = i
        ring.j = j
        redraw.push(ring)
      } else if (store.fresh.size) extend.push(ring)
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
        if (extend.length && load(store.fresh)) extend.forEach((ring, k) => {
          draw(ring, false, !redraw.length && k === extend.length - 1)
          ring.drawn = true
        })
        // Each square holds only the marks that can reach it.
        let drew = extend.length > 0
        redraw.forEach((ring, k) => {
          const x = ring.i * ring.texel, z = ring.j * ring.texel
          const n = load(store.within(x, z, x + ring.width, z + ring.width)), had = ring.drawn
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
