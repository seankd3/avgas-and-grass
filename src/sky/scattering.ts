import { Color, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three'
import { blend, clamp, smooth } from '../land'
import { type Air, airHeight, altitude, clean, dustHeight, dustScatter, earth, exit, ozoneDensity } from './air'
import { multipleScattering } from './multiple'

// Chappuis absorption averaged over each display channel rather than read at
// 680/550/440 nm. Point samples leave grazing twilight light with almost no
// green, a magenta shelf over the horizon. Only twilight sky uses it. The
// direct beam and the daylight sky keep the reference coefficients.
const broadband: Air = { ...clean, ozone: [0.0020, 0.0019, 0.0002] }

// Transmission from a point in the atmosphere towards the light. Place
// most samples near the tangent where the Earth's shadow crosses the ray.
const rows = 49, columns = 129
export function transmittance(medium: Air) {
  const data = new Float32Array(rows * columns * 3)
  for (let i = 0; i < rows; i++) {
    const r = earth + 80 * (i / (rows - 1)) ** 2
    const tangent = -Math.sqrt(1 - (earth / r) ** 2)
    for (let j = 0; j < columns; j++) {
      const y = tangent + (1 - tangent) * (j / (columns - 1)) ** 2
      const step = exit(r, y) / 48
      let air = 0, dust = 0, gas = 0
      for (let k = 0; k < 48; k++) {
        const h = altitude(r, y, step * (k + 0.5))
        air += Math.exp(-h / airHeight)
        dust += Math.exp(-h / dustHeight)
        gas += ozoneDensity(h)
      }
      for (let c = 0; c < 3; c++)
        data[3 * (i * columns + j) + c] = Math.exp(-step * (air * medium.rayleigh[c] + dust * medium.mie + gas * medium.ozone[c]))
    }
  }
  return data
}
let transmission: Float32Array, scattered: Float32Array, bounced: ReturnType<typeof multipleScattering>
export function sunlight(height: number, slope: number, out: Color, t = transmission) {
  const tangent = -Math.sqrt(1 - (earth / (earth + height)) ** 2)
  const edge = slope - tangent
  if (edge <= -0.00465) return out.setRGB(0, 0, 0)
  const x = (columns - 1) * Math.sqrt(clamp(edge / (1 - tangent)))
  const y = (rows - 1) * Math.sqrt(clamp(height / 80))
  const i = Math.min(columns - 2, Math.floor(x)), j = Math.min(rows - 2, Math.floor(y))
  const a = 3 * (j * columns + i), b = a + 3 * columns
  const u = x - i, v = y - j
  const visibility = smooth(-0.00465, 0.00465, edge)
  const w00 = (1 - u) * (1 - v), w01 = u * (1 - v), w10 = (1 - u) * v, w11 = u * v
  return out.setRGB(
    visibility * (w00 * t[a] + w01 * t[a+3] + w10 * t[b] + w11 * t[b+3]),
    visibility * (w00 * t[a+1] + w01 * t[a+4] + w10 * t[b+1] + w11 * t[b+4]),
    visibility * (w00 * t[a+2] + w01 * t[a+5] + w10 * t[b+2] + w11 * t[b+5]),
  )
}

// The table is symmetric about the solar meridian. Axes are the chord
// between horizontal directions and sqrt(sin elevation). This concentrates
// resolution towards the aureole and horizon without a seam at north.
const size = 32
const { rayleigh, mie, ozone } = clean
function path(y: number) {
  const distance = exit(earth, y)
  const steps = 24
  const samples = []
  let r = 0, m = 0, o = 0, start = 0
  for (let k = 1; k <= steps; k++) {
    const end = distance * (k / steps) ** 2
    const t = 0.5 * (start + end), h = altitude(earth, y, t)
    const air = (end - start) * Math.exp(-h / airHeight)
    const dust = (end - start) * Math.exp(-h / dustHeight)
    const gas = (end - start) * ozoneDensity(h)
    const loss = (c: number) => Math.exp(-rayleigh[c] * (r + air / 2) -
      mie * (m + dust / 2) - ozone[c] * (o + gas / 2))
    samples.push({ t, h, air, dust, red: loss(0), green: loss(1), blue: loss(2) })
    r += air
    m += dust
    o += gas
    start = end
  }
  return samples
}

export function skyRadiance() {
  transmission ??= transmittance(clean)
  scattered ??= transmittance(broadband)
  bounced ??= multipleScattering(clean, sunlight, new Color())
  const between = new Float32Array(transmission.length)
  let blended = NaN, table = transmission
  // Hand the scattered beam from the reference to the broadband table
  // while the sun sets. Re-blend once per sweep, only when it moved.
  function beam(sunY: number) {
    const w = smooth(0.06, -0.01, sunY)
    if (w <= 0) return transmission
    if (w >= 1) return scattered
    if (!(Math.abs(w - blended) <= 0.01)) {
      for (let k = 0; k < between.length; k++) between[k] = transmission[k] + w * (scattered[k] - transmission[k])
      blended = w
    }
    return between
  }
  const data = new Uint16Array(size * size * 4)
  const map = new DataTexture(data, size, size, RGBAFormat, HalfFloatType)
  map.minFilter = map.magFilter = LinearFilter
  const direct = new Color(), diffuse = new Color(), light = new Color()
  const paths = Array.from({ length: size }, (_, j) => path((j / (size - 1)) ** 2))
  const next = data.slice(), sum = new Color()
  let last = Infinity, row = 0, weight = 0
  function update(elevation: number) {
    // The disc moves every frame. Spread sky changes over eight frames,
    // publishing all rows together. Time jumps bypass the budget.
    const delta = Math.abs(last - elevation)
    const immediate = delta > 0.002
    if (!row || immediate) {
      if (delta < 0.00065) return
      last = elevation
      weight = row = 0
      sum.setRGB(0, 0, 0)
      table = beam(last)
    }
    const sunY = last
    const sy = sunY + 0.009 * smooth(0.12, 0, Math.abs(sunY))
    const horizontal = Math.sqrt(1 - sy * sy)
    const twilight = smooth(-0.24, 0.045, sunY)
    const day = smooth(-0.03, 0.08, sunY)
    const belt = smooth(0.08, 0, sunY), dusk = smooth(0.02, -0.06, sunY)
    const end = immediate ? size : row + 4
    for (let j = row; j < end; j++) {
      const y = (j / (size - 1)) ** 2
      const samples = paths[j]
      for (let i = 0; i < size; i++) {
        const cosAz = 1 - 2 * (i / (size - 1)) ** 2
        const mu = sy * y + horizontal * Math.sqrt(1 - y * y) * cosAz
        const phaseR = 3 / (16 * Math.PI) * (1 + mu * mu)
        const phaseM = 0.9 * mie * 0.36 / (4 * Math.PI * (1.64 - 1.6 * mu) ** 1.5)
        let red = 0, green = 0, blue = 0, moreRed = 0, moreGreen = 0, moreBlue = 0
        for (const s of samples) {
          const slope = (earth * sy + s.t * mu) / (earth + s.h)
          sunlight(s.h, slope, light, table)
          const a = s.air * phaseR, b = s.dust * phaseM
          red += light.r * s.red * (rayleigh[0] * a + b)
          green += light.g * s.green * (rayleigh[1] * a + b)
          blue += light.b * s.blue * (rayleigh[2] * a + b)
          if (day <= 0) continue
          bounced.lookup(s.h, slope, light)
          const dust = dustScatter * mie * s.dust
          moreRed += light.r * s.red * (rayleigh[0] * s.air + dust)
          moreGreen += light.g * s.green * (rayleigh[1] * s.air + dust)
          moreBlue += light.b * s.blue * (rayleigh[2] * s.air + dust)
        }
        // By day the light of later bounces comes from the table. A broad
        // hand-tuned fill takes over as the sun sets, with residual airglow
        // and the last indirect light beyond the geometric terminator.
        // That band hugs the solar horizon under a long steel-blue fill.
        // Opposite the sun the reddened backscatter shines through blue air: a
        // soft pink band over the Earth's shadow, paling into the blue above.
        const horizon = Math.exp(-6 * y)
        const toward = 0.5 + 0.5 * cosAz, away = 1 - toward
        const glow = twilight * (1 - day) * Math.exp(-13 * y) * toward ** 3
        const fill = 0.13 * twilight * (1 - day) * (1 + 1.8 * horizon)
        const steel = fill * dusk
        const level = 0.25 * red + 0.625 * green + 0.125 * blue
        const pink = belt * smooth(0.3, 0.9, away) * smooth(0.85, 1.25, red / Math.max(1e-9, green)), high = smooth(0.04, 0.24, y)
        red = blend(red, level * blend(1.24, 1.02, high), pink)
        green = blend(green, level * blend(0.90, 0.985, high), pink)
        blue = blend(blue, level * blend(1.06, 1.12, high), pink)
        // Low down that fill has come a long way through the air and is nearly grey.
        red = 17 * (red + day * moreRed) + (0.020 + 0.022 * horizon) * fill + 0.006 * steel + 0.15 * glow + 0.0011 * (1 + horizon)
        green = 17 * (green + day * moreGreen) + (0.041 + 0.008 * horizon) * fill + 0.002 * steel + 0.075 * glow + 0.0020 * (1 + horizon)
        blue = 17 * (blue + day * moreBlue) + (0.085 - 0.014 * horizon) * fill - 0.012 * steel + 0.034 * glow + 0.0041 * (1 + horizon)
        const index = 4 * (j * size + i)
        next[index] = DataUtils.toHalfFloat(red)
        next[index + 1] = DataUtils.toHalfFloat(green)
        next[index + 2] = DataUtils.toHalfFloat(blue)
        // Cosine-weighted sky integral. Account for the warped axes.
        const w = y * Math.sqrt(y) / Math.sqrt(1.02 + cosAz)
        sum.r += red * w
        sum.g += green * w
        sum.b += blue * w
        weight += w
      }
    }
    row = end % size
    if (row) return
    sunlight(0, sy, direct)
    diffuse.copy(sum).multiplyScalar(1 / weight)
    data.set(next)
    map.needsUpdate = true
  }
  return { update, map, direct, diffuse }
}
