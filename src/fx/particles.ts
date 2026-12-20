import * as T from 'three'
import { MeshBasicNodeMaterial, type NodeMaterial } from 'three/webgpu'
import {
  Fn,
  If,
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  cameraWorldMatrix,
  cos,
  dot,
  exp,
  float,
  fract,
  instanceIndex,
  length,
  max,
  min,
  normalize,
  positionLocal,
  select,
  sin,
  smoothstep,
  sqrt,
  texture as tslTexture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { noise } from '../land'

// A tile of curled, broken edges shared by dust, steam, spray and foam.
export function turbulence() {
  const size = 128
  const pixels = new Uint8Array(size * size)
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i / size,
        y = j / size
      let value = 0
      for (let n = 4; n <= 64; n *= 2) {
        const row = (v: number) => noise(x * n, v) * (1 - x) + noise((x - 1) * n, v) * x
        value += ((1 - y) * row(y * n) + y * row((y - 1) * n) - 0.5) * (4 / n) ** 0.65
      }
      pixels[j * size + i] = T.MathUtils.clamp(128 + 226 * value, 0, 255)
    }
  }
  const texture = new T.DataTexture(pixels, size, size, T.RedFormat)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.generateMipmaps = texture.needsUpdate = true
  return texture
}

export interface PoolMaterial extends NodeMaterial {
  userData: {
    now: { value: number }
    role?: 'particle' | 'ribbon'
    [key: string]: unknown
  }
}

// Only births cross the bus. Each instance keeps four vec4s, including
// its birth time and the local receiver height. The GPU retires old quads.
export function pool(parent: T.Object3D, count: number, material: PoolMaterial) {
  const geometry = new T.InstancedBufferGeometry()
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  const data = new T.InstancedInterleavedBuffer(new Float32Array(count * 16), 16)
  for (const [i, key] of ['birth', 'motion', 'tint', 'shape'].entries())
    geometry.setAttribute(key, new T.InterleavedBufferAttribute(data, 4, i * 4))
  const mesh = new T.Mesh(geometry, material)
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.raycast = () => {}
  parent.add(mesh)
  // Three clears updateRanges after upload. Reuse both halves of the
  // ring and retain all births if several simulation ticks precede a draw.
  const first = { start: 0, count: 0 },
    second = { start: 0, count: 0 }
  let cursor = 0,
    dirty = 0,
    expires = 0
  geometry.instanceCount = 0
  function add(
    at: T.Vector3,
    time: number,
    x: number,
    y: number,
    z: number,
    life: number,
    rgb: T.Color,
    opacity: number,
    width: number,
    growth: number,
    kind: number,
    ground: number,
  ) {
    const offset = cursor * 16
    const a = data.array
    at.toArray(a, offset)
    a[offset + 3] = time
    a[offset + 4] = x
    a[offset + 5] = y
    a[offset + 6] = z
    a[offset + 7] = life
    rgb.toArray(a, offset + 8)
    a[offset + 11] = opacity
    a[offset + 12] = width
    a[offset + 13] = growth
    a[offset + 14] = kind
    a[offset + 15] = ground
    cursor = (cursor + 1) % count
    dirty++
    expires = Math.max(expires, time + life)
  }
  function reset() {
    cursor = dirty = expires = geometry.instanceCount = 0
    data.clearUpdateRanges()
    mesh.visible = false
  }
  function update(time: number) {
    if (time >= expires) return reset()
    if (dirty) {
      geometry.instanceCount = Math.min(count, geometry.instanceCount + dirty)
      // WebGPU clears ranges when it consumes them. No upload callback
      // runs, and a skipped draw must retain both parts of a wrapped ring.
      const queued = data.updateRanges.length ? (first.count + second.count) / data.stride : 0
      const pending = Math.min(count, queued + dirty)
      const start = (cursor + count - pending) % count
      first.start = start * 16
      first.count = Math.min(pending, count - start) * 16
      second.count = pending * 16 - first.count
      data.clearUpdateRanges()
      data.updateRanges.push(first)
      if (second.count) data.updateRanges.push(second)
      data.needsUpdate = true
      dirty = 0
    }
    material.userData.now.value = time
    mesh.visible = true
  }
  function dispose() {
    mesh.removeFromParent()
    geometry.dispose()
    material.dispose()
  }
  return { add, update, reset, dispose, mesh }
}

// Negative kinds share the wind drag and soft edges of vapor.
export const exhaust = -3,
  sprayMist = -2,
  washDust = -1,
  vapor = 0,
  chip = 1,
  drop = 2

