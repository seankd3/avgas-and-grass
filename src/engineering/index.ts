// Gravel & Gasoline engineering core: real materials, real parts, recursive assemblies, free 3D
// placement, and one shared physical simulation derived from all of it. Headless and pure: no
// rendering, UI or browser storage (enforced by tools/verify-boundaries.mjs).

export * from './math'
export * from './materials'
export * from './catalog'
export * from './graph'
export * from './snap'
export * from './compile'
export * from './structure'
export { defaultEnv, type Env } from './model'
export type { EngineRun } from './state'
export * from './engine'
export * from './engineKit'
export { batteryCapacityFactor } from './electrical'
export { airDensity } from './mechanical'
export * from './simulate'
export * from './presets'
export * from './serialize'
