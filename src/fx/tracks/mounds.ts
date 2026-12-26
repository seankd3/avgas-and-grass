import * as T from 'three'
import { altitude, localPoint, strips } from '../../land'
import { bankHeight, bankShape, bankStep, bankWide, breadth, faces, lip, tail, type Bank, type Drifts, type Mound } from '../../sim/drifts'
import { trackLib, trackUniforms } from './shader'

/** Drifts are drawn this near the eye, m, and trees' only close by. */
const reach = 110, wood = 28, step = 9
/** Rows down the tail and out to the lip ahead, and the lines across them. */
const lee = [0, 0.05, 0.11, 0.18, 0.3, 0.45, 0.62, 0.8, 1], ahead = [0.5, 0.85, 1.3, 1.9, lip], lines = 9
const slots = 160, verts = (lee.length + ahead.length) * lines
/** The edges are tucked into the ground, m, so the mound meets it in a clean line. */
const tuck = 0.03
const bankAcross = [0, 0.3, 0.65, 1.1, 1.6, 2.1, bankWide]

/** Triangles for a sheet of rows and lines, facing up when the lines run to the right of the rows. */
function sheet(rows: number, across: number, first: number, out: number[]) {
  for (let i = 0; i < rows - 1; i++)
    for (let j = 0; j < across - 1; j++) {
      const a = first + i * across + j, b = a + across
      out.push(a, a + 1, b, a + 1, b + 1, b)
    }
}
/** Normals of one sheet, from the points beside each. */
function slopes(p: Float32Array, n: Float32Array, rows: number, across: number, first: number) {
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < across; j++) {
      const at = (a: number, b: number) => 3 * (first + Math.max(0, Math.min(rows - 1, a)) * across + Math.max(0, Math.min(across - 1, b)))
      const e = at(i, j + 1), w = at(i, j - 1), s = at(i + 1, j), t = at(i - 1, j), k = at(i, j)
      const ax = p[e] - p[w], ay = p[e + 1] - p[w + 1], az = p[e + 2] - p[w + 2]
      const bx = p[s] - p[t], by = p[s + 1] - p[t + 1], bz = p[s + 2] - p[t + 2]
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx
      const size = (Math.hypot(x, y, z) || 1) * (y < 0 ? -1 : 1)
      n[k] = x / size
      n[k + 1] = y / size || 1
      n[k + 2] = z / size
    }
}

/** The terrain's snow tone, with the same tracks pressed into it. */
function snowMaterial() {
  const material = new T.MeshLambertMaterial({ color: new T.Color(0.67, 0.74, 0.82) })
  material.customProgramCacheKey = () => 'snow-mounds'
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, trackUniforms)
    shader.vertexShader = 'varying vec3 moundAt;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nmoundAt = position;')
    shader.fragmentShader = 'varying vec3 moundAt;\n' + trackLib + shader.fragmentShader
      .replace('#include <normal_fragment_begin>', `
        #include <normal_fragment_begin>
        vec4 track = vec4(0.);
        vec3 trackShape = vec3(0.);
        vec2 trackDx = dFdx(moundAt.xz), trackDy = dFdy(moundAt.xz);
        float trackNear = trackShare(trackRing[0],moundAt.xz);
        trackRead(0.,trackRing[0],trackNear,moundAt.xz,trackDx,trackDy,track,trackShape);
        trackRead(1.,trackRing[1],trackShare(trackRing[1],moundAt.xz)*(1.-trackNear),moundAt.xz,trackDx,trackDy,track,trackShape);
        if(track!=vec4(0.)){
          vec3 up = inverseTransformDirection(normal,viewMatrix);
          up.xz -= trackShape.xy*up.y;
          normal = normalize((viewMatrix*vec4(up,0.)).xyz);
          diffuseColor.rgb *= mix(vec3(1.),vec3(.80,.86,.93)*(1.-.3*smoothstep(0.,.07,-trackShape.z)),clamp(track.b,0.,1.));
        }`)
  }
  return material
}

/**
 * Draws the drifts and the ploughed banks near the eye. Everything is one mesh of fixed places, each
 * filled once and left alone until the weather, the airplane or the neighbourhood changes.
 */
