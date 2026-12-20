// Prepare the same buffers used on the first live frame. No sources,
// mixer or playback. Separate devices and offline bounces own their samples.
export function sampleBuffer(make: (ctx: BaseAudioContext) => AudioBuffer) {
  const buffers = new WeakMap<BaseAudioContext, AudioBuffer>()
  return (ctx: BaseAudioContext) => {
    let buffer = buffers.get(ctx)
    if (!buffer) {
      buffer = make(ctx)
      buffers.set(ctx, buffer)
    }
    return buffer
  }
}

function mono(seconds: number, fill: (data: Float32Array, rate: number) => void) {
  return sampleBuffer(ctx => {
    const buffer = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate)
    fill(buffer.getChannelData(0), ctx.sampleRate)
    return buffer
  })
}

export const damageNoise = mono(2, data => {
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
})

function hiss(data: Float32Array, seed: number) {
  let s = seed
  for (let i = 0; i < data.length; i++) data[i] = ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1
}

/** Noise gated into short bursts (8 to 40 ms, about a third of the time) with soft 2 ms edges. */
function crackle(data: Float32Array, seed: number, rate: number) {
  hiss(data, seed)
  let s = seed * 7919 + 1
  const random = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296
  const edge = Math.max(1, Math.round(0.002 * rate))
  for (let i = 0; i < data.length; ) {
    const slot = Math.round((0.008 + random() * 0.032) * rate)
    const on = random() < 0.32
    for (let j = 0; j < slot && i + j < data.length; j++) {
      const ramp = Math.min(1, j / edge, (slot - j) / edge)
      data[i + j] *= on ? ramp : 0
    }
    i += slot
  }
}

export function crackleNoise(length: number, seed: number, rate = 48000) {
  const data = new Float32Array(length)
  crackle(data, seed, rate)
  return data
}

export const radioHiss = mono(2, data => hiss(data, 1))
export const radioCrackle = mono(3, (data, rate) => crackle(data, 2, rate))
