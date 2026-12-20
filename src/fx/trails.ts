import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  Fn,
  If,
  abs,
  attribute,
  cameraPosition,
  cos,
  cross,
  dot,
  exp,
  float,
  length,
  max,
  normalize,
  positionLocal,
  select,
  sin,
  smoothstep,
  texture as tslTexture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { pool, type PoolMaterial } from './particles'
import { clamp, localPoint, random, smooth, type Strip } from '../land'
import { wakeAngle } from './stream'

const track = 0,
  wake = 1,
  vortex = 2,
  puddle = 3,
  ripple = 4,
  skate = 5
const rubber = new T.Color(0x241d16),
  packed = new T.Color(0x75899b),
  scratch = new T.Color(0xdce9ef)
const foam = new T.Color(0xd0edf0),
  cloud = new T.Color(0xf2f6fa),
  poolColor = new T.Color(0x465969)
export type Tread = 'soil' | 'snow' | 'ice'

function ribbons(scene: T.Scene, field: T.Texture, capacity: number) {
  const uNow = uniform(0)
  const uFoam = uniform(foam)

  const vColor = varying(vec4(0), 'vRibColor')
  const vUvFx = varying(vec2(0), 'vRibUvFx')
  const vGroundUV = varying(vec2(0), 'vRibGroundUV')
  const vSheen = varying(float(0), 'vRibSheen')
  const vKind = varying(float(0), 'vRibKind')

  const material = new MeshBasicNodeMaterial({
    fog: true,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }) as unknown as PoolMaterial
  material.userData = { now: uNow, role: 'ribbon', foam: uFoam }

  material.positionNode = Fn(() => {
    const birth = attribute('birth', 'vec4')
    const motion = attribute('motion', 'vec4')
    const tint = attribute('tint', 'vec4')
    const shape = attribute('shape', 'vec4')

    const t = max(float(0), uNow.sub(birth.w))
    const f = t.div(max(float(0.0001), motion.w))
    const alive = f.lessThan(1.0)
    const axis = motion.xyz
    const kind = shape.z
    const along = positionLocal.y.mul(0.5).add(0.5)

    const isWaterMark = abs(kind.sub(1.0)).lessThan(0.5).or(abs(kind.sub(4.0)).lessThan(0.5))
    const colRgb = select(isWaterMark, uFoam.rgb, tint.rgb)
    const sheenVal = select(isWaterMark, tint.b, float(0))
    const fadeStart = select(kind.lessThan(0.5).or(kind.greaterThan(4.5)), float(0.68), float(0.04))
    const colAlpha = tint.a.mul(float(1).sub(smoothstep(fadeStart, 1.0, f))).toVar()

    const p = birth.xyz.add(axis.mul(along)).toVar()
    const horizSq = dot(axis.xz, axis.xz)
    const side = select(horizSq.greaterThan(0.000001), normalize(vec3(axis.z.negate(), 0, axis.x)), vec3(1, 0, 0)).toVar()
    const width = shape.x.toVar()

    If(abs(kind.sub(4.0)).lessThan(0.5), () => {
      // Expanding flat ripple ring slowing exponentially
      const radius = shape.x.add(shape.y.mul(float(1).sub(exp(t.mul(-0.7)))).div(0.7))
      p.assign(birth.xyz.add(vec3(positionLocal.x, 0, positionLocal.y).mul(radius)))
      p.x.addAssign(tint.r.mul(t))
      p.z.addAssign(tint.g.mul(t))
    }).Else(() => {
      If(abs(kind.sub(1.0)).lessThan(0.5), () => {
        const age = t.add(float(1).sub(along).mul(shape.w))
        const spread = float(1).sub(exp(age.mul(-0.6))).div(0.6)
        p.addAssign(side.mul(shape.y).mul(spread))
        p.x.addAssign(tint.r.mul(age))
        p.z.addAssign(tint.g.mul(age))
        width.addAssign(spread.mul(float(0.32).add(abs(shape.y).mul(0.08))))
        colAlpha.mulAssign(float(1).sub(spread.mul(0.25)))
      }).ElseIf(abs(kind.sub(2.0)).lessThan(0.5), () => {
        const age = t.add(float(1).sub(along).mul(shape.w))
        const spin = age.mul(10.0).add(p.z.mul(1.4)).add(p.x.mul(0.7))
        p.addAssign(side.mul(shape.y).mul(age).mul(float(0.4).add(sin(spin).mul(0.15))))
        p.y.addAssign(age.mul(cos(spin).mul(0.12).sub(0.52)))
        const face = cross(axis, cameraPosition.sub(p))
        If(dot(face, face).greaterThan(0.000001), () => {
          side.assign(normalize(face))
        })
        width.addAssign(age.mul(0.23))
      })
      p.addAssign(side.mul(positionLocal.x).mul(width))
    })

    vGroundUV.assign(p.xz)
    vUvFx.assign(positionLocal.xy)
    vSheen.assign(sheenVal)
    vKind.assign(kind)
    vColor.assign(vec4(colRgb, select(alive, colAlpha, float(0))))

    return select(alive, p, birth.xyz)
  })()

  material.colorNode = vColor.rgb
  material.opacityNode = Fn(() => {
    const grit = tslTexture(field, vGroundUV.mul(0.93)).r
    const lateral = abs(vUvFx.x)
    const a = float(1).sub(smoothstep(0.53, 1.0, lateral)).toVar()

    If(vKind.lessThan(0.5), () => {
      a.mulAssign(float(0.45).add(grit.mul(0.87)).mul(float(0.75).add(smoothstep(0.34, 0.62, lateral).mul(0.25))))
    })
      .ElseIf(abs(vKind.sub(1.0)).lessThan(0.5), () => {
        const bubbles = tslTexture(field, vGroundUV.mul(0.23)).r
        const ridge = lateral.add(bubbles.sub(0.5).mul(0.54))
        const crest = float(1).sub(smoothstep(0.04, 0.31, abs(ridge.sub(0.37))))
        const froth = smoothstep(0.33, 0.72, bubbles.mul(0.63).add(grit.mul(0.53)))
        a.assign(float(1).sub(smoothstep(0.52, 1.0, lateral)).mul(float(0.14).add(froth.mul(0.86))).mul(float(0.58).add(crest.mul(0.42))))
      })
      .ElseIf(abs(vKind.sub(2.0)).lessThan(0.5), () => {
        a.assign(float(1).sub(smoothstep(0.0, 1.0, lateral)).mul(float(0.64).add(grit.mul(0.65))))
      })
      .ElseIf(abs(vKind.sub(4.0)).lessThan(0.5), () => {
        const r = length(vUvFx)
        const bubbles = tslTexture(field, vGroundUV.mul(0.31)).r
        const crest = float(1).sub(
          smoothstep(0.0, float(0.07).add(bubbles.mul(0.08)), abs(r.sub(0.84).add(bubbles.sub(0.5).mul(0.1)))),
        )
        const chop = vSheen.mul(float(1).sub(smoothstep(0.45, 0.86, r))).mul(smoothstep(0.42, 0.78, grit))
        a.assign(crest.mul(float(0.5).add(grit.mul(0.6))).add(chop.mul(0.45)).mul(float(1).sub(smoothstep(0.94, 1.0, r))))
      })
      .ElseIf(abs(vKind.sub(5.0)).lessThan(0.5), () => {
        a.mulAssign(float(0.45).add(smoothstep(0.28, 0.74, lateral).mul(0.55)).mul(float(0.78).add(grit.mul(0.36))))
      })
      .Else(() => {
        a.assign(float(1).sub(smoothstep(0.59, 0.91, dot(vUvFx, vUvFx).add(grit.sub(0.5).mul(0.48)))))
      })

    return vColor.a.mul(a)
  })()

  return pool(scene, capacity, material)
}

