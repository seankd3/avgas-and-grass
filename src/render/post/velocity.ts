import * as T from 'three'
import { surfaces } from './surface'

// Reuse Three's stable indirect draw ID. Aircraft paint batches stay merged
// while each moving part retains its own previous pivot and rotation.
function batchHistory(mesh: T.BatchedMesh) {
  const width = Math.ceil(Math.sqrt(mesh.maxInstanceCount))
  const data = new Float32Array(width * width * 16)
  const texture = new T.DataTexture(data, width * 4, width, T.RGBAFormat, T.FloatType)
  const matrix = new T.Matrix4()
  function save() {
    for (let i = 0; i < mesh.instanceCount; i++) mesh.getMatrixAt(i, matrix).toArray(data, i * 16)
    texture.needsUpdate = true
  }
  save()
  return { texture, save }
}

const batchShader = /* glsl */ `
  uniform highp sampler2D taaBatch;
  mat4 priorBatch() {
    int i = int(getIndirectIndex(gl_DrawID));
    int width = textureSize(taaBatch, 0).x / 4;
    ivec2 p = ivec2((i % width) * 4, i / width);
    return mat4(texelFetch(taaBatch,p,0),texelFetchOffset(taaBatch,p,0,ivec2(1,0)),
                texelFetchOffset(taaBatch,p,0,ivec2(2,0)),texelFetchOffset(taaBatch,p,0,ivec2(3,0)));
  }
`

let attach: ((m: T.Material, object: T.Object3D) => void) | undefined
/** Give a material its motion output before its first draw, so that what is compiled ahead is what will be drawn. */
export const prepareMotion = (m: T.Material, object: T.Object3D) => attach?.(m, object)

