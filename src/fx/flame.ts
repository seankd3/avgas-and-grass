// Real flames: campfires, signal fires, flare pots and the fire behind a stove's door. Near by, each
// is a box of burning gas marched along the eye ray over the finished world picture, cut off by the
// world's own depth. What shows is the thin sheet where fuel meets air, integrated between samples,
// which is why so few of them do. Farther off, where that sheet is under a pixel wide, a fire is one
// flickering sprite in the scene, so a lit strip can be found from the air.
//
//   const fire = fires.add('camp', position, { state })   fire.state.heat = 0.8 …   fire.remove()
//
// The approach (sheared box, fuel by row age, sheet integral, depth clip) follows the wood fire in
// the Blueprint Bin notes, and flame.test.ts pins their worked cases.

import * as T from 'three'
import { random } from '../land'
import { FIRE_LM_PER_W, type OpenFire, rooms, scenePerLux } from '../render/rooms'
import { ACROSS, fuelAt, UP } from './fuel'

/** What a fire is doing now. Whoever runs the fire writes it; nothing here changes it but `age`, while it burns. */
export type FireState = {
  /** Fuel left, 0–1. The flames shrink over the last of it. */
  fuel: number
  /** How hard it burns, 0–1 of the kind's full power. 0 is out. */
  heat: number
  /** Water in the wood, 0–1: smaller, darker and redder. Rain on an open fire adds to it here. */
  wetness: number
  /** Wind where it stands, m/s. */
  wind: { x: number; z: number }
  /** How long it has burned, s. */
  age: number
}

/** Heat of each kind at full power, kW, the breadth of its fuel bed, m, how freely it leans, and whether rain falls on it. */
export const KINDS = {
  camp: { kW: 45, bed: 0.42, lean: 1, open: true },
  signal: { kW: 220, bed: 0.9, lean: 1, open: true },
  pot: { kW: 4, bed: 0.09, lean: 0.7, open: false },
  // Behind glass, in still air, under a lid.
  stove: { kW: 11, bed: 0.3, lean: 0, open: false },
} as const
export type FireKind = keyof typeof KINDS

/** Samples along a ray, whatever the view. Two texture reads each. */
export const STEPS = 32
/** All of the flame lies this near its axis, in box widths, so no sample is spent outside. */
export const CORE = 0.36
/** Fires marched at once: the nearest. */
export const MOST = 4
const SPRITES = 48
/** Catching and dying down, s. */
const CATCH_S = 0.468, DIE_S = 0.532
/**
 * Past this a fire is a sprite, m. Its bright sheet is about 7% of its bed across, and a screen of
 * 1080 lines at the game's 72° shows 743 pixels to the metre at one metre.
 */
export const spriteBeyond = (kind: FireKind) => Math.max(6, 743 * 0.07 * KINDS[kind].bed)

const { clamp, smoothstep, lerp } = T.MathUtils
const smooth = (a: number, b: number, x: number) => smoothstep(x, a, b)

/** The weather round the pilot, kept by update(). A fire whose owner knows better brings its own wind. */
const weather = { x: 0, z: 0, rain: 0 }
/** A dry, well fed fire in the breeze. */
export const steadyFire = (heat = 1): FireState => ({ fuel: 1, heat, wetness: 0, wind: weather, age: 60 })

const dampOf = (kind: FireKind, s: FireState, rain: number) => clamp(s.wetness + (KINDS[kind].open ? 0.5 * rain : 0), 0, 1)
/** The heat a fire really gives off, W. */
export const powerOf = (kind: FireKind, s: FireState, rain = 0) =>
  1000 * KINDS[kind].kW * clamp(s.heat, 0, 1) * smooth(0, 0.15, s.fuel) * (1 - 0.75 * dampOf(kind, s, rain))
