// The same four stations drive wind, ice collection and sectional loads.
export type Stations<T> = { root: T; left: T; right: T; tail: T }
export type SurfaceIce = Stations<number>

export function wingIce(ice: SurfaceIce, side: number, fraction: number) {
  const tip = side < 0 ? ice.left : ice.right
  return ice.root + (tip - ice.root) * fraction
}
