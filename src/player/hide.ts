import * as T from 'three'
import { clamp, random } from '../land'

const size = 512, half = size / 2
const bell = (x: number) => 1 / (1 + x * x)

// Superimpose scars and broken-in, burnished islands on fine leather grain.
function wearField(randomUnit: () => number) {
  const noise = new Float32Array(size * size)
  // Adjacent scanlines share both horizontal interpolations. Only the grid and
  // accumulated noise round to float32, never the intermediate rows.
  let top = new Float64Array(size), bottom = new Float64Array(size)
  function blendRow(offset: number, t: number) {
    for (let x = 0; x < size; x++) noise[offset + x] += top[x] * (1 - t) + bottom[x] * t
  }
  for (let pitch = 64; pitch > 1; pitch >>= 1) {
    const n = size / pitch
    const grid = new Float32Array(n * n)
    for (let i = 0; i < grid.length; i++) grid[i] = randomUnit() - 0.5
    for (let row = 0; row <= n; row++) {
      const start = (row & (n - 1)) * n
      for (let col = 0; col < n; col++) {
        const a = grid[start + col], b = grid[start + ((col + 1) & (n - 1))]
        for (let x = 0; x < pitch; x++) bottom[col * pitch + x] = a + (b - a) * (x / pitch)
      }
      if (row > 0) {
        const startY = (row - 1) * pitch
        for (let y = 0; y < pitch; y++) blendRow((startY + y) * size, y / pitch)
      }
      const spare = top
      top = bottom
      bottom = spare
    }
  }
  // At single-pixel pitch the random grid itself is the last layer.
  for (let i = 0; i < noise.length; i++) noise[i] += Math.fround(randomUnit() - 0.5)
  return noise
}

// A seam has a fixed cross-section and a repeating stitch along its length.
function welt(d: number, width: number) {
  if (Math.abs(d) > 6 * width) return
  const invW = 1 / width
  const ridge = bell(d * invW)
  const groove = bell((Math.abs(d) - 1.8 * width) / (width * 0.54))
  return {
    rise: ridge * 2 - groove * 0.94,
    light: ridge * 0.13 - groove * 0.34,
    thread: bell((d - 2.8 * width) * 1.9 * invW),
  }
}
const stitches = (along: number) => clamp(1.2 + Math.cos(along * 0.59) * 2)
const panelStitches = (along: number) => clamp(0.85 + Math.cos(along * 0.65) * 1.7)

