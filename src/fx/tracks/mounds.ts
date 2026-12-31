import * as T from 'three'
import { altitude, localPoint, stripDistance, stripsBy, surveyAltitude, type Strip } from '../../land'
import { dress, pave } from '../../env/patch'
import { lieAt, type Lie } from '../../sim/lie'
import { bankHeight, bankStep, bankWide, breadth, faces, lip, tail, type Bank, type Drifts, type Mound } from '../../sim/drifts'

/** Drifts are drawn this near the eye, m, and trees' only close by. */
const reach = 110, wood = 28, step = 9
/** Rows down the tail and out to the lip ahead, and the lines across them. */
const lee = [0, 0.05, 0.11, 0.18, 0.3, 0.45, 0.62, 0.8, 1], ahead = [0.5, 0.85, 1.3, 1.9, lip], lines = 9
const slots = 160, verts = (lee.length + ahead.length) * lines
/** Heaps run out to nothing, then slip just under the ground, m. It has the same tone there, so no edge shows. */
const tuck = 0.012
const bankAcross = [0, 0.2, 0.4, 0.6, 0.85, 1.15, 1.5, 2, bankWide]
/** Rows of a bank for each step its shape is worked out in, fine enough for its lumps, and how many are shaped in a frame. */
const finer = 5, laid = 16