// Attach just before the first colour draw, after weather/terrain shader
// customisation. Streamed tiles and replacement materials need no scene walk.
export function velocity(renderer: T.WebGLRenderer, texel: T.Vector2, jitter: T.Vector2, eye: T.Vector3) {
  const bindings = new Map<T.Material, () => void>()
  const previous = new WeakMap<T.Object3D, { frame: number; matrix: T.Matrix4 }>()
  const batches = new Set<ReturnType<typeof batchHistory>>()
  const previousVP = new T.Matrix4(), prior = new T.Matrix4()
  const phase = { value: -1 }
  let frame = 0
  let last: T.Material | undefined
  let camera: T.Camera | undefined
  let direct: T.WebGLRenderer['renderBufferDirect']

  function bind(m: T.Material, object: T.Object3D) {
    const surface = surfaces.get(m)
    const coverage = m.alphaToCoverage
    const blend = !coverage && (m.transparent || m.blending === T.CustomBlending)
    const moving = !blend && (surface?.previousPosition !== undefined ||
      (!coverage && object.matrixWorldAutoUpdate && !(m instanceof T.ShaderMaterial || m instanceof T.PointsMaterial || m instanceof T.SpriteMaterial)))
    const batch = moving && object instanceof T.BatchedMesh ? batchHistory(object) : undefined
    if (batch) batches.add(batch)
    const reactive = surface?.reactive ?? (coverage ? .04 : blend ? (m.depthWrite ? .5 : 1.8) : 0)
    const prepare = m.onBeforeCompile, cache = m.customProgramCacheKey
    const key = [cache.call(m), 'taau', coverage, moving, reactive, !!batch, surface?.previousPosition].join('|')
    m.customProgramCacheKey = () => key
    m.onBeforeCompile = function (shader, r) {
      prepare.call(this, shader, r)
      const out = 'layout(location=1) out highp vec4 taaData;\n'
      let header = out, lateCoverage = '', write = `taaData = vec4(0.,0.,-${reactive.toFixed(4)},gl_FragColor.a);`
      if (coverage) {
        shader.uniforms.taaPhase = phase
        header += 'uniform float taaPhase;\n'
        write = `taaData = vec4(0.,0.,0.,-${reactive.toFixed(4)});`
        // Alpha has its final coverage here. Reject misses before lighting
        // and wxIntegrate, including overlapping crown sprays.
        const test = `
          if (taaPhase >= 0.) {
            // Interleaved gradient noise with a low-discrepancy time shift.
            float rank = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))) + taaPhase);
            if (diffuseColor.a <= rank) discard;
            diffuseColor.a = 1.;
          }`
        const chunk = '#include <alphahash_fragment>'
        if (shader.fragmentShader.includes(chunk)) {
          shader.fragmentShader = shader.fragmentShader.replace(chunk, chunk + test)
        } else lateCoverage = test.replaceAll('diffuseColor.a', 'gl_FragColor.a')
        if (moving) {
          shader.uniforms.taaEye = { value: eye }
          shader.vertexShader = '#define TEMPORAL_COVERAGE\nuniform vec3 taaEye;\n' + shader.vertexShader
        }
      }
      if (moving) {
        shader.uniforms.taaPrior = { value: prior }
        shader.uniforms.taaTexel = { value: texel }
        shader.uniforms.taaJitter = { value: jitter }
        if (batch) shader.uniforms.taaBatch = { value: batch.texture }
        const varying = 'varying highp vec3 taaLast;\n'
        // The batching functions come from <batching_pars_vertex>, before main.
        const position = surface?.previousPosition ?? 'transformed'
        shader.vertexShader = varying + 'uniform highp mat4 taaPrior;\n' +
          shader.vertexShader.replace(/void\s+main\s*\(/, (batch ? batchShader : '') + 'void main(')
            .replace(/}\s*$/, `
              vec4 oldPosition = vec4(${position},1.);
              ${batch ? 'oldPosition = priorBatch() * oldPosition;' : ''}
              ${!surface?.previousPosition ? `
                #ifdef USE_INSTANCING
                  oldPosition = instanceMatrix * oldPosition;
                #endif` : ''}
              taaLast = (taaPrior * oldPosition).xyw;
            }`)
        header += varying + 'uniform vec2 taaTexel, taaJitter;\n'
        write = `
          vec2 uv = gl_FragCoord.xy * taaTexel + taaJitter;
          vec2 velocity = .5 * taaLast.xy / max(.001,taaLast.z) + .5 - uv;
          taaData = vec4(clamp(velocity,-2.,2.),max(0.,taaLast.z),${(coverage ? -reactive : reactive).toFixed(4)});`
      }
      // Wrap rather than append so early returns (e.g. submerged ground)
      // always initialise the auxiliary attachment.
      shader.fragmentShader = header + shader.fragmentShader.replace(/void\s+main\s*\(/, 'void taaShade(') +
        '\nvoid main() { taaShade(); ' + lateCoverage + write + ' }'
    }
    m.needsUpdate = true
    function restore() {
      m.removeEventListener('dispose', restore)
      bindings.delete(m)
      tracked.delete(m)
      if (batch) {
        batches.delete(batch)
        batch.texture.dispose()
      }
      m.onBeforeCompile = prepare
      m.customProgramCacheKey = cache
      m.needsUpdate = true
    }
    bindings.set(m, restore)
    m.addEventListener('dispose', restore)
    if (moving) tracked.add(m)
  }
  const tracked = new WeakSet<T.Material>()
  const own = attach = (m: T.Material, object: T.Object3D) => {
    if (!bindings.has(m)) bind(m, object)
  }
  function draw(c: T.Camera, scene: T.Scene, g: T.BufferGeometry, m: T.Material, o: T.Object3D, group: T.GeometryGroup) {
    if (c === camera) {
      own(m, o)
      if (tracked.has(m)) {
        let record = previous.get(o)
        if (!record) {
          record = { frame: -1, matrix: new T.Matrix4() }
          previous.set(o, record)
        }
        prior.multiplyMatrices(previousVP, record.frame === frame - 1 ? record.matrix : o.matrixWorld)
        record.frame = frame
        record.matrix.copy(o.matrixWorld)
        // r187 skips material uniform uploads between consecutive meshes
        // sharing paint (notably animal limbs). The same program is still bound.
        if (last === m) {
          const props = renderer.properties.get(m) as {
            currentProgram?: { getUniforms(): { setValue(gl: WebGLRenderingContext, name: string, value: T.Matrix4): void } }
          }
          props.currentProgram?.getUniforms().setValue(renderer.getContext(), 'taaPrior', prior)
        }
      }
    }
    if (c === camera && m.alphaToCoverage) {
      // Weather preserves the canvas alpha on these materials. The world
      // target instead needs to overwrite the motion attachment's mask.
      const blending = m.blending
      m.blending = T.NoBlending
      try {
        direct.call(renderer, c, scene, g, m, o, group)
      } finally {
        m.blending = blending
      }
    } else direct.call(renderer, c, scene, g, m, o, group)
    last = c === camera ? m : undefined
  }
  function begin(c: T.Camera, vp: T.Matrix4) {
    frame++
    previousVP.copy(vp)
    phase.value = (frame * .61803398875) % 1
    camera = c
    last = undefined
    direct = renderer.renderBufferDirect
    renderer.renderBufferDirect = draw
  }
  function end() {
    if (!camera) return
    renderer.renderBufferDirect = direct
    phase.value = -1
    camera = undefined
    for (const batch of batches) batch.save()
  }
  function dispose() {
    end()
    if (attach === own) attach = undefined
    for (const restore of bindings.values()) restore()
  }
  return { begin, end, dispose }
}