/** How tall the flames stand over a round bed, m (Heskestad), from its heat in W. */
export const flameHeight = (watts: number, bed: number) => Math.max(0, 0.235 * (watts / 1000) ** 0.4 - 0.51 * bed)
/** Sideways per metre up: the wind against the speed the hot gas climbs at. */
export const leanOf = (kind: FireKind, watts: number, wind: number) =>
  Math.min(1.7, (KINDS[kind].lean * wind) / (1.9 * Math.max(0.2, (watts / 1000) ** 0.2)))

// ── the box a fire burns in ──

/** Width and height, m; sideways per metre up; and the ground's rise from one side to the other, m. All about its own axes. */
export type Shape = { width: number; height: number; leanX: number; leanZ: number; riseX: number; riseZ: number }
/** From the unit box (x and z ±0.5, y 0–1) to metres from the fire's base. */
export function outOfBox(p: T.Vector3, s: Shape, to = new T.Vector3()) {
  const up = p.y * s.height
  return to.set(p.x * s.width + s.leanX * up, up + p.x * s.riseX + p.z * s.riseZ, p.z * s.width + s.leanZ * up)
}
/** And back. Exact while the lean does not run down the slope steeper than the clamp. */
export function intoBox(v: T.Vector3, s: Shape, to = new T.Vector3()) {
  const slopeX = s.riseX / s.width, slopeZ = s.riseZ / s.width
  const up = (v.y - slopeX * v.x - slopeZ * v.z) / Math.max(0.12, 1 - s.leanX * slopeX - s.leanZ * slopeZ)
  return to.set((v.x - s.leanX * up) / s.width, up / s.height, (v.z - s.leanZ * up) / s.width)
}

/** GLSL of floats, tested as it stands, and marched in JavaScript to measure the error of so few steps. */
export const flameMaths = /* glsl */ `
  float edgeOf(float f, float b) { return f / sqrt(f * f + b * b); }
  // Mean over a step of the sheet about the surface f = 0, which a sample either side cannot miss.
  float sheetOf(float f0, float f1, float b) {
    float d = abs(f1 - f0);
    float point = pow(1. + f1 * f1 / (b * b), -1.5);
    return mix(point, b * abs(edgeOf(f1, b) - edgeOf(f0, b)) / max(d, .00001), clamp(d / .002, 0., 1.));
  }
  // How much of the ray lies in the box, before what the eye sees and past the near plane, in box units.
  float travelOf(float span, float detail, float zBack, float near, float zSeen) {
    float k = detail / zBack;
    return min(span, (zBack - near) * k) - max(0., (zBack - zSeen) * k);
  }
  float liftOf(float h, float P) { return clamp(h / (.32 + .68 * sqrt(P)), 0., 1.3); }
  float shearOf(float v) { return .428 + 1.049 * smoothstep(.022, .49, v); }
  float frontOf(float fuel, float grain, float v) { return fuel * (1. + .9 * (grain - .5)) - (.155 + .093 * v); }
  float widthOf(float v) { return .019 + .007 * smoothstep(.076, .65, v); }
  float gateOf(float v, float r) {
    return smoothstep(0., .072, v) * (1. - smoothstep(.79, .99, v)) * (1. - smoothstep(.56, .72, r));
  }
  float flashOf(float warmth) { return smoothstep(.48, .96, warmth); }
  float densityOf(float gate, float sheet, float flash) { return gate * sheet * (1.29 + 4.76 * flash); }
  float heatOf(float sheet, float flash, float v, float fuel, float wet) {
    return clamp(.06 + .22 * sheet + .59 * flash - .23 * v + .17 * smoothstep(.25, .58, fuel) - .3 * wet, 0., 1.);
  }
  float influenceOf(float P) { return smoothstep(0., .36, P) * (.69 + .31 * P); }
  float coverOf(float optical, float density, float P) { return 1. - exp(-optical * density * influenceOf(P)); }`

/** Extinction over a box's width. */
const THICK = 6.37