/** Triangles for a sheet of rows and lines, facing up when the lines run to the right of the rows. */
function sheet(rows: number, across: number, first: number, out: number[], stride = across) {
  for (let i = 0; i < rows - 1; i++)
    for (let j = 0; j < across - 1; j++) {
      const a = first + i * stride + j, b = a + stride
      out.push(a, a + 1, b, a + 1, b + 1, b)
    }
}
/** Normals of one sheet, from the points beside each. */
function slopes(p: Float32Array, n: Float32Array, rows: number, across: number, first: number, stride = across, from = 0) {
  for (let i = from; i < rows; i++)
    for (let j = 0; j < across; j++) {
      const at = (a: number, b: number) => 3 * (first + Math.max(0, Math.min(rows - 1, a)) * stride + Math.max(0, Math.min(across - 1, b)))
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

/**
 * Draws the drifts and the ploughed banks near the eye. Everything is one mesh of fixed places, each
 * filled once and left alone until the weather, the airplane or the neighbourhood changes. They wear
 * the ground's own material, so their tone, grain, tracks and light are the ground's.
 */
export function createMounds(scene: T.Scene, material: T.Material, drifts: Drifts) {
  const make = (count: number, index: number[]) => {
    const geometry = new T.BufferGeometry()
    const [position, normal, biome, grove, lie, airfield] = [['position', 3], ['normal', 3], ['biome', 4], ['grove', 4], ['lie', 4], ['airfield', 4]].map(([name, size]) => {
      const a = new T.BufferAttribute(new Float32Array(+size * count), +size).setUsage(T.DynamicDrawUsage)
      geometry.setAttribute(String(name), a)
      return a
    })
    geometry.setIndex(index)
    geometry.boundingSphere = new T.Sphere(new T.Vector3(), 1)
    const mesh = new T.Mesh(geometry, material)
    mesh.name = 'snow-mounds'
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    mesh.visible = false
    scene.add(mesh)
    return { mesh, geometry, position, normal, biome, grove, lie, airfield }
  }
  type Sheets = ReturnType<typeof make>
  const land: Lie = [0, 0, 0]
  /** Stand one vertex on the ground under `pile` metres of snow. What grows there is told by `from`, a vertex close by. */
  function stand({ position, biome, grove, lie, airfield }: Sheets, n: number, x: number, z: number, pile: number, from: number) {
    const y = surveyAltitude(x, z), k = 4 * n
    position.setXYZ(n, x, y + pile - tuck, z)
    if (from === n) dress(x, z, y, 0, 1, 0, biome.array as Float32Array, grove.array as Float32Array, k)
    else {
      ;(biome.array as Float32Array).copyWithin(k, 4 * from, 4 * from + 4)
      ;(grove.array as Float32Array).copyWithin(k, 4 * from, 4 * from + 4)
    }
    lieAt(x, z, land)
    lie.setXYZW(n, land[0] / 4, land[1] / 4, land[2] / 4, 0)
    const s = stripsBy(x, z).find(s => !s.staked && Math.abs(x - s.x) < 700 && Math.abs(z - s.z) < 700 && stripDistance(s, x, z) < 80)
    if (s) pave(x, z, s, airfield.array as Float32Array, k)
    else airfield.setXYZW(n, 0, 0, 0, 0)
  }
  function send(sheets: Sheets, first: number, count: number) {
    for (const a of [sheets.position, sheets.normal, sheets.biome, sheets.grove, sheets.lie, sheets.airfield]) {
      a.addUpdateRange(a.itemSize * first, a.itemSize * count)
      a.needsUpdate = true
    }
  }
  const index: number[] = []
  for (let k = 0; k < slots; k++) {
    sheet(lee.length, lines, k * verts, index)
    sheet(ahead.length, lines, k * verts + lee.length * lines, index)
  }
  const drawn = make(slots * verts, index)
  let banks: Sheets | undefined, strip: Strip | undefined, bankVersion = -1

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
        send(drawn, slot * verts, verts)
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
  function sheetOf(m: Mound, rows: readonly number[], first: number, back: boolean) {
    for (let i = 0; i < rows.length; i++)
      for (let j = 0; j < lines; j++) {
        // Lines run the same way across both sheets, and rows always away from the thing.
        const v = breadth(m, back ? rows[i] : 0) * (2 * j / (lines - 1) - 1) * (back ? 1 : -1)
        faces(m, v, edge)
        const u = back ? edge[1] + rows[i] * tail * m.size : edge[0] - rows[i] * m.size
        const x = m.o.x + u * m.dx - v * m.dz, z = m.o.z + u * m.dz + v * m.dx
        stand(drawn, first + i * lines + j, x, z, drifts.heaped(m, x, z), first)
      }
    slopes(drawn.position.array as Float32Array, drawn.normal.array as Float32Array, rows.length, lines, first)
  }
  function fill() {
    // A few at a time, so a storm at a village never costs a whole frame.
    for (let n = 0; n < 3 && next < queue.length; n++, next++) {
      const first = places[next] * verts
      sheetOf(queue[next], lee, first, true)
      sheetOf(queue[next], ahead, first + lee.length * lines, false)
      send(drawn, first, verts)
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
    const s = stripsBy(eye.x, eye.z).find(s => (s.x - eye.x) ** 2 + (s.z - eye.z) ** 2 < 2500 ** 2 && drifts.bank(s, 1))
    if (s !== strip) {
      strip = s
      banks?.mesh.removeFromParent()
      banks?.geometry.dispose()
      banks = undefined
    }
    if (!s) return
    const across = bankAcross.length, rows = Math.floor(s.length / bankStep) * finer
    if (!banks) {
      const index: number[] = []
      ends = [0]
      for (let i = 0; i < rows - 1; i++) {
        for (const side of [-1, 1]) {
          const { share } = drifts.bank(s, side)!, at = Math.floor(i / finer)
          if (share[at - 1] || share[at] || share[at + 1]) sheet(2, across, (2 * i + (side > 0 ? 1 : 0)) * across, index, 2 * across)
        }
        ends.push(index.length)
      }
      banks = make(2 * rows * across, index)
      banks.geometry.boundingSphere!.set(new T.Vector3(s.x, s.y, s.z), s.length / 2 + s.width)
      whole = false
    }
    if (bankVersion !== drifts.version) {
      bankVersion = drifts.version
      row = 0
    }
    if (row >= rows) return
    // A few rows a frame. While it is first laid only those show, and later the old shape stays until it is reached.
    const from = row
    row = Math.min(rows, row + laid)
    for (let i = from; i < row; i++)
      for (const k of [0, 1])
        for (let j = 0; j < across; j++) {
          const first = (2 * i + k) * across, side = k ? 1 : -1
          // From the strip's right to its left, so that the snow faces up.
          const { x, z } = localPoint(s, side * (s.width / 2 + bankAcross[k ? across - 1 - j : j]), (i + 0.5) * bankStep / finer - s.length / 2)
          stand(banks, first + j, x, z, drifts.banked(x, z), first)
        }
    for (const k of [0, 1]) slopes(banks.position.array as Float32Array, banks.normal.array as Float32Array, row, across, k * across, 2 * across, Math.max(0, from - 1))
    const back = Math.max(0, from - 1)
    send(banks, 2 * back * across, 2 * (row - back) * across)
    whole ||= row === rows
    banks.geometry.setDrawRange(0, whole ? Infinity : ends[row - 1])
    banks.mesh.visible = true
  }
  /** How far the banks are shaped, whether they have been once through, and where each row's triangles end. */
  let row = 0, whole = false, ends: number[] = []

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
    },
  }
}
