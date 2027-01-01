export const customers = {
  mail: { name: 'U.S. Mail' },
  store: { name: 'Tanana Valley Trading' },
  mine: { name: 'Caribou Bench Placer' },
  guide: { name: 'Guide service' },
  lodge: { name: 'Kettle River Lodge' },
  health: { name: 'Public Health Nursing' },
  troopers: { name: 'Alaska State Troopers' },
  private: { name: 'Private party' },
} as const
export type CustomerId = keyof typeof customers
