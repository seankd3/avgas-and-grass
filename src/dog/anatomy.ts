import * as T from 'three'
import { smooth } from '../math'
import { Coat, type Point } from '../wildlife/coat'

const charcoal = 0x302d30, sable = 0x967353, tan = 0xc49768, cream = 0xf3e3c5, black = 0x181519
const pale = new T.Color(cream), dark = new T.Color(charcoal)

export function body() {
  const coat = new Coat()
  // Hip to withers. Tuck the abdomen up behind the deep rib cage.
  coat.loft([
    [-0.115, 0, 0.014, 0.025, sable],
    [-0.075, 0, 0.089, 0.106, sable],
    [0.012, 0.005, 0.115, 0.125, tan],
    [0.123, 0.014, 0.093, 0.105, sable],
    [0.235, -0.004, 0.103, 0.134, sable],
    [0.34, -0.011, 0.122, 0.157, tan],
    [0.418, -0.004, 0.112, 0.154, tan],
    [0.481, 0, 0.082, 0.128, cream],
    [0.516, 0.016, 0.008, 0.018, cream],
  ], 0.031, false, (p, n, c) => {
    const bib = smooth(0.31, 0.5, p.z)
    c.lerp(dark, smooth(-0.15, 0.51, n.y + 0.13 * Math.cos(p.z * 17)))
    c.lerp(pale, Math.max(smooth(-0.38, -0.8, n.y), bib * smooth(0.43, -0.12, n.y)))
  }, true)
  return coat
}

export function ruff() {
  const coat = new Coat()
  coat.loft([
    [0.23, 0, 0.048, 0.057, sable],
    [0.158, 0, 0.087, 0.09, sable],
    [0.1, 0, 0.093, 0.096, charcoal],
    [0.036, 0, 0.122, 0.129, sable],
    [-0.053, 0, 0.089, 0.097, cream],
  ], 0.026, true, (_, n, c) => c.lerp(pale, smooth(-0.22, 0.6, n.z)))
  const seam = (a: number, y: number, r: number): Point => [r * Math.sin(a), y, r * Math.cos(a)]
  coat.tine([0, 0.106, 0], [0, 0.14, 0], 0.109, 0.103, 0x63331f, 0.32)
  for (let i = 0; i < 52; i++) {
    const a = i * Math.PI / 26
    for (const y of [0.111, 0.135]) {
      const radius = y > 0.12 ? 0.105 : 0.109
      coat.tine(seam(a, y, radius), seam(a + 0.071, y, radius), 0.0008, 0.0008, 0xd3b587)
    }
  }
  coat.oval([0, 0.104, 0.111], [0.005, 0.013, 0.004], 0x987133, 0, 0, 0.65)
  coat.oval([0, 0.084, 0.121], [0.016, 0.017, 0.003], 0xd9aa4a, -0.4, 0, 0.78)
  return coat
}

export function skull() {
  const head = new Coat()
  head.loft([
    [-0.094, 0, 0.012, 0.019, sable],
    [-0.047, 0.003, 0.089, 0.096, charcoal],
    [0.016, 0.002, 0.101, 0.103, sable],
    [0.068, -0.002, 0.087, 0.084, tan],
    [0.093, -0.015, 0.064, 0.053, cream],
    [0.133, -0.025, 0.05, 0.042, cream],
    [0.18, -0.023, 0.042, 0.033, cream],
    [0.202, -0.02, 0.025, 0.022, black],
  ], 0.011, false, (p, n, c) => {
    const x = Math.abs(p.x)
    const mask = Math.exp(-(((x - 0.057) / 0.036) ** 2 + ((p.y - 0.014) / 0.026) ** 2))
    const blaze = smooth(0.022, 0.003, x) * smooth(-0.008, 0.087, p.z)
    c.lerp(dark, smooth(0.03, 0.09, p.y))
    c.lerp(pale, Math.max(blaze, smooth(-0.005, -0.04, p.y)))
    c.lerp(dark, mask * smooth(0, 0.054, p.z))
    if (p.z > 0.094) c.multiplyScalar(1 - 0.62 * smooth(0.43, 1, n.y))
  })
  head.oval([0, -0.012, 0.194], [0.036, 0.023, 0.022], black, -0.12, 0, 0.77)
  head.oval([0, -0.055, 0.137], [0.045, 0.011, 0.064], black, -0.04)
  for (const s of [-1, 1]) {
    head.oval([s * 0.019, -0.012, 0.211], [0.008, 0.005, 0.005], 0x070606, 0, s * 0.35)
    head.oval([s * 0.056, 0.018, 0.078], [0.021, 0.014, 0.015], black, 0, s * 0.22)
    head.oval([s * 0.056, 0.018, 0.085], [0.012, 0.011, 0.01], 0xa86224, 0, 0, 0.84)
    head.oval([s * 0.055, 0.019, 0.092], [0.0074, 0.008, 0.004], 0x100d0a, 0, 0, 0.98)
    head.oval([s * 0.052, 0.023, 0.096], [0.002, 0.002, 0.001], 0xe8e4dc)
    head.oval([s * 0.053, 0.041, 0.069], [0.022, 0.01, 0.014], tan, 0, s * 0.24)
    for (let i = 0; i < 4; i++) {
      const y = -0.032 - i * 0.004
      head.tine([s * 0.039, y, 0.161], [s * 0.09, y - 0.013, 0.15 + i * 0.009], 0.00055, 0.0001, 0xc7b79e)
    }
  }
  return head
}

