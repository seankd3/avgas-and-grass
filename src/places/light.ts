import * as T from 'three'
import type { MeshStandardNodeMaterial } from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  Fn,
  fract,
  If,
  length,
  max,
  min,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  reflect,
  round,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl'
import { random, smooth, strips } from '../land'
import { getSceneWeather } from '../tsl/atmosphere'
import { hangarBay, pendants } from './hangar'
import { finish as f } from './materials'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FloatNode = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec2Node = any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vec3Node = any

// Periodic weathering patina texture: broad damp patches, vertical streaks, and paint chips.
export function patina() {
  const n = 128
  const rng = random(6821)
  const data = new Uint8Array(n * n * 4)
  for (let channel = 0; channel < 4; channel++) {
    const field = new Float32Array(n * n)
    for (let pitch = 4; pitch <= n; pitch *= 2) {
      const w = channel === 1 ? Math.min(n, pitch * 4) : pitch
      const h = channel === 1 ? pitch / 4 : pitch
      const cells = Float32Array.from({ length: w * h }, rng)
      const at = (x: number, y: number) => cells[(x % w) + (y % h) * w] - 0.5
      const weight = (4 / pitch) ** (channel === 2 ? 0 : 0.59)
      for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
          const x = (i * w) / n
          const y = (j * h) / n
          const a = Math.floor(x)
          const b = Math.floor(y)
          const u = x - a
          const v = y - b
          field[j * n + i] +=
            weight *
            ((1 - v) * ((1 - u) * at(a, b) + u * at(a + 1, b)) +
              v * ((1 - u) * at(a, b + 1) + u * at(a + 1, b + 1)))
        }
      }
    }
    for (let i = 0; i < n * n; i++) {
      data[4 * i + channel] = T.MathUtils.clamp(128 + field[i] * (channel === 2 ? 80 : 151), 0, 255)
    }
  }
  const map = new T.DataTexture(data, n, n)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

/**
 * Pure TSL Settlement Weathering, Interior Parallax Windows, Chrome/Lenses,
 * and Spruce Creek Hangar Bay Sunbeam Shafts & Pendant Illumination.
 */
