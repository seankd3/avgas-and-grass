export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(n, hi))
export const blend = (a: number, b: number, t: number) => a + (b - a) * t
export function smooth(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
export function random(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
export const strips = [
  { name: 'Spruce Creek', x: 0, z: -190, length: 500, width: 34, y: 8 },
  { name: 'Otter Bar', x: 110, z: -2470, length: 410, width: 36, y: 3.8 },
]
export function runway(x: number, z: number) {
  return strips.find((s) => Math.abs(x - s.x) < s.width / 2 && Math.abs(z - s.z) < s.length / 2)
}
export const river = (z: number) => 258 + 110 * Math.sin(z * 0.0046 + 1.3) + 61 * Math.sin(z * 0.009)
export const waterWidth = (z: number) => 62 + 23 * Math.cos(z * 0.007)
export const bank = (x: number, z: number) => Math.abs(x - river(z)) - waterWidth(z)
const hash = (x: number, z: number) => {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}
export function noise(x: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(z),
    a = smooth(0, 1, x - i),
    b = smooth(0, 1, z - j)
  return blend(blend(hash(i, j), hash(i + 1, j), a), blend(hash(i, j + 1), hash(i + 1, j + 1), a), b)
}
export function apron(x: number, z: number) {
  return Math.max(Math.abs(x + 44) - 41, Math.abs(z + 5) - 71)
}

// Fold and rotate successive ridges so the range breaks into spurs and gullies.
function range(x: number, z: number, edge: number) {
  let u = x / 1350 + noise(x / 670, z / 670) * 0.24
  let v = z / 1350 + noise(z / 730, x / 730) * 0.24
  let relief = 0,
    weight = 1,
    amplitude = 1
  for (let i = 0; i < 6; i++) {
    const ridge = 1 - Math.abs(noise(u, v) * 2 - 1)
    relief += amplitude * ridge * ridge * weight
    weight = clamp(ridge * 1.42)
    const next = 1.66 * u - 1.23 * v + 14
    v = 1.23 * u + 1.66 * v + 7
    u = next
    amplitude *= 0.46
  }
  const rise = Math.min(edge, 3300)
  return rise * (0.08 + noise(x / 1750, z / 1750) * 0.15) + Math.min(660, rise * 0.19) * relief
}

export function altitude(x: number, z: number) {
  const d = bank(x, z)
  const edge = Math.max(0, Math.abs(x - 90) - 490, Math.abs(z + 1200) - 2040)
  const hills = smooth(42, 290, Math.abs(x - 50))
  let y =
    6 +
    noise(x / 64, z / 64) * 3 +
    hills * (noise(x / 175, z / 175) * 56 + noise(x / 45, z / 45) * 5)
  if (edge > 0) y += range(x, z, edge)
  y = blend(clamp(d * 0.16, -4, 4), y, Math.max(smooth(12, 96, d), smooth(0, 700, edge)))
  for (const s of strips) {
    const distance = Math.max(Math.abs(x - s.x) - s.width / 2, Math.abs(z - s.z) - s.length / 2)
    y = blend(s.y, y, smooth(8, 64, s === strips[0] ? Math.min(apron(x, z), distance) : distance))
  }
  return y
}
