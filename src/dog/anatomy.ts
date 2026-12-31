import * as T from 'three'
import { noise, random, smooth } from '../land'
import { Coat, type Point } from '../wildlife/coat'
import { DetailedCoat, eye, nose } from './detail'

const charcoal = 0x302d30, sable = 0x967353, tan = 0xc49768, cream = 0xf3e3c5, black = 0x181519
const pale = new T.Color(cream), dark = new T.Color(charcoal), gold = new T.Color(tan), fawn = new T.Color(sable)

export function ruff() {
  const coat = new DetailedCoat(p => {
    // Pressed in under the leather, and standing out again over both its edges.
    const tuck = smooth(0.017, 0.009, Math.abs(p.y - 0.121))
    const scale = 1 - tuck * Math.max(0, 1 - 0.092 / Math.hypot(p.x, p.z))
    p.x *= scale
    p.z *= scale
  })
  coat.loft([
    [0.23, 0, 0.048, 0.057, sable],
    [0.158, 0, 0.091, 0.093, sable],
    [0.139, 0, 0.099, 0.1, sable],
    [0.119, 0, 0.088, 0.088, charcoal],
    [0.083, 0, 0.11, 0.115, sable],
    [0.036, 0, 0.126, 0.129, sable],
    [-0.053, 0, 0.089, 0.097, cream],
  ], 0.023, true, (p, n, c) => {
    c.lerp(pale, smooth(-0.22, 0.6, n.z + 0.17 * Math.sin(p.x * 81)))
    // Down its sides and back it runs into the dark of the shoulders.
    c.lerp(dark, 0.85 * smooth(0.08, 0, p.y + 0.05 * n.z + 0.015 * Math.sin(p.x * 57 + p.z * 31)) * smooth(0.5, -0.1, n.z))
    c.multiplyScalar(0.51 + 0.49 * smooth(0.01, 0.048, Math.abs(p.y - 0.12)))
  }, false, { density: 1.9, strand: 0.026 })

  // Rolled edges sit proud of the leather, which lies close on the neck.
  const band = [
    [0.105, 0.088, 0x331c16], [0.105, 0.1, 0x4a2417], [0.107, 0.102, 0x985638],
    [0.11, 0.1015, 0x69341e], [0.132, 0.0985, 0x572b1b], [0.135, 0.0985, 0x8c5033],
    [0.137, 0.0965, 0x4c2416], [0.137, 0.084, 0x35190e],
  ]
  coat.rings(48, band.length, 'rim', (i, a) => {
    const [y, r, color] = band[i]
    return [[r * Math.cos(a), y, r * Math.sin(a)], new T.Color(color), 0.31]
  })
  const seam = (a: number): Point => [0.1011 * Math.sin(a), 0.113, 0.1011 * Math.cos(a)]
  for (let i = 0; i < 40; i++) {
    const a = i * Math.PI / 20
    coat.tine(seam(a), seam(a + 0.098), 0.00067, 0.00067, 0xd3b587)
  }
  for (const s of [-1, 1])
    coat.oval([s * 0.04, 0.124, 0.091], [0.004, 0.004, 0.003], 0xad8346, 0, 0, 0.65, [10, 6])
  coat.sweep([[0, 0.118, 0.098], [0, 0.109, 0.11], [0, 0.096, 0.119], [0, 0.093, 0.112]],
    [0.002, 0.002, 0.002, 0.002], 0x987133, 0, 0.65, undefined, 6)
  coat.oval([0, 0.084, 0.119], [0.016, 0.017, 0.003], 0xd9aa4a, -0.4, 0, 0.78, [18, 8])
  // The ruff above falls over the upper edge, in locks, and hides most of it at the back and sides.
  const rng = random(4471), shade = new T.Color()
  coat.hairs(1500, () => {
    const a = rng() * 2 * Math.PI, s = Math.sin(a), c = Math.cos(a), lock = noise(a * 9 + 5, 2.5), high = 0.137 + 0.019 * rng()
    const falls = (0.013 + 0.013 * lock + 0.007 * rng()) * (1 - 0.35 * smooth(0.7, 1, c)) + high - 0.137, r = 0.097 - 0.25 * (high - 0.139), aside = a + 0.09 * (lock - 0.5) + 0.05 * (rng() - 0.5)
    const out = r + 0.009 + 0.004 * rng()
    shade.set(sable).lerp(pale, smooth(-0.22, 0.6, c + 0.3 * (rng() - 0.5))).multiplyScalar(0.72 + 0.4 * rng())
    return { root: [r * s, high, r * c], tip: [out * Math.sin(aside), high - falls, out * Math.cos(aside)], out: [s, 0.35, c], color: shade, wide: 0.0016 + 0.0012 * rng() }
  })
  return coat
}