const boxVertex = /* glsl */ `
  attribute vec4 iAt, iSize, iBend, iTurn;
  attribute vec3 iEye;
  attribute vec2 iWindow;
  uniform mat3 look;
  uniform mat4 lens;
  varying vec3 vBox;
  varying float vBack;
  flat varying vec4 vSize, vTurn;
  flat varying vec3 vEye;
  flat varying vec2 vWindow;
  flat varying float vPhase;
  void main() {
    vBox = position + vec3(0., .5, 0.);
    float up = vBox.y * iSize.y;
    vec3 q = vec3(vBox.x * iSize.x + iBend.x * up, up + dot(vBox.xz, iBend.zw), vBox.z * iSize.x + iBend.y * up);
    vec3 seen = look * (iAt.xyz + vec3(iTurn.x * q.x + iTurn.y * q.z, q.y, iTurn.x * q.z - iTurn.y * q.x));
    vBack = -seen.z;
    vSize = iSize; vTurn = iTurn; vEye = iEye; vWindow = iWindow; vPhase = iAt.w;
    gl_Position = lens * vec4(seen, 1.);
  }`

const boxFragment = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D gas, grain;
  uniform sampler2D sceneDepth;
  uniform vec2 clipPlanes, texel;
  uniform float clock;
  varying vec3 vBox;
  varying float vBack;
  flat varying vec4 vSize, vTurn;
  flat varying vec3 vEye;
  flat varying vec2 vWindow;
  flat varying float vPhase;
  ${flameMaths}
  void main() {
    float P = vSize.z, wet = vSize.w;
    vec3 detail = vBox - vEye;
    detail = mix(detail, vec3(1e-6), lessThan(abs(detail), vec3(1e-6)));
    vec3 a = (vec3(-.5, 0., -.5) - vEye) / detail, b = (vec3(.5, 1., .5) - vEye) / detail;
    vec3 lo = min(a, b);
    float enter = max(max(lo.x, max(lo.y, lo.z)), 0.), size = length(detail), span = (1. - enter) * size;
    float d = textureLod(sceneDepth, gl_FragCoord.xy * texel, 0.).r;
    float seen = clipPlanes.x / mix(1., clipPlanes.x / clipPlanes.y, d);
    float start = 1. - min(span, (vBack - clipPlanes.x) * size / vBack) / size, travel;
    if (vTurn.z > .5) {
      // Through a stove's glass only: the front of the box is the pane, and what the world's depth
      // holds there is the pane itself. Anything nearer still hides it.
      if (vEye.z < .5 || lo.z < max(lo.x, lo.y) || seen < vBack * enter - .05) discard;
      travel = span;
    } else travel = travelOf(span, size, vBack, clipPlanes.x, seen);
    // Only the core of the box can burn.
    float across = dot(detail.xz, detail.xz), half_ = dot(vEye.xz, detail.xz) / across;
    float inner = half_ * half_ - (dot(vEye.xz, vEye.xz) - ${CORE * CORE}) / across;
    if (inner <= 0.) discard;
    float stop = min(start + travel / size, sqrt(inner) - half_);
    start = max(start, -sqrt(inner) - half_);
    travel = (stop - start) * size;
    if (travel <= 0. || P <= 0.) discard;
    float pace = travel / size / float(${STEPS}), optical = ${THICK} * travel / float(${STEPS});
    vec3 light = vec3(0.);
    float clear = 1., last = 0., lastFuel = 0.;
    for (int i = 0; i <= ${STEPS}; i++) {
      vec3 p = vEye + detail * (start + pace * float(i));
      vec2 r = 2. * p.xz;
      float v = liftOf(p.y, P), age = .4 * (sqrt(.5329 + 5. * v) - .73);
      vec4 n = texture(grain, vec3(.391 * r.x, .582 * (age - clock), .391 * r.y) + vPhase);
      vec3 at = vec3(.5 + .5 * r.x, v, .5 + .5 * r.y) + .34 * shearOf(v) * (n.xyz - .5) * vec3(.62, .34, .62) * min(1., 4. * v);
      vec2 g = texture(gas, at).rg;
      float f = frontOf(g.r, n.a, v);
      if (i > 0) {
        float sheet = sheetOf(last, f, widthOf(v)) * smoothstep(.002, .059, max(g.r, lastFuel));
        float flash = flashOf(g.g), gate = gateOf(v, length(r));
        gate *= smoothstep(vWindow.x, vWindow.x + .1, p.y) * (1. - smoothstep(vWindow.y - .15, vWindow.y, p.y));
        float heat = heatOf(sheet, flash, v, g.r, wet);
        float cover = coverOf(optical, densityOf(gate, sheet, flash), P);
        vec3 tint = mix(vec3(.62, .045, .004), vec3(1., .27, .03), smoothstep(0., .55, heat));
        tint = mix(tint, vec3(1., .7, .27), pow(smoothstep(.47, 1., heat), 1.6));
        light += clear * cover * tint * (.58 + .77 * heat) * (.7 + .3 * P);
        clear *= 1. - cover;
        if (clear < .004) break;
      }
      last = f; lastFuel = g.r;
    }
    gl_FragColor = vec4(light * 2.6, 1. - clear);
  }`

const spriteVertex = /* glsl */ `
  attribute vec4 iAt, iSize;
  attribute vec3 iBend;
  varying vec2 vCorner;
  varying vec3 vGlow;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(iAt.xyz + vec3(iBend.x, 1., iBend.y) * .45 * iSize.y, 1.);
    // Hold about two pixels of a 1080-line view, giving up brightness for it.
    float hold = max(1., -.0022 * mvPosition.z / iSize.y);
    vCorner = 2. * position.xy;
    mvPosition.xy += vCorner * hold * vec2(.62 * iSize.x + .25 * iSize.y, .72 * iSize.y);
    // Fade from the volume at iBend.z, and flicker on its own clock.
    vGlow = vec3(iBend.z * iSize.z / hold * (.86 + .14 * sin(iAt.w * 9.7) * sin(iAt.w * 5.3)), iSize.w, 0.);
    gl_Position = projectionMatrix * mvPosition;
  }`
const spriteFragment = /* glsl */ `
  varying vec2 vCorner;
  varying vec3 vGlow;
  void main() {
    vec2 p = vCorner * vec2(1., 1. + .35 * max(0., -vCorner.y));
    float body = exp(-4.2 * dot(p, p) * (1. + .7 * p.y)) * (1. - smoothstep(.8, 1., length(vCorner)));
    vec3 c = mix(vec3(1., .3, .05), vec3(1., .62, .22), body) * mix(vec3(1.), vec3(.8, .5, .3), vGlow.y);
    gl_FragColor = vec4(2.2 * body * vGlow.x * c, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`

/** Four tiling channels of soft noise (allocation-free hot loop). */
export function flameGrain(n = 32) {
  const data = new Uint8Array(4 * n ** 3), rng = random(5521)
  const field = new Float32Array(4 * n ** 3)
  for (const [cells, weight] of [[8, 0.62], [16, 0.38]]) {
    const lattice = Float32Array.from({ length: 4 * cells ** 3 }, rng), k = cells / n
    const cMask = cells - 1
    for (let i = 0, z = 0; z < n; z++) {
      const zf = z * k, Z0 = Math.floor(zf), Z1 = (Z0 + 1) & cMask
      const wt = zf - Z0, w = wt * wt * (3 - 2 * wt)
      const z0o = Z0 * cells, z1o = Z1 * cells
      for (let y = 0; y < n; y++) {
        const yf = y * k, Y0 = Math.floor(yf), Y1 = (Y0 + 1) & cMask
        const vt = yf - Y0, v = vt * vt * (3 - 2 * vt)
        const y00 = (Y0 + z0o) * cells, y10 = (Y1 + z0o) * cells
        const y01 = (Y0 + z1o) * cells, y11 = (Y1 + z1o) * cells
        for (let x = 0; x < n; x++) {
          const xf = x * k, X0 = Math.floor(xf), X1 = (X0 + 1) & cMask
          const ut = xf - X0, u = ut * ut * (3 - 2 * ut)
          const i000 = 4 * (X0 + y00), i100 = 4 * (X1 + y00)
          const i010 = 4 * (X0 + y10), i110 = 4 * (X1 + y10)
          const i001 = 4 * (X0 + y01), i101 = 4 * (X1 + y01)
          const i011 = 4 * (X0 + y11), i111 = 4 * (X1 + y11)
          for (let c = 0; c < 4; c++, i++) {
            const l0 = lerp(lerp(lattice[i000 + c], lattice[i100 + c], u), lerp(lattice[i010 + c], lattice[i110 + c], u), v)
            const l1 = lerp(lerp(lattice[i001 + c], lattice[i101 + c], u), lerp(lattice[i011 + c], lattice[i111 + c], u), v)
            field[i] += weight * lerp(l0, l1, w)
          }
        }
      }
    }
  }
  for (let i = 0; i < field.length; i++) data[i] = Math.round(255 * field[i])
  return data
}
function volume(data: Uint8Array, across: number, up: number, format: T.PixelFormat, wrap: T.Wrapping) {
  const map = new T.Data3DTexture(data as Uint8Array<ArrayBuffer>, across, up, across)
  map.format = format
  map.wrapS = map.wrapT = map.wrapR = wrap
  map.minFilter = map.magFilter = T.LinearFilter
  map.unpackAlignment = 1
  map.needsUpdate = true
  return map
}

export type Fire = {
  readonly state: FireState
  readonly kind: FireKind
  /** Where its base is, in the world. */
  readonly at: T.Vector3
  /** Flame showing now, 0–1: follows `state` through catching and dying down. */
  readonly level: number
  /** Light it gives now, lm. */
  readonly lumens: number
  remove(): void
}
export type FirePlace = {
  state?: FireState
  /** The ground's rise per metre under it, along x and z. */
  slope?: { readonly x: number; readonly z: number }
  /** Seen through a stove's pane: `at` is the middle of its sill, and it faces this way. */
  door?: { readonly facing: { readonly x: number; readonly z: number }; readonly width: number; readonly height: number }
}
type Burning = { -readonly [K in keyof Fire]: Fire[K] } & Pick<FirePlace, 'slope' | 'door'> & {
  turn: number; phase: number; watts: number; distance: number; catching: number; dying: number; height: number; width: number; lean: number
}

const rowsOf = (n: number, sizes: Record<string, number>) =>
  Object.fromEntries(Object.entries(sizes).map(([name, size]) =>
    [name, new T.InstancedBufferAttribute(new Float32Array(n * size), size).setUsage(T.DynamicDrawUsage)]))
function instanced(shape: T.BufferGeometry, rows: Record<string, T.InstancedBufferAttribute>) {
  const g = new T.InstancedBufferGeometry()
  g.setIndex(shape.index)
  g.setAttribute('position', shape.attributes.position)
  for (const [name, row] of Object.entries(rows)) g.setAttribute(name, row)
  g.instanceCount = 0
  return g
}

function createFires() {
  const list: Burning[] = [], near: Burning[] = [], open: OpenFire[] = []
  let added = 0, clock = 0, marching = false, sprites: T.Mesh<T.InstancedBufferGeometry, T.ShaderMaterial> | undefined
  let volumes: ReturnType<typeof marcher> | undefined
  /** The brightest open fire near the eye, for the one light the scene can spare. */
  const brightest = { at: new T.Vector3(), candela: 0, distance: Infinity }

  function spriteMesh() {
    const material = new T.ShaderMaterial({
      vertexShader: spriteVertex, fragmentShader: spriteFragment, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      // Its light is its own (sceneLit), and distant fires dim through the air like anything else.
      fog: true,
    })
    material.userData.sceneLit = true
    const m = new T.Mesh(instanced(new T.PlaneGeometry(), rowsOf(SPRITES, { iAt: 4, iSize: 4, iBend: 3 })), material)
    m.name = 'Distant flames'
    m.frustumCulled = false
    m.renderOrder = 6
    m.raycast = () => {}
    return m
  }

  /** The volumes, drawn over the resolved world picture at half its size. */
  function marcher() {
    const bytes = new Uint8Array(2 * ACROSS * UP * ACROSS)
    const gas = volume(bytes, ACROSS, UP, T.RGFormat, T.ClampToEdgeWrapping), grain = volume(flameGrain(), 32, 32, T.RGBAFormat, T.RepeatWrapping)
    const rows = rowsOf(MOST, { iAt: 4, iSize: 4, iBend: 4, iTurn: 4, iEye: 3, iWindow: 2 })
    const look = new T.Matrix3(), texel = new T.Vector2(), clip = new T.Vector2()
    const material = new T.ShaderMaterial({
      vertexShader: boxVertex, fragmentShader: boxFragment,
      uniforms: {
        gas: { value: gas }, grain: { value: grain }, sceneDepth: { value: null }, clipPlanes: { value: clip }, texel: { value: texel },
        clock: { value: 0 }, look: { value: look }, lens: { value: new T.Matrix4() },
      },
      // Back faces, untested, so a box still draws with the camera inside it.
      side: T.BackSide, depthTest: false, depthWrite: false, toneMapped: false,
      transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
    })
    const boxes = new T.Mesh(instanced(new T.BoxGeometry(), rows), material)
    boxes.frustumCulled = false
    const target = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false })
    const camera = new T.Camera()
    let drawn = NaN
    return {
      target,
      draw(renderer: T.WebGLRenderer, eye: T.PerspectiveCamera, depth: T.Texture, width: number, height: number) {
        // One volume of gas does for every fire: each stands at its own turn and phase in it.
        if (drawn !== clock) {
          fuelAt(clock, bytes)
          gas.needsUpdate = true
          drawn = clock
        }
        target.setSize(Math.ceil(width / 2), Math.ceil(height / 2))
        texel.set(1 / target.width, 1 / target.height)
        clip.set(eye.near, eye.far)
        look.setFromMatrix4(eye.matrixWorldInverse)
        material.uniforms.lens.value.copy(eye.projectionMatrix)
        material.uniforms.sceneDepth.value = depth
        // The grain repeats every whole turn of .582 clock.
        material.uniforms.clock.value = clock % 1000
        const { iAt, iSize, iBend, iTurn, iEye, iWindow } = rows
        // Farthest first, so nearer flames cover them.
        for (let i = 0; i < near.length; i++) {
          const f = near[near.length - 1 - i]
          boxOf(f)
          const c = Math.cos(f.turn), s = Math.sin(f.turn)
          rel.subVectors(f.at, eye.position)
          if (f.door) rel.add(back.set(-s, 0, -c).multiplyScalar(0.5 * f.width))
          iAt.setXYZW(i, rel.x, rel.y, rel.z, f.phase)
          iSize.setXYZW(i, f.width, f.height, strengthOf(f), dampOf(f.kind, f.state, weather.rain))
          iBend.setXYZW(i, box.leanX, box.leanZ, box.riseX, box.riseZ)
          iTurn.setXYZW(i, c, s, f.door ? 1 : 0, 0)
          turned(rel.negate(), c, s, rel)
          intoBox(rel, box, rel)
          iEye.setXYZ(i, rel.x, rel.y, rel.z)
          iWindow.setXY(i, f.dying > 0 ? 0.67 * smooth(0, DIE_S, f.dying) - 0.13 : -1, f.catching < CATCH_S ? lerp(0.058, 1.178, smooth(0, CATCH_S, f.catching)) : 2)
        }
        for (const row of Object.values(rows)) row.needsUpdate = true
        boxes.geometry.instanceCount = near.length
        renderer.setRenderTarget(target)
        renderer.getClearColor(cleared)
        const alpha = renderer.getClearAlpha()
        renderer.setClearColor(0, 0)
        renderer.clear(true, false, false)
        renderer.setClearColor(cleared, alpha)
        renderer.render(boxes, camera)
        return target.texture
      },
      material, boxes,
      dispose() {
        for (const r of [gas, grain, material, boxes.geometry, target]) r.dispose()
      },
    }
  }
  const rel = new T.Vector3(), back = new T.Vector3(), cleared = new T.Color()
  const box: Shape = { width: 1, height: 1, leanX: 0, leanZ: 0, riseX: 0, riseZ: 0 }
  /** A world direction about a fire's own axes, turned by c, s. */
  const turned = (v: T.Vector3, c: number, s: number, to: T.Vector3) => to.set(c * v.x - s * v.z, v.y, s * v.x + c * v.z)
  function boxOf(f: Burning) {
    const c = Math.cos(f.turn), s = Math.sin(f.turn), { wind } = f.state
    box.width = f.width
    box.height = f.height
    turned(back.set(f.lean * wind.x, 0, f.lean * wind.z), c, s, back)
    box.leanX = back.x
    box.leanZ = back.z
    turned(back.set((f.slope?.x ?? 0) * f.width, 0, (f.slope?.z ?? 0) * f.width), c, s, back)
    box.riseX = back.x
    box.riseZ = back.z
  }
  /** Strength of the flame kernel, 0–1, from the heat it has against its kind's full power. */
  const strengthOf = (f: Burning) => f.level * Math.sqrt(clamp(f.watts / (1000 * KINDS[f.kind].kW), 0, 1))

  function measure(f: Burning) {
    const { bed } = KINDS[f.kind], { wind } = f.state, speed = Math.hypot(wind.x, wind.z)
    f.lean = speed > 0 && !f.door ? leanOf(f.kind, f.watts, speed) / speed : 0
    // The box stands taller than the flames it holds: they thin out below its top.
    f.height = f.door ? f.door.height : Math.max(0.08, (1.5 * flameHeight(f.watts, bed)) / Math.sqrt(1 + (f.lean * speed) ** 2))
    f.width = f.door ? f.door.width : 1.7 * bed
  }

  return {
    brightest,
    count: () => list.length,
    /** Light a fire standing at `at`. */
    add(kind: FireKind, at: T.Vector3, { state = steadyFire(), slope, door }: FirePlace = {}): Fire {
      const f: Burning = {
        state, kind, at: at.clone(), slope, door, level: 0, lumens: 0, watts: 0, distance: 0, catching: 0, dying: 0, height: 1, width: 1, lean: 0,
        turn: door ? Math.atan2(door.facing.x, door.facing.z) : (added * 2.4) % (2 * Math.PI),
        phase: (added++ * 0.6180339887) % 1,
        remove() {
          for (const l of [list, near]) if (l.includes(f)) l.splice(l.indexOf(f), 1)
        },
      }
      list.push(f)
      return f
    },
    /** Each frame, before the scene is drawn. `exposedFor` is the daylight the picture is exposed for. */
    update(scene: T.Scene, dt: number, eye: T.Vector3, exposedFor: number, { wx, wz, rain }: { readonly wx: number; readonly wz: number; readonly rain: number }) {
      weather.x = wx
      weather.z = wz
      weather.rain = rain
      clock += dt
      brightest.candela = 0
      brightest.distance = Infinity
      near.length = open.length = 0
      let far = 0
      const rows = sprites?.geometry.attributes as Record<string, T.InstancedBufferAttribute> | undefined
      for (const f of list) {
        const target = powerOf(f.kind, f.state, rain)
        if (target > 0) {
          f.state.age += dt
          f.watts = target
          f.catching = f.level <= 0 ? dt : f.catching + dt
          f.dying = 0
          f.level = Math.max(f.level, smooth(0, CATCH_S, f.catching))
        } else if (f.level > 0) {
          f.dying += dt
          f.level = Math.min(f.level, 1 - smooth(0, DIE_S, f.dying))
        }
        const t = f.state.age + 100 * f.phase
        f.lumens = f.watts * FIRE_LM_PER_W * f.level * (0.9 + 0.1 * Math.sin(11.3 * t) * Math.sin(6.1 * t))
        if (f.level <= 0) continue
        f.distance = f.at.distanceTo(eye)
        measure(f)
        if (!f.door) {
          open.push(f)
          const candela = (f.lumens / (4 * Math.PI)) * scenePerLux(exposedFor)
          if (f.distance < 40 && (brightest.candela === 0 || candela * (4 + brightest.distance) > brightest.candela * (4 + f.distance))) {
            brightest.candela = candela
            brightest.distance = f.distance
            brightest.at.copy(f.at)
            brightest.at.y += 0.35
          }
        }
        // Without the finished picture to draw over (the low quality setting), every fire is a sprite.
        const limit = marching ? spriteBeyond(f.kind) : 0
        if (f.distance < limit) near.push(f)
        const share = limit ? smooth(0.8 * limit, limit, f.distance) : 1
        const shows = !f.door || (eye.x - f.at.x) * f.door.facing.x + (eye.z - f.at.z) * f.door.facing.z > 0
        if (share <= 0 || !shows || far === SPRITES) continue
        sprites ??= spriteMesh()
        const { iAt, iSize, iBend } = rows ?? (sprites.geometry.attributes as Record<string, T.InstancedBufferAttribute>)
        if (!far) sprites.position.copy(eye).round()
        iAt.setXYZW(far, f.at.x - sprites.position.x, f.at.y - sprites.position.y, f.at.z - sprites.position.z, t % 1000)
        iSize.setXYZW(far, f.width, f.height, strengthOf(f), dampOf(f.kind, f.state, rain))
        iBend.setXYZ(far++, f.lean * f.state.wind.x, f.lean * f.state.wind.z, share)
      }
      near.sort((a, b) => a.distance - b.distance)
      near.length = Math.min(near.length, MOST)
      rooms.fires = open
      if (!sprites) return
      if (sprites.parent !== scene) scene.add(sprites)
      sprites.visible = far > 0
      sprites.geometry.instanceCount = far
      if (far) for (const name of ['iAt', 'iSize', 'iBend']) sprites.geometry.attributes[name].needsUpdate = true
    },
    /** Say whether the renderer draws the near flames (post/index.ts), so a sprite stands in where it does not. */
    set marching(on: boolean) {
      marching = on
    },
    /**
     * Draw the near flames over a resolved world picture `width` by `height`, clipped by its depth.
     * Colour with alpha, premultiplied, or null when none is near. Leaves its own target bound.
     */
    march(renderer: T.WebGLRenderer, camera: T.PerspectiveCamera, depth: T.Texture, width: number, height: number) {
      if (!near.length) return null
      volumes ??= marcher()
      return volumes.draw(renderer, camera, depth, width, height)
    },
    /** Compile the near flames before the first is lit. */
    async warm(renderer: T.WebGLRenderer) {
      volumes ??= marcher()
      renderer.setRenderTarget(volumes.target)
      await renderer.compileAsync(volumes.boxes, new T.Camera())
    },
    dispose() {
      volumes?.dispose()
      volumes = undefined
      if (!sprites) return
      sprites.removeFromParent()
      sprites.material.dispose()
      sprites.geometry.dispose()
      sprites = undefined
    },
  }
}

export const fires = createFires()