export function particles(parent: T.Object3D, count: number, field: T.Texture) {
  const uNow = uniform(0)

  const vColor = varying(vec4(0), 'vPartColor')
  const vUvFx = varying(vec2(0), 'vPartUvFx')
  const vSampleAt = varying(vec2(0), 'vPartSampleAt')
  const vKind = varying(float(0), 'vPartKind')
  const vClearance = varying(float(1), 'vPartClear')

  const material = new MeshBasicNodeMaterial({
    fog: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    // Each particle is one flat billboard, with no separate back layer.
    forceSinglePass: true,
  }) as unknown as PoolMaterial
  material.userData = { now: uNow, role: 'particle' }

  material.positionNode = Fn(() => {
    const birth = attribute('birth', 'vec4')
    const motion = attribute('motion', 'vec4')
    const tint = attribute('tint', 'vec4')
    const shape = attribute('shape', 'vec4')

    const t = max(float(0), uNow.sub(birth.w))
    const age = t.div(max(float(0.0001), motion.w))
    const kind = shape.z
    const isMist = kind.lessThan(0.5)
    const seed = fract(float(instanceIndex).mul(0.618034))

    const travel = select(isMist, float(1).sub(exp(t.negate())), t)
    const p = birth.xyz.add(motion.xyz.mul(travel)).toVar()

    If(isMist.not(), () => {
      p.y.subAssign(t.mul(t).mul(4.905))
    })

    // Slipstream roll for propwash dust
    If(abs(kind.sub(washDust)).lessThan(0.5), () => {
      const horizLenSq = max(float(0.01), dot(motion.xz, motion.xz))
      const across = vec2(motion.z, motion.x.negate()).div(sqrt(horizLenSq))
      const spin = seed.mul(6.283).add(float(7).mul(float(1).sub(exp(t.mul(-1.6)))))
      const radius = min(float(0.72), length(motion.xz).mul(0.052)).mul(age).mul(float(4).sub(age.mul(4)))
      p.x.addAssign(across.x.mul(radius).mul(sin(spin)))
      p.z.addAssign(across.y.mul(radius).mul(sin(spin)))
      p.y.addAssign(radius.mul(float(0.58).add(cos(spin).mul(0.58))))
    })
      .ElseIf(abs(kind.sub(exhaust)).lessThan(0.5), () => {
        p.y.addAssign(t.mul(t).mul(0.53))
      })
      .ElseIf(abs(kind.sub(sprayMist)).lessThan(0.5), () => {
        p.y.subAssign(t.mul(t).mul(1.85))
      })

    const size = shape.x.add(shape.y.mul(sqrt(max(float(0), age))))
    const mvPos = cameraViewMatrix.mul(vec4(p, 1.0))

    // World-space camera right and up basis vectors
    const camRight = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz
    const camUp = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz

    const delta = positionLocal.xy.mul(size).toVar()
    If(kind.greaterThan(1.5), () => {
      const vel = motion.xyz.sub(vec3(0, t.mul(9.81), 0))
      const vx = dot(camRight, vel)
      const vy = dot(camUp, vel)
      const v2 = vec2(vx, vy)
      const vLenSq = dot(v2, v2)
      const along = select(vLenSq.greaterThan(0.000001), normalize(v2), vec2(0, 1))
      delta.assign(
        vec2(along.y, along.x.negate())
          .mul(positionLocal.x)
          .mul(size)
          .add(along.mul(positionLocal.y).mul(size.add(sqrt(vLenSq).mul(0.0045)))),
      )
    })

    // Collapse expired instances to a degenerate zero-area quad so GPU rasterizer culls them
    const alive = age.lessThan(1.0)
    const worldPos = select(alive, p.add(camRight.mul(delta.x)).add(camUp.mul(delta.y)), birth.xyz)

    vUvFx.assign(positionLocal.xy)
    const ang = seed.mul(6.283).add(seed.sub(0.5).mul(age).mul(2.0))
    const ca = cos(ang)
    const sa = sin(ang)
    const rotUv = vec2(ca.mul(positionLocal.x).sub(sa.mul(positionLocal.y)), sa.mul(positionLocal.x).add(ca.mul(positionLocal.y)))
    vSampleAt.assign(vec2(seed, seed.mul(7.0)).add(rotUv.mul(0.32)))

    // Soft ground/water plane clearance
    const ray = worldPos.sub(cameraPosition)
    const rayLen = length(ray)
    const height = worldPos.y.sub(shape.w)
    const depthGap = height.mul(rayLen).div(max(float(0.0001), max(rayLen.mul(0.25), abs(ray.y))))
    vClearance.assign(depthGap.div(max(float(0.015), size.mul(0.58))))
    vKind.assign(kind)

    const fade = float(1).sub(smoothstep(0.28, 1.0, age)).mul(smoothstep(0.06, 0.24, mvPos.z.negate())).toVar()
    If(isMist, () => {
      fade.mulAssign(smoothstep(0.0, 0.021, age))
    })
    If(abs(kind.sub(exhaust)).lessThan(0.5), () => {
      fade.mulAssign(float(1).sub(smoothstep(0.08, 0.81, age)))
    })
    vColor.assign(vec4(tint.rgb, select(alive, tint.a.mul(fade), float(0))))

    return worldPos
  })()

  material.colorNode = vColor.rgb
  material.opacityNode = Fn(() => {
    const d = dot(vUvFx, vUvFx)
    const a = smoothstep(0.0, 1.0, vClearance).toVar()
    If(vKind.lessThan(0.5), () => {
      const f = tslTexture(field, vSampleAt).r
      If(abs(vKind.sub(sprayMist)).lessThan(0.5), () => {
        a.mulAssign(float(1).sub(smoothstep(0.05, 0.94, d)).mul(smoothstep(0.24, 0.84, f)))
      })
        .ElseIf(abs(vKind.sub(exhaust)).lessThan(0.5), () => {
          a.mulAssign(float(1).sub(smoothstep(0.06, float(0.54).add(f.mul(0.42)), d.add(float(0.5).sub(f).mul(0.29)))))
        })
        .Else(() => {
          a.mulAssign(float(1).sub(smoothstep(0.0, float(0.56).add(f.mul(0.44)), d)).mul(float(0.18).add(f.mul(1.14))))
        })
    }).Else(() => {
      a.mulAssign(float(1).sub(smoothstep(0.4, 1.0, d)))
    })
    return vColor.a.mul(a)
  })()

  return pool(parent, count, material)
}
