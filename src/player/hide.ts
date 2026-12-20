import * as T from 'three'
import { clamp, random } from '../land'

// One pattern for both gloves. The fingers occupy the lower half of the
// atlas, the gauntlet and back the upper half. V follows the joint stations.
export function gloveFinish() {
  const size = 512, half = size / 2
  const randomUnit = random(1997)
  const height = new Float32Array(size * size)
  const color = new Uint8ClampedArray(height.length * 4)
  const normal = new Uint8Array(color.length)
  const rough = new Uint8Array(color.length)
  const wave = 2 * Math.PI / size
  const bell = (x: number) => 1 / (1 + x * x)
  // Superimpose scars and broken-in, burnished islands on fine leather grain.
  const noise = new Float32Array(size * size)
  const uTab = new Float32Array(size)
  const cTab = new Int32Array(size)
  const nTab = new Int32Array(size)
  for (let pitch = 64; pitch >= 1; pitch >>= 1) {
    const n = size / pitch
    const nMask = n - 1
    const grid = new Float32Array(n * n)
    for (let i = 0; i < grid.length; i++) grid[i] = randomUnit() - 0.5
    if (pitch === 1) {
      for (let i = 0; i < noise.length; i++) noise[i] += grid[i]
      continue
    }
    const invPitch = 1 / pitch
    for (let x = 0; x < size; x++) {
      const u = x * invPitch
      const col = u | 0
      uTab[x] = u - col
      cTab[x] = col
      nTab[x] = (col + 1) & nMask
    }
    for (let y = 0; y < size; y++) {
      const v = y * invPitch
      const row = v | 0
      const t = v - row
      const oneMinusT = 1 - t
      const a = row * n
      const b = ((row + 1) & nMask) * n
      const yOff = y * size
      for (let x = 0; x < size; x++) {
        const u = uTab[x]
        const col = cTab[x]
        const next = nTab[x]
        const r0 = grid[a + col] + (grid[a + next] - grid[a + col]) * u
        const r1 = grid[b + col] + (grid[b + next] - grid[b + col]) * u
        noise[yOff + x] += r0 * oneMinusT + r1 * t
      }
    }
  }
  const joints = [99, 170]
  const lanes = [-1, 0, 1]
  const seams = [25, 65, 94]
  let h = 0
  let light = 0
  let thread = 0
  function welt(d: number, along: number, width: number) {
    if (Math.abs(d) > 6 * width) return
    const invW = 1 / width
    const ridge = bell(d * invW)
    const groove = bell((Math.abs(d) - 1.8 * width) / (width * 0.54))
    const stitch = bell((d - 2.8 * width) * 1.9 * invW) * clamp(1.2 + Math.cos(along * 0.59) * 2)
    h += ridge * 2 - groove * 0.94 + stitch
    light += ridge * 0.13 - groove * 0.34
    if (stitch > thread) thread = stitch
  }
  const halfLen = height.length >>> 1
  const sizeMask = size - 1
  const halfMask = half - 1
  for (let i = 0; i < height.length; i++) {
    const x = (i & sizeMask) - half
    const y = (i >>> 9) & halfMask
    const digit = i < halfLen
    const grain = randomUnit() - 0.5
    const wear = noise[i]
    const back = Math.max(0, Math.cos(x * wave))
    h = grain * 0.48 + wear * 0.26
    light = 0.78 + grain * 0.11 + wear * 0.15
    thread = 0
    if (digit) {
      welt(Math.abs(x) - 106, y * 1.4, 3.1)
      // Irregular fans of fine compression folds across both knuckles.
      for (let j = 0; j < 2; j++) {
        const joint = joints[j]
        const d = y - joint + 4 * Math.sin(x * wave * 3 + joint) + wear * 0.85
        const folds = Math.sin(0.71 * d + 0.48 * Math.cos(x * wave * 9)) * bell(d / 12)
        h += folds * (0.45 + back * 0.68)
        light += folds * 0.15 + back * bell(d / 22) * 0.09
      }
      light -= 0.28 * bell((Math.abs(x) - 130) / 26)
    } else {
      welt(Math.abs(x) - 126, y, 2.1)
      if (y > 105 && y < 174) {
        const t = (y - 105) / 69
        const end = Math.min(1, t * 12, (1 - t) * 12)
        for (let j = 0; j < 3; j++) {
          const d = x - lanes[j] * (26 + t * 22)
          h += end * 2.6 * bell(d / 5)
          welt(Math.abs(d) - 4, y, 1.15)
        }
      }
      // Sew the reinforcement directly into the dorsal UVs. A rounded
      // rectangle follows the leather even at the edges of the hand.
      if (y > 145 && Math.abs(x) < 120) {
        const dx = Math.abs(x) - 72, dy = Math.abs(y - 202) - 19
        const edge = 14 - Math.hypot(Math.max(0, dx), Math.max(0, dy)) - Math.min(0, Math.max(dx, dy))
        const panel = clamp(0.5 + edge * 0.4)
        const along = dx > dy ? y : x
        const stitch = bell((edge - 6) / 1.12) * clamp(0.85 + Math.cos(along * 0.65) * 1.7)
        h += panel * 1.7 - 1.6 * bell(edge) - 0.78 * bell(edge - 6) + 1.35 * stitch
        light -= panel * 0.15 + 0.44 * bell(edge / 1.55) + 0.32 * bell((edge - 6) / 1.7)
        if (stitch > thread) thread = stitch
      }
      for (let j = 0; j < 3; j++) welt(y - seams[j], x * 1.25, 1.65)
      const gather = Math.sin(y * 0.72 + 2 * Math.sin(x * wave * 5) + wear * 0.6) * bell((y - 109) / 15)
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