export function createMounds(scene: T.Scene, drifts: Drifts) {
  const material = snowMaterial()
  const make = (count: number, index: number[]) => {
    const geometry = new T.BufferGeometry()
    for (const name of ['position', 'normal']) geometry.setAttribute(name, new T.BufferAttribute(new Float32Array(3 * count), 3).setUsage(T.DynamicDrawUsage))
    geometry.setIndex(index)
    geometry.boundingSphere = new T.Sphere(new T.Vector3(), 1)
    const mesh = new T.Mesh(geometry, material)
    mesh.name = 'snow-mounds'
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    mesh.visible = false
    scene.add(mesh)
    return { mesh, geometry, position: geometry.getAttribute('position') as T.BufferAttribute, normal: geometry.getAttribute('normal') as T.BufferAttribute }
  }
  const index: number[] = []
  for (let k = 0; k < slots; k++) {
    sheet(lee.length, lines, k * verts, index)
    sheet(ahead.length, lines, k * verts + lee.length * lines, index)
  }
  const drawn = make(slots * verts, index)
  let banks: ReturnType<typeof make> | undefined, strip: (typeof strips)[number] | undefined, bankVersion = -1

  /** The mound each thing has in the picture and its place there, and those still to be shaped. */
  const shown = new Map<string, { m: Mound; slot: number }>(), free = Array.from({ length: slots }, (_, k) => slots - 1 - k)
  let queue: Mound[] = [], next = 0, version = -1
  const middle = new T.Vector3(Infinity, 0, 0), found = new Set<Mound>(), edge: [number, number] = [0, 0]
  function gather(eye: T.Vector3, above: number) {
    found.clear()
    const add = (m: Mound) => found.add(m)
    for (let x = -reach; x <= reach; x += 27.5) for (let z = -reach; z <= reach; z += 27.5) drifts.around(eye.x + x, eye.z + z, add, false)
    if (above < 25) for (let x = -wood; x <= wood; x += 14) for (let z = -wood; z <= wood; z += 14) drifts.around(eye.x + x, eye.z + z, add)
    const name = ({ o }: Mound) => `${o.x},${o.y},${o.z}`
    const far = (m: Mound) => (m.o.x - eye.x) ** 2 + (m.o.z - eye.z) ** 2
    const near = new Map([...found].filter(m => far(m) < reach ** 2).sort((a, b) => far(a) - far(b)).slice(0, slots).map(m => [name(m), m]))
    for (const [key, { slot }] of shown)
      if (!near.has(key)) {
        ;(drawn.position.array as Float32Array).fill(0, 3 * slot * verts, 3 * (slot + 1) * verts)
        touched(slot)
        shown.delete(key)
        free.push(slot)
      }
    // One that is already drawn stays as it was until its new shape is ready.
    queue = []
    next = 0
    for (const [key, m] of near) {
      const old = shown.get(key)
      if (old?.m === m) continue
      shown.set(key, { m, slot: old?.slot ?? free.pop()! })
      queue.push(m)
    }
    places = queue.map(m => shown.get(name(m))!.slot)
  }
  let places: number[] = []
  function touched(slot: number) {
    for (const a of [drawn.position, drawn.normal]) {
      a.addUpdateRange(3 * slot * verts, 3 * verts)
      a.needsUpdate = true
    }
  }
  function sheetOf(m: Mound, rows: readonly number[], first: number, back: boolean) {
    const p = drawn.position.array as Float32Array
    for (let i = 0; i < rows.length; i++)
      for (let j = 0; j < lines; j++) {
        // Lines run the same way across both sheets, and rows always away from the thing.
        const v = breadth(m, back ? rows[i] : 0) * (2 * j / (lines - 1) - 1) * (back ? 1 : -1)
        faces(m, v, edge)
        const u = back ? edge[1] + rows[i] * tail * m.size : edge[0] - rows[i] * m.size
        const x = m.o.x + u * m.dx - v * m.dz, z = m.o.z + u * m.dz + v * m.dx, k = 3 * (first + i * lines + j)
        const pile = drifts.heaped(m, x, z)
        p[k] = x
        p[k + 1] = altitude(x, z) + (pile > 0.004 ? pile : -tuck)
        p[k + 2] = z
      }
    slopes(p, drawn.normal.array as Float32Array, rows.length, lines, first)
  }
  function fill() {
    // A few at a time, so a storm at a village never costs a whole frame.
    for (let n = 0; n < 3 && next < queue.length; n++, next++) {
      const first = places[next] * verts
      sheetOf(queue[next], lee, first, true)
      sheetOf(queue[next], ahead, first + lee.length * lines, false)
      touched(places[next])
    }
  }

  /** The banks of the nearest lived-in strip, from end to end, so they show from the air. */
  function heap(eye: T.Vector3) {
    // Nothing is heaped until snow is cleared, and nothing is looked up for it.
    if (!bankHeight(drifts.snow.fresh)) {
      if (banks) banks.mesh.visible = false
      bankVersion = -1
      return
    }
    const s = strips.find(s => (s.x - eye.x) ** 2 + (s.z - eye.z) ** 2 < 2500 ** 2 && drifts.bank(s, 1))
    if (s === strip && bankVersion === drifts.version) return
    bankVersion = drifts.version
    const high = s ? bankHeight(drifts.snow.fresh) : 0, across = bankAcross.length
    if (s !== strip) {
      strip = s
      banks?.mesh.removeFromParent()
      banks?.geometry.dispose()
      banks = undefined
    }
    if (!s || !high) {
      if (banks) banks.mesh.visible = false
      return
    }
    const sides = [-1, 1].map(side => drifts.bank(s, side)) as Bank[], rows = sides[0].share.length
    if (!banks) {
      const index: number[] = []
      for (const k of [0, 1])
        for (let i = 0; i < rows - 1; i++)
          if (sides[k].share[i] || sides[k].share[i + 1]) sheet(2, across, (k * rows + i) * across, index)
      banks = make(2 * rows * across, index)
      banks.geometry.boundingSphere!.set(new T.Vector3(s.x, s.y, s.z), s.length / 2 + s.width)
      ground = Float32Array.from({ length: 2 * rows * across }, (_, n) => {
        const { x, z } = spot(sides[Math.floor(n / rows / across)], Math.floor(n / across) % rows, n % across)
        return altitude(x, z)
      })
    }
    const p = banks.position.array as Float32Array
    sides.forEach((bank, k) => {
      for (let i = 0; i < rows; i++)
        for (let j = 0; j < across; j++) {
          const n = (k * rows + i) * across + j, { x, z } = spot(bank, i, j), pile = high * bank.share[i] * bankShape(bankAcross[k ? j : across - 1 - j])
          p[3 * n] = x
          p[3 * n + 1] = ground[n] + (pile > 0.004 ? pile : -tuck)
          p[3 * n + 2] = z
        }
      slopes(p, banks!.normal.array as Float32Array, rows, across, k * rows * across)
    })
    banks.position.needsUpdate = banks.normal.needsUpdate = true
    banks.mesh.visible = true
  }
  let ground = new Float32Array()
  /** Lines run left to right along the strip on both sides, so the snow faces up. */
  function spot({ s, side }: Bank, i: number, j: number) {
    const out = bankAcross[side > 0 ? j : bankAcross.length - 1 - j]
    return localPoint(s, side * (s.width / 2 + out), (i + 0.5) * bankStep - s.length / 2)
  }

  return {
    update(eye: T.Vector3) {
      heap(eye)
      // Too high to see a drift behind a shed, or nothing to drift.
      const { fresh, blowX, blowZ } = drifts.snow, snowy = fresh > 0.03 && Math.hypot(blowX, blowZ) >= 0.15
      const above = snowy ? eye.y - altitude(eye.x, eye.z) : 0, blown = snowy && above < 150
      drawn.mesh.visible = blown
      if (!blown) return
      if (version !== drifts.version || (eye.x - middle.x) ** 2 + (eye.z - middle.z) ** 2 > Math.max(step, 0.3 * above) ** 2) {
        version = drifts.version
        middle.copy(eye)
        drawn.geometry.boundingSphere!.set(middle, reach + 40)
        gather(eye, above)
      }
      if (next < queue.length) fill()
      drawn.mesh.visible = shown.size > 0
    },
    dispose() {
      for (const m of [drawn, banks]) {
        m?.mesh.removeFromParent()
        m?.geometry.dispose()
      }
      material.dispose()
    },
  }
}
