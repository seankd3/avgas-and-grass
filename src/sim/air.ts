// The air at a place: the 1976 standard atmosphere by height, or the weather's pressure and
// temperature. Constants from U.S. Standard Atmosphere 1976 (as Build Lab's `atmosphere.rs`).

export const R = 287.05 // J/(kg K), dry air
export const T0 = 288.15 // K
export const P0 = 101325 // Pa
export const RHO0 = P0 / (R * T0) // 1.225 kg/m³
const LAPSE = 0.0065 // K/m
const G0 = 9.80665

export type Air = { density: number; pressure: number; temperature: number }

// Standard pressure at a height (m), troposphere.
export function standardPressure(height: number) {
  return P0 * (1 - (LAPSE * height) / T0) ** (G0 / (R * LAPSE))
}

// The air at `height` m, with an optional temperature (°C at that height) and pressure (Pa) from
// the weather. Without them it is the standard atmosphere.
export function airAt(height: number, temperature?: number, pressure?: number, out: Air = { density: 0, pressure: 0, temperature: 0 }) {
  const h = Math.max(-500, Math.min(11000, height))
  const t = temperature === undefined ? T0 - LAPSE * h : temperature + 273.15
  const p = pressure ?? standardPressure(h)
  out.temperature = t
  out.pressure = p
  out.density = p / (R * t)
  return out
}

// Air's kinematic viscosity (m²/s) by Sutherland's law at temperature t (K) and density rho.
export function kinematicViscosity(t: number, rho: number) {
  return (1.458e-6 * t ** 1.5) / (t + 110.4) / rho
}