// Two separate lifetimes so high-rate spray cannot erase a tire print.
// Slots 0-1 are tyre prints or Kelvin wake arms, 2-3 wingtip vortices,
// 4-5 the whitewater track each tyre leaves on water.
export function trails(scene: T.Scene, field: T.Texture) {
  const tires = ribbons(scene, field, 1536),
    air = ribbons(scene, field, 1024)
  const last = Array.from({ length: 6 }, () => ({ pt: new T.Vector3(), kind: -1, time: 0 }))
  const delta = new T.Vector3()
  const carry = new T.Color()
  function segment(
    i: number,
    mode: number,
    point: T.Vector3,
    time: number,
    width: number,
    alpha: number,
    shade: T.Color,
    life: number,
    step = 0.14,
    lateral = i % 2 ? 1 : -1,
  ) {
    const prev = last[i]
    delta.subVectors(point, prev.pt)
    const length = delta.length()
    if (!(length < Infinity) || !Number.isFinite(time)) return breakTrail(i)
    const ground = mode === track || mode === skate
    if (prev.kind === mode && length < 8 && time - prev.time < 0.5) {
      if (length < (ground ? 0.48 : step)) return
      const buffer = ground ? tires : air
      buffer.add(
        prev.pt,
        time,
        delta.x,
        delta.y,
        delta.z,
        life,
        shade,
        alpha,
        width,
        lateral,
        mode,
        time - prev.time,
      )
    }
    prev.kind = mode
    prev.pt.copy(point)
    prev.time = time
  }
  // A tyre that leaves the water ends both of its wake ribbons.
  function breakTrail(i: number) {
    last[i].kind = -1
    if (i < 2) last[i + 4].kind = -1
  }
  function reset() {
    tires.reset()
    air.reset()
    last.forEach((_, i) => breakTrail(i))
  }
  return {
    breakTrail,
    reset,
    tire(i: number, point: T.Vector3, time: number, width: number, skid: number, tread: Tread = 'soil') {
      last[i + 4].kind = -1
      if (tread === 'ice') segment(i, skate, point, time, width * 0.55, 0.36 + 0.42 * skid, scratch, 86)
      else segment(i, track, point, time, width, 0.28 + 0.47 * skid, tread === 'snow' ? packed : rubber, 86)
    },
    // One spreading Kelvin arm outboard of each tyre and a narrower
    // whitewater track behind it, both drifting with the current.
    wake(i: number, point: T.Vector3, time: number, speed: number, depth: number, flowX: number, flowZ: number) {
      const pace = clamp(speed / 24)
      const body = 0.35 + 0.65 * smooth(0.01, 0.4, depth)
      const run = speed * Math.min(1.2, Math.tan(wakeAngle(speed, depth)))
      const step = 0.2 + 0.03 * Math.min(40, speed)
      carry.setRGB(flowX, flowZ, 0, T.LinearSRGBColorSpace)
      const sign = i % 2 ? 1 : -1
      segment(i, wake, point, time, 0.13 + 0.22 * pace, (0.2 + 0.6 * pace) * body, carry, 3.2, step, sign * run)
      segment(i + 4, wake, point, time, 0.09 + 0.12 * pace, (0.3 + 0.5 * pace) * body, carry, 5.5, step, 0)
    },
    ripple(point: T.Vector3, time: number, radius: number, growth: number, life: number, alpha: number, flowX: number, flowZ: number, chop: number) {
      carry.setRGB(flowX, flowZ, chop, T.LinearSRGBColorSpace)
      air.add(point, time, 0, 0, 0, life, carry, alpha, radius, growth, ripple, 0)
    },
    tip(i: number, point: T.Vector3, time: number, strength: number) {
      segment(i + 2, vortex, point, time, 0.065, 0.48 * strength, cloud, 1.05)
    },
    update(time: number) {
      tires.update(time)
      air.update(time)
    },
    dispose() {
      tires.dispose()
      air.dispose()
    },
  }
}