export function ear() {
  const e = new Coat()
  e.loft([
    [0.116, -0.013, 0.002, 0.002, black],
    [0.099, -0.01, 0.014, 0.009, charcoal],
    [0.049, 0, 0.035, 0.018, sable],
    [0.014, 0, 0.041, 0.025, charcoal],
    [-0.018, -0.003, 0.025, 0.023, sable],
  ], 0.009, true, (p, n, c) => {
    if (n.z > 0.5 && p.y > 0.012) c.lerp(pale, smooth(0.55, 0.88, n.z) * 0.68)
    if (n.z > 0.88) c.multiplyScalar(0.34)
  })
  return e
}

export function jaw() {
  const j = new Coat()
  j.oval([0, -0.014, 0.056], [0.038, 0.019, 0.072], cream)
  j.oval([0, -0.004, 0.063], [0.04, 0.009, 0.069], black)
  j.oval([0, 0.003, 0.079], [0.027, 0.009, 0.064], 0xb66165, 0.065, 0, 0.43)
  return j
}

export function leg(front: boolean) {
  const thigh = new Coat(), shin = new Coat(), ankle = new Coat(), paw = new Coat()
  thigh.loft([
    [0.083, 0, 0.026, 0.045, sable],
    [0, 0, 0.062, front ? 0.081 : 0.103, sable],
    [-0.085, 0, 0.058, front ? 0.066 : 0.092, tan],
    [-0.166, 0, 0.037, 0.046, tan],
    [-0.19, 0, 0.026, 0.026, tan],
  ], 0.018, true)
  shin.loft([
    [0.03, 0, 0.025, 0.029, tan],
    [0, 0, 0.037, 0.043, tan],
    [-0.072, -0.006, 0.032, 0.039, tan],
    [-0.164, 0, 0.021, 0.024, cream],
    [-0.18, 0, 0.016, 0.016, cream],
  ], 0.011, true)
  ankle.tine([0, 0.01, 0], [0, -0.095, 0], 0.024, 0.019, cream, 0)
  paw.oval([0, 0, 0.016], [0.035, 0.029, 0.047], cream)
  for (let i = -1.5; i <= 1.5; i++) {
    const z = 0.054 - i * i * 0.006
    paw.oval([i * 0.017, -0.01, z], [0.013, 0.019, 0.023], cream)
    paw.tine([i * 0.017, -0.013, z + 0.01], [i * 0.017, -0.022, z + 0.03], 0.006, 0.001, charcoal)
  }
  return [thigh, shin, ankle, paw]
}

export function brush() {
  const tail = new Coat()
  tail.loft([
    [-0.01, 0, 0.036, 0.039, charcoal],
    [0.11, 0, 0.048, 0.052, sable],
    [0.25, 0, 0.061, 0.068, sable],
    [0.35, 0, 0.042, 0.049, cream],
    [0.43, 0, 0.004, 0.005, cream],
  ], 0.038, false, (_, n, c) => c.lerp(pale, smooth(0, -0.9, n.y)))
  return tail
}
