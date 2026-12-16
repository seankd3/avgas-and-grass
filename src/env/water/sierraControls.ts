// Sierra Water v1.2.0. Activity names round-trip through Patch presets.
// The simulator owns the scene, sun position and river stage.
const block = {
  controls: [
    {
      id: 'scene',
      label: 'Activity',
      type: 'choice',
      default: 'cove',
      options: [
        { value: 'cove', label: 'Moored at Willow Cove' },
        { value: 'cruise', label: 'Drive the boat' },
        { value: 'kayak', label: 'Paddle a kayak' },
        { value: 'drain', label: 'Drain the lake' },
        { value: 'race', label: 'Paper boat race' },
        { value: 'lake', label: 'Explore Mirror Lake' },
        { value: 'inlet', label: 'Explore the river' },
      ],
      essential: true,
    },
    {
      id: 'light',
      label: 'Light',
      type: 'choice',
      default: 'auto',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'morning', label: 'Morning' },
        { value: 'noon', label: 'Midday' },
        { value: 'dusk', label: 'Sunset' },
      ],
      essential: true,
    },
    {
      id: 'wind',
      label: 'Wind',
      type: 'number',
      min: 0,
      max: 150,
      step: 5,
      default: 50,
      unit: '%',
      essential: true,
    },
    {
      id: 'clarity',
      label: 'Water clarity',
      type: 'number',
      min: 40,
      max: 160,
      step: 5,
      default: 120,
      unit: '%',
      essential: true,
    },
    {
      id: 'flow',
      label: 'River discharge',
      type: 'number',
      min: 24,
      max: 120,
      step: 3,
      default: 60,
      unit: 'm³/s',
      essential: false,
    },
    { id: 'polar', label: 'Polarizing filter', type: 'toggle', default: false },
  ],
  presets: [
    {
      id: 'drain',
      label: 'Drain the lake',
      values: { scene: 'drain', light: 'morning', wind: 50, clarity: 80, flow: 48, polar: false },
    },
    {
      id: 'race',
      label: 'Race 1,000 boats',
      values: { scene: 'race', light: 'morning', wind: 30, clarity: 115, flow: 30, polar: false },
    },
    {
      id: 'sunset',
      label: 'Drive at sunset',
      values: { scene: 'cruise', light: 'dusk', wind: 85, clarity: 100, flow: 60, polar: false },
    },
    {
      id: 'paddle',
      label: 'Paddle a kayak',
      values: { scene: 'kayak', light: 'morning', wind: 25, clarity: 130, flow: 45, polar: false },
    },
    {
      id: 'inlet',
      label: 'River mouth',
      values: { scene: 'inlet', light: 'morning', wind: 55, clarity: 110, flow: 45, polar: false },
    },
    {
      id: 'shore',
      label: 'Willow Cove',
      values: { scene: 'cove', light: 'morning', wind: 50, clarity: 100, flow: 60, polar: false },
    },
  ],
  triggers: [{ id: 'reset', label: 'Restart activity' }],
} as const

type Control = (typeof block.controls)[number]
export type WaterSettings = {
  [C in Control as C['id']]: C extends { options: readonly { value: infer V }[] }
    ? V
    : C extends { type: 'toggle' }
      ? boolean
      : number
}

const defaults = Object.fromEntries(block.controls.map((c) => [c.id, c.default])) as WaterSettings

export function sierraControls(apply?: (value: Readonly<WaterSettings>) => void) {
  const state = { ...defaults }
  const get = () => ({ ...state })
  function set(partial: Partial<WaterSettings>) {
    for (const c of block.controls) {
      const value = partial[c.id]
      if (c.type === 'number' && typeof value === 'number' && Number.isFinite(value)) {
        const steps = Math.round((value - c.min) / c.step)
        state[c.id] = Math.max(c.min, Math.min(c.max, c.min + steps * c.step))
      } else if (c.type === 'toggle' && typeof value === 'boolean') {
        state[c.id] = value
      } else if (c.type === 'choice' && c.options.some((option) => option.value === value)) {
        Object.assign(state, { [c.id]: value })
      }
    }
    apply?.(state)
    return get()
  }
  function preset(id: (typeof block.presets)[number]['id']) {
    const match = block.presets.find((p) => p.id === id)
    if (!match) throw new RangeError(`Unknown water preset: ${id}`)
    return set(match.values)
  }
  apply?.(state)
  return { get, set, preset, reset: () => set(defaults), block: structuredClone(block) }
}
