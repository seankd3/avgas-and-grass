// One clear atmosphere for the sky and for the haze over the land.
// Kilometres, inverse kilometres, linear RGB. Earth profiles from Bruneton's
// reference atmosphere (300 DU ozone, Rayleigh and aerosol scale heights).
// https://github.com/ebruneton/precomputed_atmospheric_scattering/blob/master/atmosphere/demo/demo.cc
export const earth = 6360, top = earth + 80
export const airHeight = 8, dustHeight = 1.2
export type Air = { rayleigh: number[]; mie: number; ozone: number[] }
export const clean: Air = {
  rayleigh: [0.005802, 0.013558, 0.0331],
  mie: 0.00444,
  ozone: [0.00065, 0.001881, 0.000085],
}
// The share of what aerosol removes from a beam that it scatters onwards.
export const dustScatter = 0.9

export const altitude = (r: number, y: number, t: number) => Math.sqrt(r * r + t * (t + 2 * r * y)) - earth
export const exit = (r: number, y: number) => Math.sqrt(top * top - r * r * (1 - y * y)) - r * y
export const ozoneDensity = (h: number) => Math.max(0, 1 - Math.abs(h - 25) / 15)

/** Light a steady source adds over one step of constant air, less what that step absorbs. */
export const gathered = (source: number, extinction: number, step: number) =>
  source * (extinction > 0 ? -Math.expm1(-extinction * step) / extinction : step)