// The terrain's bog shading is GPU-only. Use one world-locked set of
// shallow depressions for both standing rainwater and tire splash tests.
export function puddles(scene: T.Scene, field: T.Texture) {
  const pools = ribbons(scene, field, 32)
  const points: T.Vector3[] = []
  let strip: Strip | undefined,
    amount = 0
  function update(next: Strip | undefined, wet: number) {
    const level = Math.round(clamp((wet - 0.18) * 1.5) * 16) / 16
    if (next === strip && level === amount) return
    strip = next
    amount = level
    points.length = 0
    pools.reset()
    if (!next || !amount || next.surface === 'ice' || next.surface === 'grass') return
    const rng = random(next.z)
    for (let i = 0; i < 28; i++) {
      const { x, z } = localPoint(next, (rng() - 0.5) * (next.width - 4), (rng() - 0.5) * (next.length - 6))
      const point = new T.Vector3(x, next.y + 0.007, z)
      points.push(point)
      const start = point.clone().addScaledVector(new T.Vector3(next.sin, 0, -next.cos), 2.3 * amount)
      pools.add(
        start,
        0,
        -4.6 * amount * next.sin,
        0,
        4.6 * amount * next.cos,
        1,
        poolColor,
        0.72,
        1.24 * amount,
        0,
        puddle,
        0,
      )
    }
    pools.update(0)
  }
  function touches(p: T.Vector3) {
    if (!strip) return false
    const { sin, cos } = strip
    for (const q of points) {
      const x = p.x - q.x,
        z = p.z - q.z
      if (((x * cos + z * sin) / 1.24) ** 2 + ((z * cos - x * sin) / 2.3) ** 2 < 0.71 * amount ** 2)
        return true
    }
    return false
  }
  return { update, touches, dispose: pools.dispose }
}
