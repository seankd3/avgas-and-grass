import { Color, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from 'three'
import { clamp, smooth } from '../land'

// Kilometres, inverse kilometres, linear RGB. Earth profiles from Bruneton's
// reference atmosphere (300 DU ozone, Rayleigh and aerosol scale heights).
// https://github.com/ebruneton/precomputed_atmospheric_scattering/blob/master/atmosphere/demo/demo.cc
const earth = 6360, top = earth + 80
const rayleigh = [0.005802, 0.013558, 0.0331]
const ozone = [0.00065, 0.001881, 0.000085]
// Chappuis absorption averaged over each display channel rather than read at
// 680/550/440 nm. Point samples leave grazing twilight light with almost no
// green, a magenta shelf over the horizon. Only twilight sky uses it. The
// direct beam and the daylight sky keep the reference coefficients.
const broadband = [0.0020, 0.0019, 0.0002]
const mie = 0.00444
const altitude = (r: number, y: number, t: number) => Math.sqrt(r * r + t * (t + 2 * r * y)) - earth
const exit = (r: number, y: number) => Math.sqrt(top * top - r * r * (1 - y * y)) - r * y
const ozoneDensity = (h: number) => Math.max(0, 1 - Math.abs(h - 25) / 15)
const apparentElevation = (y: number) => y + 0.009 * smooth(0.12, 0, Math.abs(y))

// Transmission from a point in the atmosphere towards the light. Place
// most samples near the tangent where the Earth's shadow crosses the ray.
const rows = 49, columns = 129
function transmittance(gasFor: number[]) {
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
        air += Math.exp(-h / 8)
        dust += Math.exp(-h / 1.2)
        gas += ozoneDensity(h)
      }
      for (let c = 0; c < 3; c++)
        data[3 * (i * columns + j) + c] = Math.exp(-step * (air * rayleigh[c] + dust * mie + gas * gasFor[c]))
    }
  }
  return data
}
let transmission: Float32Array, scattered: Float32Array
function sunlight(height: number, slope: number, out: Color, t = transmission) {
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
function path(y: number) {
  const distance = exit(earth, y)
  const steps = 24
  const samples = []
  let r = 0, m = 0, o = 0, start = 0
  for (let k = 1; k <= steps; k++) {
    const end = distance * (k / steps) ** 2
    const t = 0.5 * (start + end), h = altitude(earth, y, t)
    const air = (end - start) * Math.exp(-h / 8)
    const dust = (end - start) * Math.exp(-h / 1.2)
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
  transmission ??= transmittance(ozone)
  scattered ??= transmittance(broadband)
  const blend = new Float32Array(transmission.length)
  let blended = NaN, table = transmission
  // Hand the scattered beam from the reference to the broadband table
  // while the sun sets. Re-blend once per sweep, only when it moved.
  function beam(sunY: number) {
    const w = smooth(0.06, -0.01, sunY)
    if (w <= 0) return transmission
    if (w >= 1) return scattered
    if (!(Math.abs(w - blended) <= 0.01)) {
      for (let k = 0; k < blend.length; k++) blend[k] = transmission[k] + w * (scattered[k] - transmission[k])
      blended = w
    }
    return blend
  }
  const data = new Uint16Array(size * size * 4)
  const map = new DataTexture(data, size, size, RGBAFormat, HalfFloatType)
  map.minFilter = map.magFilter = LinearFilter
  const direct = new Color(), diffuse = new Color(), light = new Color()
  const paths = Array.from({ length: size }, (_, j) => path((j / (size - 1)) ** 2))
  const next = data.slice(), sum = new Color()
  // Keep the last complete sweep separate from rows being integrated.
  // A single 8 KiB upload would step the whole horizon at dawn. Blend
  // sky and diffuse fill together over eight frames, keeping one sampler.
  const target = data.slice(), diffuseTarget = new Color()
  let last = Infinity, row = 0, weight = 0, steps = 0
  function publish() {
    if (steps === 1) {
      data.set(target)
      diffuse.copy(diffuseTarget)
    } else {
      const rate = 1 / steps
      for (let i = 0; i < data.length; i++) {
        if (data[i] === target[i]) continue
        const old = DataUtils.fromHalfFloat(data[i])
        const diff = DataUtils.fromHalfFloat(target[i]) - old
        data[i] = DataUtils.toHalfFloat(old + rate * diff)
      }
      diffuse.lerp(diffuseTarget, rate)
    }
    map.needsUpdate = true
    steps--
  }

  function update(elevation: number) {
    // Sample the beam at the disc's current elevation every frame. At
    // sunrise it can change visibly between successive sky-table sweeps.
    sunlight(0, apparentElevation(elevation), direct)

    // Spread the diffuse sky across eight frames, publishing all rows
    // together at one fixed elevation. Time jumps bypass the budget.
    const delta = Math.abs(last - elevation)
    const immediate = delta > 0.002
    if (!immediate && steps) publish()
    if (!row || immediate) {
      if (delta < 0.00065) return
      last = elevation
      weight = row = 0
      sum.setRGB(0, 0, 0)
      table = beam(last)
    }
    const sunY = last
    const sy = apparentElevation(sunY)
    const horizontal = Math.sqrt(1 - sy * sy)
    const twilight = smooth(-0.24, 0.045, sunY)
    const day = smooth(-0.03, 0.24, sunY)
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
        let red = 0, green = 0, blue = 0
        for (const s of samples) {
          sunlight(s.h, (earth * sy + s.t * mu) / (earth + s.h), light, table)
          const a = s.air * phaseR, b = s.dust * phaseM
          red += light.r * s.red * (rayleigh[0] * a + b)
          green += light.g * s.green * (rayleigh[1] * a + b)
          blue += light.b * s.blue * (rayleigh[2] * a + b)
        }
        // Broad multiple-scattering approximation, residual airglow, and
        // the last band of indirect light beyond the geometric terminator.
        // That band hugs the solar horizon under a long steel-blue fill.
        // Opposite the sun, reddened backscatter above the Earth's shadow
        // turns a muted violet.
        const horizon = Math.exp(-6 * y)
        const toward = 0.5 + 0.5 * cosAz, away = 1 - toward
        const glow = twilight * (1 - day) * Math.exp(-13 * y) * toward ** 3
        const fill = (0.13 * twilight + 0.87 * day) * (1 + 1.8 * horizon)
        const steel = fill * dusk
        const violet = belt * away * Math.max(0, red - 2 * green)
        red = 17 * (red - 0.3 * violet) + 0.020 * fill + 0.006 * steel + 0.15 * glow + 0.0008 * (1 + horizon)
        green = 17 * (green + 0.34 * violet) + 0.041 * fill + 0.002 * steel + 0.075 * glow + 0.0016 * (1 + horizon)
        blue = 17 * (blue + 0.44 * violet) + 0.085 * fill - 0.012 * steel + 0.034 * glow + 0.004 * (1 + horizon)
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
    target.set(next)
    diffuseTarget.copy(sum).multiplyScalar(1 / weight)
    steps = immediate || Math.abs(elevation) > 0.13 ? 1 : 8
    publish()
  }
  return { update, map, direct, diffuse }
}
