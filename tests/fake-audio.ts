// A stand-in for Web Audio in Node tests: every node connects and disconnects, every AudioParam
// records its automation calls, and the clock is set by hand.

export type Call = { node: string; param: string; method: string; args: number[] }

export function fakeAudio() {
  const calls: Call[] = []
  const nodes: Record<string, unknown>[] = []
  let made = 0
  const param = (node: string, name: string, initial = 0) => {
    const p: Record<string, unknown> = { value: initial, defaultValue: initial }
    for (const method of ['setValueAtTime', 'setTargetAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime'])
      p[method] = (...args: number[]) => {
        calls.push({ node, param: name, method, args })
        return p
      }
    return p
  }
  const node = (kind: string, options: Record<string, unknown> = {}): Record<string, unknown> => {
    const id = `${kind}#${made++}`
    const params = new Map<string, unknown>()
    const target: Record<string, unknown> = {
      id,
      kind,
      context: ctx,
      connect: (to: unknown) => to,
      disconnect: () => {},
      start: () => {},
      stop: () => {},
      port: { postMessage: () => {} },
      parameters: { get: (name: string) => params.get(name) ?? (params.set(name, param(id, name)), params.get(name)) },
    }
    const n = new Proxy(target, {
      get(t, key: string) {
        if (key in t) return t[key]
        if (['gain', 'frequency', 'Q', 'detune', 'delayTime', 'threshold', 'knee', 'ratio', 'attack', 'release', 'playbackRate', 'pan', 'offset'].includes(key) || key.startsWith('position') || key.startsWith('orientation'))
          return (t[key] = param(id, key, Number(options[key] ?? (key === 'gain' ? 1 : 0))))
        return undefined
      },
      set(t, key: string, value) {
        t[key] = value
        return true
      },
    })
    nodes.push(n)
    return n
  }
  const factory = (kind: string) => () => node(kind)
  const ctx: Record<string, unknown> = {
    currentTime: 0,
    sampleRate: 48000,
    state: 'running',
    audioWorklet: { addModule: () => Promise.resolve() },
    createGain: factory('gain'),
    createBiquadFilter: factory('biquad'),
    createDynamicsCompressor: factory('compressor'),
    createWaveShaper: factory('shaper'),
    createConvolver: factory('convolver'),
    createChannelSplitter: factory('splitter'),
    createBufferSource: factory('buffer-source'),
    createOscillator: factory('oscillator'),
    createPanner: factory('panner'),
    createStereoPanner: factory('stereo-panner'),
    createBuffer: (channels: number, length: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return { length, numberOfChannels: channels, getChannelData: (c: number) => data[c], copyToChannel: (d: Float32Array, c: number) => data[c].set(d) }
    },
    resume: () => Promise.resolve(),
    close: () => Promise.resolve(),
  }
  ctx.destination = node('destination')
  // Constructor-style nodes (new GainNode(ctx, options)) used by the game.
  const ctor = (kind: string) =>
    function (this: unknown, _ctx: unknown, options?: Record<string, unknown>) {
      return node(kind, options)
    } as unknown as new (...args: unknown[]) => unknown
  const globals = {
    AudioWorkletNode: ctor('worklet'),
    PannerNode: ctor('panner'),
    GainNode: ctor('gain'),
    BiquadFilterNode: ctor('biquad'),
    OscillatorNode: ctor('oscillator'),
    AudioBufferSourceNode: ctor('buffer-source'),
  }
  return { ctx: ctx as unknown as AudioContext, calls, nodes, globals, node }
}
