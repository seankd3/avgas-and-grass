// The career calendar. Day 1 is Monday 8 September 1997: moose season, freeze-up coming,
// and real darkness at night again in the Alaska interior.
export const startDay = 1
export const startMinutes = startDay * 1440 + 7 * 60
const epoch = Date.UTC(1997, 8, 7) // day 0
const latitude = 62.3 // near the Talkeetna Mountains

export const day = (minutes: number) => Math.floor(minutes / 1440)
export const hour = (minutes: number) => (minutes % 1440) / 60
export const at = (dayNumber: number, h: number) => dayNumber * 1440 + Math.round(h * 60)

export function date(minutes: number) {
  return new Date(epoch + day(minutes) * 86400000)
}
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function clockText(minutes: number) {
  const m = Math.floor(minutes % 1440)
  return String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0')
}
export function dateText(minutes: number) {
  const d = date(minutes)
  return weekdays[d.getUTCDay()] + ' ' + d.getUTCDate() + ' ' + months[d.getUTCMonth()]
}
export const monthName = (minutes: number) =>
  ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'][
    date(minutes).getUTCMonth()
  ]

// How a dispatcher says a time on the radio: "nine-thirty", "twenty-one hundred".
const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty']
export function number(n: number): string {
  if (n <= 20) return words[n]
  return tens[Math.floor(n / 10)] + (n % 10 ? '-' + words[n % 10] : '')
}
export function spokenTime(minutes: number) {
  const m = Math.round(minutes % 1440)
  const h = Math.floor(m / 60) % 24,
    mm = m % 60
  const h12 = h % 12 || 12
  const suffix = h < 5 ? ' in the morning' : h >= 21 ? ' tonight' : ''
  if (mm === 0) return number(h12) + " o'clock" + suffix
  return number(h12) + ' ' + (mm < 10 ? 'oh ' + words[mm] : number(mm)) + suffix
}

// Sunrise and sunset in local hours for the career date, from the solar declination.
export function daylight(minutes: number) {
  const d = date(minutes)
  const n = Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 0)) / 86400000)
  const decl = -23.44 * Math.cos(((2 * Math.PI) / 365) * (n + 10))
  const phi = (latitude * Math.PI) / 180,
    delta = (decl * Math.PI) / 180
  const elevation = (-0.833 * Math.PI) / 180
  const cosH = (Math.sin(elevation) - Math.sin(phi) * Math.sin(delta)) / (Math.cos(phi) * Math.cos(delta))
  const half = (Math.acos(Math.max(-1, Math.min(1, cosH))) * 180) / Math.PI / 15
  const noon = 14 // Alaska time sits far west of its meridian: solar noon is near 14:00
  const civil = 0.9 // hours of usable twilight at this latitude in autumn
  return { sunrise: noon - half, sunset: noon + half, dusk: noon + half + civil, dawn: noon - half - civil }
}
export function dark(minutes: number) {
  const h = hour(minutes),
    { dawn, dusk } = daylight(minutes)
  return h < dawn || h > dusk
}
