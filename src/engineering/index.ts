// Gravel & Gasoline engineering core: real materials, real parts, recursive assemblies, free 3D
// placement, and one shared physical simulation derived from all of it. Headless and pure: no
// rendering, UI or browser storage (enforced by tools/verify-boundaries.mjs).

export * from './math'
export * from './materials'
export * from './catalog'
export * from './cuts'
export * from './graph'
export * from './snap'
export * from './compile'
export * from './structure'
export { buildModel, defaultEnv, type Env, type MachineModel } from './model'
export type { EngineRun, FailureEvent, MachineState, Signal } from './state'
export * from './engine'
export * from './engineKit'
export {
  batteryCapacityFactor, batteryFreezeC, batteryOhms, batteryResistanceFactor, machineOmega, openCircuitV, torqueConstant,
  usableSoc,
} from './electrical'
export { airDensity, rotorTorque } from './mechanical'
export { windFilm } from './thermal'
export * from './simulate'
export * from './presets'
export * from './serialize'