export function skull() {
  const head = new DetailedCoat(p => {
    const socket = Math.hypot((Math.abs(p.x) - 0.054) / 0.026, (p.y - 0.016) / 0.021)
    p.z -= 0.014 * smooth(1, 0.6, socket) * smooth(0.041, 0.068, p.z)
    // Hold the guard hairs back from the nostrils and mouth.
    p.z -= 0.009 * smooth(0.18, 0.207, p.z) * smooth(-0.04, -0.022, p.y)
    if (p.z > 0.13 && p.y < -0.061) p.y = -0.061 + (p.y + 0.061) * 0.18
  })
  head.loft([
    [-0.094, 0, 0.012, 0.019, sable],
    [-0.047, 0.003, 0.089, 0.096, charcoal],
    [0.016, 0.002, 0.104, 0.103, sable],
    [0.052, 0.001, 0.099, 0.094, tan],
    [0.074, -0.005, 0.083, 0.077, tan],
    [0.087, -0.011, 0.066, 0.059, tan],
    [0.106, -0.017, 0.055, 0.045, cream],
    [0.139, -0.022, 0.052, 0.041, cream],
    [0.176, -0.025, 0.045, 0.036, cream],
    [0.197, -0.029, 0.032, 0.029, 0xbca688],
    [0.204, -0.032, 0.009, 0.017, black],
  ], 0.012, false, (p, n, c) => {
    const x = Math.abs(p.x)
    const fleck = noise(p.x * 64, p.y * 48 - p.z * 34) - 0.5
    const rise = p.y - 0.21 * (x - 0.054) + fleck * 0.009
    const mask = Math.hypot((x - 0.057) / 0.044, (rise - 0.018) / 0.036)
    const brow = Math.hypot((x - 0.055) / 0.026, (rise - 0.045) / 0.016)
    const blaze = smooth(0.019, 0.004, x + fleck * 0.007) * smooth(-0.008, 0.087, p.z)
    c.lerp(dark, smooth(0.018, 0.055, rise))
    c.lerp(pale, Math.max(blaze, smooth(0.004, -0.025, rise)))
    c.lerp(dark, smooth(1.38, 0.4, mask) * smooth(0.017, 0.06, p.z))
    c.lerp(gold, smooth(1.36, 0.35, brow) * smooth(0.032, 0.066, p.z))
    if (p.z > 0.094) {
      c.lerp(gold, smooth(0.31, 1, n.y) * 0.68)
      c.lerp(dark, smooth(-0.047, -0.061, p.y) * smooth(0.1, 0.133, p.z))
    }
    // The pale cheek ends in the colour of the neck behind it.
    c.lerp(fawn, smooth(0.05, -0.02, p.z + fleck * 0.05) * smooth(0.02, -0.02, rise))
    c.lerp(dark, smooth(0.193, 0.204, p.z) * smooth(0.007, 0.001, x))
    c.multiplyScalar(0.92 + 0.32 * fleck)
  }, false, { sides: 48, strand: 0.045 })
  nose(head)
  head.oval([0, -0.054, 0.142], [0.046, 0.011, 0.058], black, -0.04, 0, 0.35)
  head.sweep([[0, -0.026, 0.204], [0, -0.038, 0.203], [0, -0.05, 0.199], [0, -0.058, 0.185]],
    [0.002, 0.001, 0.001, 0.002], 0x473532, 0, 0.32, undefined, 6)
  for (const s of [-1, 1]) {
    eye(head, s)
    // Paired whisker pads above the dark lip. Leave the philtrum clear.
    head.oval([s * 0.015, -0.036, 0.167], [0.032, 0.024, 0.039], 0xd9c6aa)
    for (let i = 0; i < 5; i++) {
      const y = -0.03 - i * 0.004, z = 0.157 + i * 0.006
      head.sweep([[s * 0.04, y, z], [s * 0.063, y + 0.001, z], [s * (0.102 - i * 0.004), y - 0.014, z - 0.021 + 0.006 * i]],
        [0.00055, 0.00036, 0.00008], 0x938372, 0, 0.25, undefined, 4)
    }
  }
  return head
}

export function ear() {
  // Curl both edges forward. The normal follows the slope of the cup.
  const e = new DetailedCoat((p, n) => {
    p.z += 16 * p.x * p.x
    n.x -= 32 * p.x * n.z
    n.normalize()
  })
  const lining = new T.Color(0x76463a)
  e.loft([
    [0.116, -0.013, 0.002, 0.002, black],
    [0.099, -0.01, 0.014, 0.009, charcoal],
    [0.049, 0, 0.035, 0.018, sable],
    [0.014, 0, 0.041, 0.025, charcoal],
    [-0.018, -0.003, 0.025, 0.023, sable],
  ], 0.009, true, (p, n, c) => {
    if (n.z <= 0) return
    const rim = smooth(0.38, 0.78, n.z) * smooth(0.003, 0.041, p.y)
    const inside = smooth(0.84, 0.98, n.z) * smooth(0.099, 0.071, p.y)
    c.lerp(pale, 0.58 * rim * smooth(0.116, 0.078, p.y)).lerp(lining, inside)
    c.multiplyScalar(1 - inside * 0.58 * smooth(0.068, 0.024, p.y))
  })
  return e
}

export function jaw() {
  const j = new Coat()
  j.loft([
    [-0.024, -0.009, 0.024, 0.012, sable],
    [0.018, -0.01, 0.041, 0.021, 0xd8c3a6],
    [0.084, -0.014, 0.036, 0.019, cream],
    [0.116, -0.012, 0.028, 0.014, 0xe2cfb5],
    [0.129, -0.007, 0.001, 0.001, 0x705c47],
  ], 0.004, false, (p, n, c) => c.lerp(dark, smooth(-0.012, -0.006, p.y)), false, { sides: 16, density: 0.5 })
  j.oval([0, -0.004, 0.063], [0.04, 0.009, 0.069], black, 0, 0, 0.35)
  j.oval([0, 0.002, 0.079], [0.027, 0.007, 0.061], 0xa65359, 0.065, 0, 0.43)
  return j
}

export function brush() {
  const tail = new Coat()
  tail.loft([
    [-0.01, 0, 0.036, 0.039, charcoal],
    [0.11, 0, 0.048, 0.052, sable],
    [0.25, 0, 0.061, 0.068, sable],
    [0.35, 0, 0.042, 0.049, cream],
    [0.43, 0, 0.004, 0.005, cream],
  ], 0.034, false, (p, n, c) => {
    c.lerp(dark, smooth(-0.12, 0.76, n.y) * smooth(0.34, 0.17, p.z))
    c.lerp(pale, smooth(0, -0.9, n.y))
  })
  return tail
}
