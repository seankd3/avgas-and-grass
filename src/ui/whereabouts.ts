// The one line on the pause page: where the player is, what the airplane is doing, the hour and the sky.
type Place = { name: string; x: number; z: number }
const winds = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
const skies: Record<string, string> = { freezingFog: 'freezing fog' }
const count = (n: number, unit: string) => n + ' ' + unit + (n === 1 ? '' : 's')

export const skyName = (preset: string) => skies[preset] ?? preset
export const clockTime = (minutes: number) => {
  const m = Math.floor(((minutes % 1440) + 1440) % 1440)
  return [m / 60, m % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':')
}

export function whereabouts(at: { x: number; z: number; feet: number; doing: 'walking' | 'parked' | 'rolling' | 'flying' }, places: readonly Place[]) {
  let near: Place | undefined, away = Infinity
  for (const p of places) {
    const d = Math.hypot(at.x - p.x, at.z - p.z)
    if (d < away) [near, away] = [p, d]
  }
  const miles = away / 1852
  let where = ''
  if (near && miles < 0.4) where = (at.doing === 'flying' ? 'over ' : 'at ') + near.name
  else if (near) {
    // North is -z.
    const bearing = Math.atan2(at.x - near.x, near.z - at.z) / (Math.PI / 4)
    where = (miles < 1 ? 'just' : count(Math.round(miles), 'mile')) + ' ' + winds[(Math.round(bearing) + 8) % 8] + ' of ' + near.name
  }
  const doing = { walking: 'On foot', parked: 'Parked', rolling: 'Rolling', flying: 'Flying' }[at.doing]
  // A pilot reads the ground below to the nearest fifty feet.
  const height = at.doing === 'flying' ? ', ' + (Math.round(at.feet / 50) * 50).toLocaleString('en-US') + ' feet above the ground' : ''
  return [doing, where].filter(Boolean).join(' ') + height + '.'
}