// One pattern for both gloves. The fingers occupy the lower half of the
// atlas, the gauntlet and back the upper half. V follows the joint stations.
export function gloveFinish() {
  const randomUnit = random(1997)
  const noise = wearField(randomUnit)
  const height = new Float32Array(size * size)
  const color = new Uint8ClampedArray(height.length * 4)
  const normal = new Uint8Array(color.length)
  const rough = new Uint8Array(color.length)
  const wave = 2 * Math.PI / size
  const joints = [99, 170]
  // These shapes depend only on the column. The random wear still varies per texel.
  const columns = Array.from({ length: size }, (_, col) => {
    const x = col - half
    return {
      back: Math.max(0, Math.cos(x * wave)),
      finger: welt(Math.abs(x) - 106, 3.1),
      side: welt(Math.abs(x) - 126, 2.1),
      knuckles: joints.map(joint => 4 * Math.sin(x * wave * 3 + joint)),
      phase: 0.48 * Math.cos(x * wave * 9),
      shade: 0.28 * bell((Math.abs(x) - 130) / 26),
      gather: 2 * Math.sin(x * wave * 5),
      cuff: stitches(x * 1.25),
      panel: panelStitches(x),
    }
  })
  function paintRow(row: number) {
    const digit = row < half, y = row & (half - 1)
    const vertical = stitches(digit ? y * 1.4 : y)
    const panelThread = panelStitches(y)
    // The three cuff seams are far enough apart that only one can touch a row.
    const cuffWidth = 1.65
    const cuff = welt(y - 25, cuffWidth) ?? welt(y - 65, cuffWidth) ?? welt(y - 94, cuffWidth)
    const gatherScale = bell((y - 109) / 15)
    const t = (y - 105) / 69
    const end = Math.min(1, t * 12, (1 - t) * 12)
    for (let col = 0; col < size; col++) {
      const i = row * size + col, x = col - half
      const curve = columns[col], back = curve.back
      const grain = randomUnit() - 0.5
      const wear = noise[i]
      let h = grain * 0.48 + wear * 0.26
      let light = 0.78 + grain * 0.11 + wear * 0.15
      let thread = 0
      const side = digit ? curve.finger : curve.side
      if (side) {
        thread = side.thread * vertical
        h += side.rise + thread
        light += side.light
      }
      if (digit) {
        // Irregular fans of fine compression folds across both knuckles.
        for (let j = 0; j < joints.length; j++) {
          const d = y - joints[j] + curve.knuckles[j] + wear * 0.85
          const folds = Math.sin(0.71 * d + curve.phase) * bell(d / 12)
          h += folds * (0.45 + back * 0.68)
          light += folds * 0.15 + back * bell(d / 22) * 0.09
        }
        light -= curve.shade
      } else {
        if (y > 105 && y < 174) {
          for (let lane = -1; lane <= 1; lane++) {
            const d = x - lane * (26 + t * 22)
            h += end * 2.6 * bell(d / 5)
            const seam = welt(Math.abs(d) - 4, 1.15)
            if (seam) {
              const stitch = seam.thread * vertical
              h += seam.rise + stitch
              light += seam.light
              thread = Math.max(thread, stitch)
            }
          }
        }
        // Sew the reinforcement directly into the dorsal UVs. A rounded
        // rectangle follows the leather even at the edges of the hand.
        if (y > 145 && Math.abs(x) < 120) {
          const dx = Math.abs(x) - 72, dy = Math.abs(y - 202) - 19
          const edge = 14 - Math.hypot(Math.max(0, dx), Math.max(0, dy)) - Math.min(0, Math.max(dx, dy))
          const panel = clamp(0.5 + edge * 0.4)
          const stitch = bell((edge - 6) / 1.12) * (dx > dy ? panelThread : curve.panel)
          h += panel * 1.7 - 1.6 * bell(edge) - 0.78 * bell(edge - 6) + 1.35 * stitch
          light -= panel * 0.15 + 0.44 * bell(edge / 1.55) + 0.32 * bell((edge - 6) / 1.7)
          thread = Math.max(thread, stitch)
        }
        if (cuff) {
          const stitch = cuff.thread * curve.cuff
          h += cuff.rise + stitch
          light += cuff.light
          thread = Math.max(thread, stitch)
        }
        const gather = Math.sin(y * 0.72 + curve.gather + wear * 0.6) * gatherScale
        h += gather * 1.36
        light += gather * 0.14
      }
      height[i] = h
      const l = clamp(light, 0.25, 1.15)
      const o = i << 2
      color[o] = 228 * l + 120 * thread
      color[o + 1] = 213 * l + 176 * thread
      color[o + 2] = 187 * l + 245 * thread
      color[o + 3] = 255
      rough[o + 1] = clamp(164 - wear * 31 - back * 26 + grain * 19, 96, 226)
    }
  }
  for (let row = 0; row < size; row++) paintRow(row)
  const sizeMask = size - 1
  const lenMask = height.length - 1
  for (let i = 0; i < height.length; i++) {
    const x = i & sizeMask, y = i - x
    const dx = height[y + ((x + sizeMask) & sizeMask)] - height[y + ((x + 1) & sizeMask)]
    const dy = height[(i - size) & lenMask] - height[(i + size) & lenMask]
    const inv = 127 / Math.sqrt(dx * dx + dy * dy + 7.29)
    const o = i << 2
    normal[o] = 128 + dx * inv
    normal[o + 1] = 128 + dy * inv
    normal[o + 2] = 128 + 2.7 * inv
    normal[o + 3] = 255
  }
  function texture(data: Uint8Array) {
    const map = new T.DataTexture(data, size, size)
    map.wrapS = T.RepeatWrapping
    map.generateMipmaps = true
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.anisotropy = 4
    map.needsUpdate = true
    return map
  }
  return new T.MeshStandardMaterial({
    vertexColors: true, map: texture(new Uint8Array(color.buffer)), roughnessMap: texture(rough), normalMap: texture(normal),
  })
}
