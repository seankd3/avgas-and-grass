// The survey and handbook use normal autumn stage. Low autumn water is an
// explicit option so returning to autumn always restores the authored datum.
export const seasons = {
  'spring-breakup': {
    riverStageM: 0.85,
    frozenLakes: false,
    seasonalTempBiasC: -4,
    snowlineShiftM: -180,
    foliageTint: 0xdbeaba,
  },
  summer: { riverStageM: 0, frozenLakes: false, seasonalTempBiasC: 6, snowlineShiftM: 240, foliageTint: 0xbbffb0 },
  autumn: { riverStageM: 0, frozenLakes: false, seasonalTempBiasC: 0, snowlineShiftM: 0, foliageTint: 0xffffff },
  winter: { riverStageM: 0, frozenLakes: true, seasonalTempBiasC: -22, snowlineShiftM: -640, foliageTint: 0xc7d4e3 },
} as const
export type SeasonName = keyof typeof seasons
export const defaultSeason = 'autumn'
export const lowStage = -0.35

export function seasonModifiers(name: SeasonName = defaultSeason, lowWater = false) {
  if (!Object.hasOwn(seasons, name)) throw new RangeError('Unknown season')
  const preset = seasons[name]
  return { name, ...preset, riverStageM: name === 'autumn' && lowWater ? lowStage : preset.riverStageM }
}
export type Season = Readonly<ReturnType<typeof seasonModifiers>>
export const baseline = seasonModifiers()