export function lighting(
  scene: T.Scene,
  material: MeshStandardNodeMaterial,
  trim: MeshStandardNodeMaterial,
  field: T.Texture,
) {
  const dark = { value: 0 }
  const uAfterDark = uniform(0)
  const uSkyTint = uniform(new T.Color(0.48, 0.65, 0.86))
  const uSunColor = uniform(new T.Color(1, 0.9, 0.75))
  const uSunDir = uniform(new T.Vector3(0, 1, 0))
  const base = strips[0]
  const uBayOrigin = uniform(new T.Vector3(base.x + hangarBay.x, base.y, base.z + hangarBay.z))
  const wearTex = texture(field)
  const wx = getSceneWeather(scene)

  const sunLight = scene.children.find((o): o is T.DirectionalLight => o instanceof T.DirectionalLight)
  const hemiLight = scene.children.find((o): o is T.HemisphereLight => o instanceof T.HemisphereLight)

  // Hangar bay volumetric sunbeam & pendant helpers (emitted as reusable WGSL fns, never unrolled inline)
  const shaft = Fn(([start, end, extent, distanceM]: [Vec3Node, Vec3Node, Vec3Node, FloatNode]) => {
    const d = end.sub(start)
    const safeD = vec3(
      abs(d.x).lessThan(float(1e-6)).select(float(1e-6), d.x),
      abs(d.y).lessThan(float(1e-6)).select(float(1e-6), d.y),
      abs(d.z).lessThan(float(1e-6)).select(float(1e-6), d.z),
    )
    const inv = vec3(1).div(safeD)
    const a = vec3(extent.negate().sub(start).mul(inv))
    const b = vec3(extent.sub(start).mul(inv))
    const lo = min(a, b)
    const hi = max(a, b)
    return distanceM.mul(max(float(0), min(float(1), min(hi.x, min(hi.y, hi.z))).sub(max(float(0), max(lo.x, max(lo.y, lo.z))))))
  }).setLayout({
    name: 'ggHangarShaft',
    type: 'float',
    inputs: [
      { name: 'start', type: 'vec3' },
      { name: 'end', type: 'vec3' },
      { name: 'extent', type: 'vec3' },
      { name: 'distanceM', type: 'float' },
    ],
  })

  const pendantGlow = Fn(([eye, sight, lampXZ]: [Vec3Node, Vec3Node, Vec2Node]) => {
    const start = eye.sub(vec3(lampXZ.x, float(pendants.height), lampXZ.y))
    const t = clamp(dot(start.xz, sight.xz).negate().div(max(float(0.0001), dot(sight.xz, sight.xz))), float(0), float(1))
    const p = start.add(sight.mul(t))
    const drop = p.y.negate()
    const radius = float(0.32).add(max(drop, float(0)).mul(0.34))
    const beam = float(1).sub(smoothstep(float(0.18), float(1), length(p.xz).div(radius)))
    return beam.mul(smoothstep(float(-0.08), float(0.14), drop)).mul(float(1).sub(smoothstep(float(0), float(5.5), drop)))
  }).setLayout({
    name: 'ggPendantGlow',
    type: 'float',
    inputs: [
      { name: 'eye', type: 'vec3' },
      { name: 'sight', type: 'vec3' },
      { name: 'lampXZ', type: 'vec2' },
    ],
  })

  const doorRay = (p: Vec3Node) =>
    vec3(p.x.sub(4.75), p.y.sub(3.16).sub(p.x.sub(9.5).mul(0.54)), p.z.sub(p.x.sub(9.5).mul(0.23)))
  const roofRay = (p: Vec3Node) =>
    vec3(p.x.add(p.y.sub(8.43).mul(0.59)), p.y.sub(4.215), p.z.add(p.y.sub(8.43).mul(0.25)))

  const hangarBayAdd = (pos: Vec3Node, sight: Vec3Node, diffRgb: Vec3Node) => {
    const out = vec3(0).toVar()
    const bay = pos.sub(uBayOrigin)
    const rel = abs(vec3(bay.sub(vec3(0, 4.6, 0))))
    const inside = rel.x.lessThan(float(9.46)).and(rel.y.lessThan(float(4.61))).and(rel.z.lessThan(float(11.4)))
    If(inside, () => {
      const eye = cameraPosition.sub(uBayOrigin)
      const len = length(sight)
      const top = roofRay(bay)
      const from = roofRay(eye)
      const gate = doorRay(bay)
      const day = smoothstep(float(0.03), float(0.73), max(uSkyTint.b, uSkyTint.r))
      const night = uAfterDark
      const golden = night.mul(float(1).sub(night)).mul(4)
      const sunCol = mix(vec3(0.79, 0.86, 0.92), vec3(1.0, 0.58, 0.24), golden).mul(day).mul(float(1).sub(night))
      const dust = shaft(doorRay(eye), gate, vec3(4.75, 3.14, 2.27), len).mul(0.006).toVar()
      const pool = float(1).sub(smoothstep(float(1.87), float(2.8), abs(gate.z))).mul(smoothstep(float(-1), float(7), bay.x)).toVar()
      for (const sgn of [-1, 1]) {
        const offset = vec3(4.155 * sgn, 0, -3.3)
        dust.addAssign(shaft(from.sub(offset), top.sub(offset), vec3(1.08, 4.215, 1.45), len).mul(0.005))
        dust.addAssign(shaft(from.sub(offset), top.sub(offset), vec3(0.88, 4.215, 1.23), len).mul(0.012))
        dust.subAssign(shaft(from.sub(offset), top.sub(offset), vec3(0.045, 4.215, 1.31), len).mul(0.009))
        const d = abs(top.sub(offset).xz)
        pool.addAssign(
          float(0.45)
            .add(smoothstep(float(0.02), float(0.12), d.x).mul(0.55))
            .mul(float(1).sub(smoothstep(float(0.82), float(1.25), d.x)))
            .mul(float(1).sub(smoothstep(float(1.13), float(1.61), d.y))),
        )
      }
      const pitch = float(pendants.pitch)
      const row = float(pendants.row)
      const delta = vec2(bay.x.sub(pitch.mul(clamp(round(bay.x.div(pitch)), float(-1), float(1)))), abs(bay.z).sub(row))
      If(night.greaterThan(float(0.001)), () => {
        const haze = float(0).toVar()
        for (const i of [-1, 0, 1]) {
          haze.addAssign(pendantGlow(eye, sight, vec2(pendants.pitch * i, pendants.row)))
          haze.addAssign(pendantGlow(eye, sight, vec2(pendants.pitch * i, -pendants.row)))
        }
        out.addAssign(vec3(0.094, 0.051, 0.018).mul(night).mul(min(haze, float(1.15))).mul(smoothstep(float(0), float(1), len)))
        out.addAssign(vec3(0.46, 0.29, 0.15).mul(night).mul(diffRgb).mul(float(1).sub(smoothstep(float(1.8), float(5.6), bay.y))))
      })
      const lamp = max(float(0), float(1).sub(dot(delta, delta).mul(0.073)))
      const spill = float(1).sub(smoothstep(float(5), float(6), bay.y)).mul(lamp).mul(lamp)
      out.addAssign(diffRgb.mul(vec3(0.95, 0.61, 0.29).mul(spill).mul(night).add(sunCol.mul(pool))))
      out.addAssign(sunCol.mul(clamp(dust.mul(float(1).add(golden.mul(0.45))), float(0), float(0.15))))
    })
    return out
  }

  // --- Siding Atlas Material (wood, tin, windows, curtains, chrome, lamps, concrete) ---
  const sidingMap = texture(material.map!)
  const sidingOrm = texture(material.roughnessMap!)
  material.addEventListener('dispose', () => {
    // Textures owned by siding()
  })

  // Keep texture nodes synced when siding() swaps in async WebP atlas images
  const syncAtlas = () => {
    if (material.map && sidingMap.value !== material.map) sidingMap.value = material.map
    if (material.roughnessMap && sidingOrm.value !== material.roughnessMap) sidingOrm.value = material.roughnessMap
  }

  const evalSidingColor = Fn(() => {
    const pos = positionWorld
    const face = normalize(normalWorld)
    const coord = uv()
    const coat = floor(attribute('finishId', 'float').add(0.5))
    const col = sidingMap.sample(coord).rgb.mul(vertexColor().rgb).toVar()

    const isWood = coat.equal(float(f.ply)).or(coat.equal(float(f.logs))).or(coat.equal(float(f.boards))).or(coat.equal(float(f.porch))).or(coat.equal(float(f.bark)))
    const isTin = coat.equal(float(f.roof)).or(coat.equal(float(f.tin))).or(coat.equal(float(f.rust))).or(coat.equal(float(f.paint)))
    const isBark = coat.equal(float(f.bark))

    If(coat.equal(float(f.rubber)), () => {
      const st = fract(coord.mul(vec2(6, 4)))
      const tread = step(float(0.17), st.y).mul(step(st.y, float(0.428)))
      const cleat = fract(st.x.mul(34).add(abs(st.y.sub(0.3)).mul(6)))
      col.mulAssign(float(1).sub(tread.mul(smoothstep(float(0.72), float(0.85), cleat)).mul(0.67)))
      col.mulAssign(float(0.68).add(wearTex.sample(pos.xz.mul(2).add(pos.y)).r.mul(0.58)))
    })

    If(isWood.or(isTin), () => {
      const st = abs(face.y).greaterThan(float(0.7)).select(pos.xz, vec2(pos.x.add(pos.z), pos.y)).toVar()
      If(isBark, () => {
        st.assign(vec2(pos.y.mul(2.9), pos.x.add(pos.z)))
        col.mulAssign(float(0.48).add(float(1).sub(abs(face.y)).mul(0.55)))
      })
      const grit = wearTex.sample(st.mul(0.35))
      const chips = wearTex.sample(st.mul(1.53))
      const v = fract(coord.y.mul(4))
      const damp = isBark.select(float(0), float(1).sub(smoothstep(float(0.03), float(0.31), v)).mul(0.35).add(smoothstep(float(0.84), float(1), v).mul(0.28)))
      const run = smoothstep(float(0.55), float(0.81), grit.g.add(chips.g.sub(0.5).mul(0.13)))
      const drip = run.mul(smoothstep(float(0.54), float(0.98), v)).mul(max(float(0), float(1).sub(abs(face.y))))
      const foot = float(1).sub(smoothstep(float(0.04), float(0.22), v)).mul(smoothstep(float(0.37), float(0.76), grit.a))
      const stain = grit.r.mul(0.43).add(grit.g.mul(0.32)).add(chips.b.mul(0.25)).add(damp.mul(0.48)).add(isBark.select(float(0), drip.mul(0.24).add(foot.mul(0.11))))
      col.mulAssign(clamp(float(1.38).sub(stain.mul(0.81)).sub(damp.mul(0.48)).add(chips.g.sub(0.5).mul(0.32)), float(0.4), float(1.35)))
      If(isWood, () => {
        const silver = vec3(0.34, 0.32, 0.275).mul(float(0.54).add(chips.g.mul(0.7)))
        col.assign(mix(col, silver, smoothstep(float(0.52), float(0.85), grit.g.mul(0.48).add(grit.a.mul(0.24)).add(chips.b.mul(0.28))).mul(0.61)))
        const baseMoss = smoothstep(float(0.53), float(0.82), stain.add(grit.a.sub(0.5).mul(0.14))).mul(max(float(0), face.z.negate()))
        const moss = isBark.select(baseMoss, max(baseMoss, foot.mul(0.52)))
        col.assign(mix(col, vec3(0.066, 0.081, 0.023).mul(float(0.4).add(chips.b)), moss.mul(0.88)))
      }).Else(() => {
        const corr = smoothstep(float(0.61), float(0.81), stain.add(chips.g.sub(0.5).mul(0.13)))
        col.assign(mix(col, vec3(0.23, 0.064, 0.017).mul(float(0.31).add(chips.b)), corr.mul(0.87)))
      })
    })

    // Concrete oil & tire scuffs on hangar floor
    const bay = pos.sub(uBayOrigin)
    const onFloor = abs(bay.x).lessThan(float(9.46)).and(abs(bay.z).lessThan(float(11.4))).and(bay.y.greaterThan(float(-0.1))).and(bay.y.lessThan(float(0.1)))
    If(onFloor, () => {
      const oil = wearTex.sample(bay.xz.mul(0.27))
      const grit = wearTex.sample(bay.xz.mul(1.83))
      const tire = float(1).sub(smoothstep(float(0.055), float(0.22), abs(abs(bay.z.sub(sin(bay.x.mul(0.51)).mul(0.22))).sub(0.85))))
      const scuff = smoothstep(float(0.57), float(0.79), oil.a.mul(0.53).add(grit.b.mul(0.21)).add(oil.r.mul(0.26))).mul(0.49).add(tire.mul(grit.g).mul(0.39))
      col.mulAssign(float(0.71).add(grit.b.mul(0.52)).sub(scuff))
    })

    // Darken glass/chrome base diffuse so emissive reflection dominates cleanly
    const isWindow = coat.equal(float(f.glass)).or(coat.equal(float(f.curtain))).or(coat.equal(float(f.bayGlass)))
    If(isWindow, () => {
      col.assign(vec3(0.02))
    })
    return col
  })

  material.colorNode = evalSidingColor()
  material.roughnessNode = Fn(() => {
    const coord = uv()
    const pos = positionWorld
    const coat = floor(attribute('finishId', 'float').add(0.5))
    const r = sidingOrm.sample(coord).g.toVar()
    If(coat.greaterThanEqual(float(f.drum)).and(coat.lessThanEqual(float(f.lid))), () => {
      r.assign(clamp(r.mul(float(0.76).add(wearTex.sample(pos.xz.mul(2).add(pos.y)).b.mul(0.48))), float(0.2), float(0.96)))
    })
    return r
  })()

  material.emissiveNode = Fn(() => {
    const pos = positionWorld
    const sight = pos.sub(cameraPosition)
    const face = normalize(normalWorld)
    const coord = uv()
    const coat = floor(attribute('finishId', 'float').add(0.5))
    const day = smoothstep(float(0.03), float(0.73), max(uSkyTint.b, uSkyTint.r))
    const night = uAfterDark
    const out = vec3(0).toVar()

    // Interior parallax windows, curtains, and bay glazing
    const isGlass = coat.equal(float(f.glass)).or(coat.equal(float(f.curtain))).or(coat.equal(float(f.bayGlass)))
    If(isGlass, () => {
      const ray = normalize(sight)
      const r = reflect(ray, face)
      const fresnel = pow(float(1).sub(abs(dot(ray, face))), float(4))
      const h = max(float(0), r.y)
      const sky = mix(uSkyTint.rgb.mul(0.52), uSkyTint.rgb.mul(vec3(0.046, 0.106, 0.21)), float(1).sub(exp(h.mul(-4)))).toVar()
      sky.addAssign(uSkyTint.mul(0.18).mul(smoothstep(float(0.44), float(0.67), wearTex.sample(r.xz.div(h.add(0.23)).mul(0.38)).r)))
      sky.addAssign(uSunColor.mul(0.46).mul(pow(max(float(0), dot(r, uSunDir)), float(64))))
      const ridge = float(0.019).add(wearTex.sample(r.xz.mul(2)).g.mul(0.084)).add(wearTex.sample(r.xz.mul(11)).b.mul(0.018))
      sky.assign(mix(vec3(0.012, 0.017, 0.015).mul(day), sky, smoothstep(ridge.sub(0.011), ridge.add(0.011), r.y)))

      const pane = fract(coord.mul(vec2(6, 4))).sub(0.02).div(0.96)
      const d = min(pane, vec2(1).sub(pane))
      const film = wearTex.sample(vec2(pos.x.add(pos.z), pos.y).mul(1.8))
      const dirty = float(1).sub(smoothstep(float(0), float(0.095), min(d.x, d.y))).mul(float(0.35).add(film.g.mul(0.6)))
        .add(smoothstep(float(0.54), float(0.86), film.g.mul(0.8).add(film.a.mul(0.2))).mul(0.27))
      const room = vec3(0.009, 0.012, 0.014).toVar()
      const view = vec2(dot(ray.xz, vec2(face.z, face.x.negate())), ray.y)
      const back = pane.add(view.mul(0.21))

      If(coat.equal(float(f.bayGlass)), () => {
        const truss = step(float(0.455), abs(fract(back.x.mul(2).add(back.y)).sub(0.5)))
        const reflector = float(1).sub(smoothstep(float(0.04), float(0.43), length(back.sub(vec2(0.48, 0.61)).mul(vec2(1, 1.6)))))
        room.addAssign(
          vec3(0.09, 0.086, 0.074).mul(day).mul(smoothstep(float(0.28), float(0.92), back.y))
            .add(vec3(0.62, 0.32, 0.12).mul(night).mul(float(0.26).add(reflector.mul(0.74))))
            .mul(float(1).sub(truss.mul(0.76))),
        )
      })
      If(coat.equal(float(f.curtain)), () => {
        const shelf = step(float(0.24), back.y).mul(step(back.y, float(0.263)))
        const books = step(float(0.265), back.y).mul(step(back.y, float(0.31).add(fract(floor(back.x.mul(21)).mul(0.381)).mul(0.12))))
        room.addAssign(vec3(0.032, 0.021, 0.013).mul(day).mul(shelf.add(books.mul(0.8))))
        const shift = float(0.5).sub(vertexColor().r)
        const edge = abs(pane.x.sub(0.5).add(view.x.mul(0.055)).add(shift.mul(0.19)))
        const fold = float(0.65).add(cos(edge.mul(110)).mul(0.25)).add(sin(edge.mul(188)).mul(0.1))
        const cloth = smoothstep(float(0.27), float(0.28), edge.add(cos(pane.y.mul(6)).mul(0.066)))
        const offset = back.sub(vec2(float(0.5).add(shift.mul(0.54)), float(0.66)))
        const bulb = float(0.54).add(exp(dot(offset, offset).mul(-12)).mul(0.76))
        const stile = min(abs(back.x.sub(0.5)), abs(back.y.sub(0.68)))
        const shade = float(1).sub(shelf.mul(0.68)).sub(books.mul(0.49)).mul(float(0.61).add(smoothstep(float(0.008), float(0.041), stile).mul(0.39)))
        room.addAssign(vec3(0.106, 0.073, 0.046).mul(fold).mul(cloth).mul(day))
        room.addAssign(vec3(1.0, 0.49, 0.16).mul(night).mul(mix(bulb.mul(shade), fold.mul(0.38), cloth)).mul(float(0.54).add(pane.y.mul(0.69))).mul(float(0.92).add(shift)))
      })

      const winCol = room.mul(float(1).sub(fresnel)).add(sky.mul(float(0.19).add(fresnel.mul(0.68))))
        .mul(float(0.84).add(wearTex.sample(vec2(pos.x.add(pos.z), pos.y)).g.mul(0.24)))
      out.assign(mix(winCol, vec3(0.125, 0.108, 0.082).mul(day), dirty.mul(0.72)).mul(float(0.43).add(smoothstep(float(0), float(0.042), min(d.x, d.y)).mul(0.57))))
    })

    If(coat.equal(float(f.chrome)).or(coat.equal(float(f.lens))), () => {
      const r = reflect(normalize(sight), face)
      const shine = smoothstep(float(-0.08), float(0.07), r.y)
      const refl = mix(vec3(0.042, 0.037, 0.028).mul(day), uSkyTint.mul(0.52), shine).toVar()
      If(coat.equal(float(f.lens)), () => {
        const cell = fract(coord.mul(vec2(6, 4))).sub(0.5)
        refl.addAssign(uSkyTint.mul(float(0.13).add(max(float(0), float(1).sub(length(cell).mul(2.3))).mul(0.52))).mul(float(0.72).add(cos(cell.x.mul(82)).mul(0.28))))
      })
      out.addAssign(refl.mul(float(0.6).add(wearTex.sample(pos.xy.mul(2)).b.mul(0.37))))
    })

    If(coat.equal(float(f.diffuser)), () => { out.assign(uSkyTint.mul(1.6)) })
    If(coat.equal(float(f.lamp)), () => { out.addAssign(vec3(3.1, 1.83, 0.82).mul(night)) })
    If(coat.equal(float(f.porch)), () => {
      const across = abs(fract(coord.y.mul(4)).sub(0.5))
      const diff = sidingMap.sample(coord).rgb.mul(vertexColor().rgb)
      out.addAssign(vec3(1.17, 0.56, 0.18).mul(night).mul(diff).mul(float(0.42).add(max(float(0), face.y).mul(0.58))).mul(float(1).sub(smoothstep(float(0.12), float(0.5), across))))
    })

    const diffEst = sidingMap.sample(coord).rgb.mul(vertexColor().rgb)
    out.addAssign(hangarBayAdd(pos, sight, diffEst))
    return out
  })()

  // --- Trim Material (wood grain weathering + hangar bay lighting) ---
  const trimBaseCol = vec3(trim.color.r, trim.color.g, trim.color.b)
  trim.colorNode = Fn(() => {
    const pos = positionWorld
    const face = normalize(normalWorld)
    const st = abs(face.y).greaterThan(float(0.7)).select(pos.xz, vec2(pos.x.add(pos.z), pos.y))
    const grain = wearTex.sample(st.mul(1.1))
    const col = trimBaseCol.mul(float(0.65).add(grain.g.mul(0.49)).add(grain.b.sub(0.5).mul(0.24)))
    return mix(col, vec3(0.118, 0.078, 0.047), smoothstep(float(0.72), float(0.87), grain.a.mul(0.54).add(grain.b.mul(0.46))).mul(0.62))
  })()
  trim.emissiveNode = Fn(() => {
    const pos = positionWorld
    return hangarBayAdd(pos, pos.sub(cameraPosition), trimBaseCol)
  })()

  function releaseField() {
    material.removeEventListener('dispose', releaseField)
    field.dispose()
  }
  material.addEventListener('dispose', releaseField)

  let porch: T.PointLight | undefined
  const bulbs: T.Mesh<T.SphereGeometry, T.MeshStandardMaterial>[] = []

  function update() {
    syncAtlas()
    if (hemiLight) uSkyTint.value.copy(hemiLight.color)
    if (sunLight) {
      uSunColor.value.copy(sunLight.color).multiplyScalar(sunLight.intensity)
      uSunDir.value.subVectors(sunLight.position, sunLight.target.position).normalize()
    }
    if (!porch?.parent?.parent) {
      const office = scene.children.find((c) => c.name === 'career-office')
      porch = office?.children.find((o): o is T.PointLight => o instanceof T.PointLight)
      bulbs.length = 0
      for (const o of office?.children ?? []) {
        if (
          o instanceof T.Mesh &&
          o.geometry instanceof T.SphereGeometry &&
          o.material instanceof T.MeshStandardMaterial &&
          o.material.emissive.getHex() !== 0
        ) {
          bulbs.push(o)
        }
      }
    }
    const sunY = wx ? wx.uniforms.sun.value.y : undefined
    dark.value = sunY !== undefined ? smooth(0.14, -0.075, sunY) : smooth(0, 7, porch?.intensity ?? 0)
    uAfterDark.value = dark.value
    if (sunY !== undefined && porch) {
      porch.intensity = 7 * dark.value
      porch.visible = dark.value > 0
      for (const bulb of bulbs) {
        bulb.material.emissiveIntensity = (bulb.position.equals(porch.position) ? 3 : 2) * dark.value
      }
    }
  }

  return Object.assign(update, { afterDark: dark })
}
