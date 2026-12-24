import { bakeCall, bakeSwarm, callers, variants, type Caller } from './calls'

export type Baked = { caller: Caller; variant: number; data: Float32Array<ArrayBuffer> } | { swarm: number; data: Float32Array<ArrayBuffer> }
const send = (baked: Baked) => (self as unknown as Worker).postMessage(baked, [baked.data.buffer])
for (const caller of callers) for (let variant = 0; variant < variants; variant++) send({ caller, variant, data: bakeCall(caller, variant) })
// Unequal lengths, so the two together never repeat.
for (const [swarm, seconds] of [11, 14.3].entries()) send({ swarm, data: bakeSwarm(seconds, 41 + swarm) })
