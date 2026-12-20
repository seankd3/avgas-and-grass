import * as T from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  float,
  Fn,
  length,
  max,
  mix,
  modelWorldMatrix,
  normalize,
  positionLocal,
  positionWorld,
  sign,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { altitude, feeder, headwaters, smooth, type Source } from '../../land'
import { sunlight } from '../weather'

const gravity = 9.8
const crest = 48
const reach = 77

export function fallForm(source: Source) {
  const rope = source.kind === 'falls'
  const height = source.rise + 3
  const seconds = Math.sqrt((2 * height) / gravity)
  return {
    rope,
    lip: rope ? 6 : source.radius * 0.17,
    speed: reach / seconds,
    height,
    seconds,
    seed: (Math.abs(source.x * 0.000731 + source.z * 0.000413) % 1) * 0.83,
  }
}

export function cascadeGeometry(source: Source) {
  const form = fallForm(source)
  const positions: number[] = []
  const uvArr: number[] = []
  const span: number[] = []
  const curtain: number[] = []
  const indices: number[] = []
  const lip = source.z - source.radius
  const columns = 18
  const ribs = Array.from({ length: columns + 1 }, (_, j) => {
    const gap = Math.min(Math.abs(j - (4 + form.seed)), Math.abs(j - (11 - 2 * form.seed)), Math.abs(j - 15))
    return form.rope ? 1 : smooth(0.35, 1.65, gap)
  })
  function row(z: number, half: number, y: (bed: number) => number, distance: number, wave: number) {
    const start = positions.length / 3
    const center = feeder(source, lip - z)
    const split = smooth(-12, 1, distance) * (1 - 0.45 * smooth(0.75, 1, wave))
    for (let j = 0; j <= columns; j++) {
      const u = j / columns
      const drift = Math.sin(8 * wave + form.seed * 17 + 3 * u)
      const x = center + half * (2 * u - 1 + 0.09 * wave * drift)
      const v = z + Math.sin(u * 17 + source.z) * 3.1 * wave
      positions.push(x, y(altitude(x, v)), v)
      uvArr.push(u, distance)
      span.push(half)
      curtain.push(1 - split * (1 - ribs[j]), wave)
      if (start && j) {
        const a = start + j - 1
        const b = a - columns - 1
        indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }
  const stream = (bed: number) => bed + 1.45
  for (let i = 0; i <= 64; i++) {
    const t = i / 64
    const above = crest + 342 * (1 - t)
    const half = form.rope
      ? 5.5 + 4.5 * smooth(0.55, 0.82, t) * smooth(0.99, 0.84, t) + 0.5 * smooth(0.86, 1, t)
      : 3.45 + (form.lip - 3.45) * t ** 5
    row(lip - above, half, stream, -(above - crest), 0)
  }
  for (let i = 1; i <= 44; i++) {
    const t = i / 44
    const drop = form.height * t * t
    const half = form.rope
      ? form.lip * (0.78 + 0.22 * Math.exp(-drop / 8)) + 0.12 * drop
      : form.lip * (1 + 0.1 * t + 0.3 * t ** 4)
    row(lip - crest + t * reach, half, (bed) => Math.max(bed + 0.65, form.height - drop), drop, t)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvArr, 2))
  geometry.setAttribute('span', new T.Float32BufferAttribute(span, 1))
  geometry.setAttribute('curtain', new T.Float32BufferAttribute(curtain, 2))
  geometry.setIndex(indices)
  return geometry
}

export function cascades(scene: T.Scene, field: T.Texture, timeRef: { value: number }) {
  const sun = scene.children.find((o) => o instanceof T.DirectionalLight) as T.DirectionalLight | undefined
  const sky = scene.children.find((o) => o instanceof T.HemisphereLight) as T.HemisphereLight | undefined

  const uTime = uniform(0)
  const uSun = uniform(sunlight)
  const uDirect = uniform(new T.Color(1, 1, 1))
  const uSkyLight = uniform(new T.Color(0.5, 0.6, 0.7))
  const uGroundLight = uniform(new T.Color(0.3, 0.25, 0.2))
  const fieldTex = texture(field)

  function syncLight() {
    uTime.value = timeRef.value
    if (sun) uDirect.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI)
    if (!sky) return
    uSkyLight.value.copy(sky.color).multiplyScalar(sky.intensity / Math.PI)
    uGroundLight.value.copy(sky.groundColor).multiplyScalar(sky.intensity / Math.PI)
  }
  syncLight()

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gorge = (y: any) => mix(float(0.42), float(1), smoothstep(float(0), float(110), y))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ambient = (up: any, y: any) =>
    mix(uGroundLight.rgb, uSkyLight.rgb, float(0.5).add(up.mul(0.5))).mul(gorge(y)).mul(1.3)

  // Cylindrical billboard impact mist material
  const vMistPlume = varying(vec2(0), 'vMistPlume')
  const vMistWorld = varying(vec3(0), 'vMistWorld')
  const mist = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
  })
  mist.vertexNode = Fn(() => {
    vMistPlume.assign(uv())
    const centre = modelWorldMatrix.mul(vec4(0, 0, 0, 1)).xyz
    const eye = cameraPosition.xz.sub(centre.xz)
    const right = normalize(vec2(eye.y, eye.x.negate()).add(1e-4))
    const world = centre.add(vec3(right.x.mul(positionLocal.x), positionLocal.y, right.y.mul(positionLocal.x)))
    vMistWorld.assign(world)
    return cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(world, float(1))))
  })()
  mist.colorNode = Fn(() => {
    return vec3(0.8).mul(uDirect.mul(float(0.25).add(uSun.y.mul(0.35))).mul(gorge(vMistWorld.y)).add(ambient(float(0.6), vMistWorld.y)))
  })()
  mist.opacityNode = Fn(() => {
    const p = vec2(vMistPlume.x.mul(2).sub(1), vMistPlume.y.mul(1.2))
    const eddy = fieldTex.sample(vMistPlume.mul(vec2(1.21, 0.61)).sub(vec2(0.023, 0.056).mul(uTime))).b
    const foam = fieldTex.sample(vMistPlume.mul(vec2(3, 1)).add(vec2(0.041, -0.132).mul(uTime))).b
    const cloud = float(1).sub(smoothstep(float(0.08), float(1), length(p).add(eddy.sub(0.5).mul(0.64))))
    const splash = float(1).sub(smoothstep(float(0.06), float(0.86), length(p.mul(vec2(0.94, 2.8))).add(foam.sub(0.5).mul(0.35))))
    const rim = smoothstep(float(0), float(0.12), vMistPlume.y)
      .mul(float(1).sub(smoothstep(float(0.5), float(0.92), vMistPlume.y)))
      .mul(float(1).sub(smoothstep(float(0.72), float(0.97), abs(p.x))))
    return rim.mul(cloud.mul(0.72).mul(float(0.42).add(foam.mul(0.58))).add(splash.mul(0.36)))
  })()

  // All four falls use the same shader. Read the lip and flow from this
  // draw's mesh, so turning toward a different valley needs no new graph.
  function curtainMaterial() {
    const uForm = uniform(new T.Vector4()).onObjectUpdate(({ object }) => object!.userData.cascadeForm)

    const vAlong = varying(vec2(0), 'vCasAlong')
    const vVeil = varying(vec2(0), 'vCasVeil')
    const vWidth = varying(float(0), 'vCasWidth')
    const vWorld = varying(vec3(0), 'vCasWorld')

    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: T.DoubleSide,
      forceSinglePass: true,
      fog: true,
    })

    material.positionNode = Fn(() => {
      vAlong.assign(uv())
      vVeil.assign(attribute('curtain', 'vec2'))
      vWidth.assign(attribute('span', 'float'))
      vWorld.assign(positionWorld)
      return positionLocal
    })()

    const evalCascade = Fn(() => {
      const rope = uForm.x
      const lip = uForm.y
      const seed = uForm.z
      const v0 = uForm.w
      const d = vAlong.y
      const side = abs(vAlong.x.mul(2).sub(1))
      const across = vAlong.x.mul(2).sub(1).mul(vWidth)
      const tau = d.lessThan(float(0)).select(
        d.div(mix(float(1.3), v0, smoothstep(float(-40), float(0), d))),
        sqrt(max(float(0), d.mul(2 / gravity))),
      )
      const phase = uTime.sub(tau)
      const fall = vVeil.y
      const air = smoothstep(float(0), float(6), d)
      const lane = mix(across, vAlong.x.mul(2).sub(1).mul(lip), air)
      const profile = fieldTex.sample(vec2(lane.div(86).add(seed), phase.mul(0.026))).b
      const streak = fieldTex.sample(vec2(lane.div(39).add(seed), phase.mul(0.105))).b
      const grain = fieldTex.sample(vec2(lane.div(13).sub(seed), phase.mul(0.44))).b

      const frays = smoothstep(float(14), float(80), d)
      const core = lip.mul(float(0.78).add(exp(max(d, float(0)).negate().div(8)).mul(0.22))).mul(float(1).add(frays.mul(0.5)))
      const rod = float(1)
        .sub(smoothstep(core.mul(0.55), core.mul(1.2), abs(across).add(streak.sub(0.5).mul(1.6).mul(frays).mul(core))))
        .mul(float(1).sub(frays.mul(0.6).mul(smoothstep(float(0.48), float(0.66), grain))))
      const veil = frays.mul(smoothstep(float(0.42), float(0.58), profile.add(streak.sub(0.5).mul(0.5)))).mul(float(1).sub(smoothstep(float(0.55), float(1), side)))
      const ropeBody = d.lessThan(float(0)).select(float(1).sub(smoothstep(float(0.7), float(1), side)), max(rod, veil.mul(0.9)))
      const threads = smoothstep(float(0.32), float(0.65), profile.mul(0.55).add(streak.mul(0.45)).add(grain.sub(0.5).mul(0.28)))
      const ribsVal = smoothstep(float(0.08), float(0.91), vVeil.x.add(streak.sub(0.5).mul(0.36)))
      const streams = ribsVal.mul(mix(float(1), float(0.28).add(threads.mul(0.72)), air))
      const fray = fall.mul(float(0.11).add(streak.sub(0.5).mul(0.44)).add(grain.sub(0.5).mul(0.27)))
      const vEdge = float(1).sub(smoothstep(float(0.56), float(1), side.add(max(float(0), fray))))
      const body = mix(streams, ropeBody, rope).mul(vEdge)

      const quick = smoothstep(float(-34), float(0), d)
      const stir = mix(smoothstep(float(0.6), float(0.76), grain).mul(0.3), smoothstep(float(0.42), float(0.7), grain.add(streak.sub(0.5).mul(0.5))), quick)
      const white = max(
        mix(stir, clamp(float(0.55).add(streak.sub(0.5).mul(0.9)).add(grain.sub(0.5).mul(0.7)), float(0), float(1)), air)
          .mul(mix(float(1), float(0.3), smoothstep(float(-6), float(0), d).mul(float(1).sub(air)))),
        rope.mul(air).mul(max(rod.mul(0.75), veil.mul(0.7))),
      )
      const albedo = mix(vec3(0.05, 0.1, 0.11), vec3(0.64, 0.68, 0.69), white)
      const nRaw = normalize(cross(dFdx(vWorld), dFdy(vWorld)))
      const n = nRaw.mul(sign(dot(nRaw, cameraPosition.sub(vWorld)).add(1e-6)))
      const facing = mix(max(dot(n, uSun), float(0)), float(0.3).add(abs(dot(n, uSun)).mul(0.7)), white)
      const lit = albedo.mul(uDirect.mul(facing).mul(mix(float(0.6), float(1), gorge(vWorld.y))).add(ambient(n.y, vWorld.y))).add(uSkyLight.mul(float(0.15).mul(float(1).sub(white))))
      const thickness = mix(float(0.86), float(0.47).add(white.mul(0.44)).mul(float(1).sub(fall.mul(0.37))), air)
      const alpha = body.mul(thickness).mul(smoothstep(float(-342), float(-305), d)).mul(float(1).sub(smoothstep(float(0.87), float(1), fall)))
      return vec4(lit, alpha)
    })

    const res = evalCascade().toVar('casOut')
    material.colorNode = res.rgb
    material.opacityNode = res.a
    return material
  }

  const curtain = curtainMaterial()
  for (const source of headwaters) {
    if (!source.rise) continue
    const form = fallForm(source)
    const mesh = new T.Mesh(cascadeGeometry(source), curtain)
    mesh.userData.cascadeForm = new T.Vector4(+form.rope, form.lip, form.seed, form.speed)
    mesh.renderOrder = 4
    mesh.onBeforeRender = syncLight
    scene.add(mesh)

    const r = form.rope ? 0.42 * source.rise : 2.65 * form.lip
    const spray = new T.Mesh(new T.PlaneGeometry(2 * r, r * 0.66), mist)
    spray.position.set(source.x, r * 0.33 - 0.5, source.z - source.radius - crest + reach + 6)
    spray.renderOrder = 5
    spray.onBeforeRender = syncLight
    scene.add(spray)
  }
}
