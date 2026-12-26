// Everything the player reads is paper in the world: work orders, the kneeboard pad, the logbook,
// the ledger, the calendar, the squawk sheet and cargo tags. Each draws into a 2D canvas that
// becomes a texture on a mesh.
import { customers } from './cast'
import { clockText, dateText, daylight, monthName, date, startMinutes } from './clock'
import { minimumCeilingFt, isService, service, squawks, forSale, upgrades, workOrder, engineHealth, type Upgrade } from './economy'
import { estimate, names } from '../sim/damage'
import { diagnoseSystems, type ServiceJob, type SystemsWear } from '../systems/maintenance'
import { TRAP } from '../systems/fuel'
import { advice, phrase, stuck } from './ground'
import { cub, type LiveLoad, type Sheet } from './loadsheet'
import type { Career, Memory } from './model'
import type { Job } from './missions'
import { whereIs } from '../names'
import { distance } from './places'
import { rng, mix, type Rng } from './rng'

export const type = "'Courier New', 'IBM Plex Mono', monospace"
export const hand = "'Segoe Print', 'Bradley Hand', 'Comic Neue', 'Comic Sans MS', cursive"
const ink = '#22252e',
  pencil = '#3c3a39',
  red = '#b3261e',
  blue = '#1d3f8f'

export function paper(c: CanvasRenderingContext2D, tone: string, seed: number, grain = 0.05) {
  const { width: w, height: h } = c.canvas
  c.fillStyle = tone
  c.fillRect(0, 0, w, h)
  const r = rng(seed)
  // Fibres and handling grime.
  for (let i = 0; i < 900; i++) {
    c.fillStyle = `rgba(80,60,30,${(r() * grain).toFixed(3)})`
    c.fillRect(r() * w, r() * h, 1 + r() * 3, 1)
  }
  const edge = c.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75)
  edge.addColorStop(0, 'rgba(0,0,0,0)')
  edge.addColorStop(1, 'rgba(90,64,20,0.22)')
  c.fillStyle = edge
  c.fillRect(0, 0, w, h)
  return r
}
function text(c: CanvasRenderingContext2D, s: string, x: number, y: number, font: string, color = ink, max?: number) {
  c.font = font
  c.fillStyle = color
  c.fillText(s, x, y, max)
}
// Pencil writing wobbles a little and leans.
function scrawl(c: CanvasRenderingContext2D, r: Rng, s: string, x: number, y: number, size: number, color = pencil, max = 9999) {
  c.save()
  c.translate(x, y)
  c.rotate((r() - 0.5) * 0.04)
  text(c, s, 0, 0, `${size}px ${hand}`, color, max)
  c.restore()
}
export function wrap(c: CanvasRenderingContext2D, s: string, width: number) {
  const words = s.split(' ')
  const lines: string[] = []
  let line = ''
  const fits = (text: string) => c.measureText(text).width <= width
  for (let w of words) {
    if (line && !fits(line + ' ' + w)) {
      lines.push(line)
      line = ''
    }
    // A word wider than the page is broken, as a pen would run it on.
    while (!line && w.length > 1 && !fits(w)) {
      let n = w.length - 1
      while (n > 1 && !fits(w.slice(0, n))) n--
      lines.push(w.slice(0, n))
      w = w.slice(n)
    }
    line = line ? line + ' ' + w : w
  }
  if (line) lines.push(line)
  return lines
}
function stamp(c: CanvasRenderingContext2D, s: string, x: number, y: number, angle: number, color = red, size = 46) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.globalAlpha = 0.72
  c.strokeStyle = color
  c.lineWidth = 5
  c.font = `900 ${size}px ${type}`
  const w = c.measureText(s).width
  c.strokeRect(-w / 2 - 14, -size * 0.85, w + 28, size * 1.15)
  c.fillStyle = color
  c.textAlign = 'center'
  c.fillText(s, 0, 0)
  c.restore()
}
const money = (n: number) => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const kg = (n: number) => Math.round(n) + ' kg'
const compass = (dx: number, dz: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((Math.atan2(dx, -dz) / Math.PI) * 4 + 8) % 8) % 8]

export function searchHint(job: Job, career: Career) {
  const s = job.search
  if (!s) return ''
  const near = career.place(s.near)
  if (!near) return ''
  const miles = distance(near, s) / 1609
  return `${miles < 0.6 ? 'about half a mile' : (Math.round(miles * 2) / 2).toFixed(1) + ' mi'} ${compass(s.x - near.x, s.z - near.z)} of ${near.name}`
}

// A carbon-copy work order slip, 512 × 680.
export function slip(c: CanvasRenderingContext2D, job: Job, career: Career, base: string) {
  const r = paper(c, job.scenario ? '#f4efe0' : ['#f3ead2', '#efe6cc', '#f5edd8'][job.serial % 3], job.serial)
  const from = career.place(job.from)?.name ?? job.from,
    to = career.place(job.to)?.name ?? job.to
  c.fillStyle = '#e8b9b9'
  c.fillRect(0, 664, 512, 16)
  text(c, base.toUpperCase() + ' AIR SERVICE', 24, 44, `bold 25px ${type}`)
  text(c, 'WORK ORDER', 24, 72, `15px ${type}`, '#555')
  text(c, 'No. ' + String(job.serial).padStart(4, '0'), 372, 72, `bold 22px ${type}`, red)
  c.fillStyle = ink
  c.fillRect(24, 84, 464, 2)
  let y = 120
  const row = (label: string, value: string, bold = false, size = 25) => {
    text(c, label, 24, y, `17px ${type}`, '#555')
    text(c, value, 130, y, `${bold ? 'bold ' : ''}${size}px ${type}`, ink, 360)
    y += 36
  }
  row('CUSTOMER', customers[job.customer].name)
  row('JOB', job.title)
  if (job.search) {
    row('AREA', searchHint(job, career), false, 19)
    const known = whereIs(job.search.x, job.search.z)
    if (known && known.distance < 5000) row('BY', known.note)
  }
  else row('FROM', from.toUpperCase(), true)
  row('TO', to.toUpperCase(), true)
  row('DUE', dateText(job.deadline) + '  ' + clockText(job.deadline))
  c.fillRect(24, y - 18, 464, 1)
  y += 8
  text(c, 'LOAD', 24, y, `16px ${type}`, '#555')
  y += 4
  const groups = new Map<string, { n: number; kg: number }>()
  for (const item of job.cargo) {
    const key = item.passenger ? 'PAX ' + item.name : item.label
    const g = groups.get(key) ?? { n: 0, kg: 0 }
    g.n++
    g.kg += item.kg
    groups.set(key, g)
  }
  // A long manifest is typed smaller, in the room six lines take.
  const pitch = Math.min(29, 174 / groups.size)
  const small = `${Math.min(22, pitch * 0.8)}px ${type}`
  for (const [label, g] of groups) {
    text(c, (g.n > 1 ? g.n + ' x ' : '') + label, 36, (y += pitch), small, ink, 340)
    text(c, kg(g.kg), 396, y, small)
  }
  const total = job.cargo.reduce((s, i) => s + i.kg, 0)
  y += 34
  text(c, `TOTAL ${kg(total)}   ${job.trips} trip${job.trips > 1 ? 's' : ''}`, 36, y, `bold 22px ${type}`)
  y += 34
  text(c, `WX MIN  wind ${job.weather.maxWindKt} kt  vis ${job.weather.minVisKm} km  ceil ${minimumCeilingFt} ft`, 24, y, `15px ${type}`, '#555')
  y += 40
  text(c, 'PAY', 24, y, `16px ${type}`, '#555')
  text(c, money(job.pay), 130, y + 4, `bold 36px ${type}`)
  y += 22
  // Marge writes smaller when she has more to say than the slip has room for.
  let size = 25, lines: string[] = []
  for (; size > 12; size--) {
    c.font = `${size}px ${hand}`
    lines = job.notes.flatMap((note) => wrap(c, note, 450))
    if (y + lines.length * size * 1.24 < 656) break
  }
  for (const line of lines) scrawl(c, r, line, 28, (y += size * 1.24), size, blue)
  if (job.scenario && job.optional) stamp(c, 'RADIO CALL', 360, 600, -0.18)
  else if (job.urgent) stamp(c, 'URGENT', 380, 600, -0.2)
}

// The pilot's kneeboard pad: active jobs in pencil and a load sheet, 512 × 736.
export function kneeboard(c: CanvasRenderingContext2D, career: Career, fuelL: number, live?: LiveLoad) {
  const r = paper(c, '#f6ec9e', 7, 0.03)
  c.strokeStyle = 'rgba(70,110,170,0.35)'
  c.lineWidth = 1.5
  for (let y = 70; y < 736; y += 30) {
    c.beginPath()
    c.moveTo(0, y)
    c.lineTo(512, y)
    c.stroke()
  }
  c.strokeStyle = 'rgba(190,60,60,0.45)'
  c.beginPath()
  c.moveTo(56, 0)
  c.lineTo(56, 736)
  c.stroke()
  text(c, 'N72AK', 66, 52, `bold 26px ${type}`)
  scrawl(c, r, dateText(career.state.minutes), 300, 52, 24)
  let y = 70
  const active = career.state.active
  if (!active.length) scrawl(c, r, 'No work. Check the board.', 66, (y += 60), 26)
  for (const a of active.slice(0, 3)) {
    const j = a.job
    const from = career.place(j.from)?.name ?? '',
      to = career.place(j.to)?.name ?? ''
    scrawl(c, r, `#${j.serial} ${j.title}`, 66, (y += 30), 23, j.scenario ? red : pencil, 430)
    scrawl(c, r, j.search && !a.found ? searchHint(j, career) : `${from} > ${to}`, 80, (y += 30), 22, pencil, 410)
    scrawl(c, r, `by ${clockText(j.deadline)}  ${dateText(j.deadline)}${a.extension ? ' WX ' + a.extension : ''}`, 80, (y += 30), 22, pencil, 410)
    const items = career.cargoOf(j.id)
    // [ ] waiting, [/] aboard, [X] delivered
    const line = items
      .map((i) => (i.at === 'delivered' ? '[X]' : i.at === 'aboard' ? '[/]' : '[ ]') + (i.spec.passenger ? i.spec.name!.split(' ')[0] : i.spec.label.split(/[ ,]/)[0]) + ' ' + Math.round(i.spec.kg))
      .join('  ')
    if (line) {
      c.font = `21px ${hand}`
      for (const l of wrap(c, line, 400).slice(0, 2)) scrawl(c, r, l, 80, (y += 30), 21)
    }
  }
  // Load sheet in a box at the bottom.
  const rows = loadRows(career.sheet(fuelL), fuelL, live)
  const tall = 15 + rows.length * 31, top = 726 - tall
  c.strokeStyle = pencil
  c.lineWidth = 2
  c.strokeRect(62, top, 430, tall)
  rows.forEach(([line, warn], i) => text(c, line, 74, top + 28 + i * 31, `bold 20px ${type}`, warn ? red : pencil, 405))
}

export function loadRows(sheet: Sheet, fuelL: number, live?: LiveLoad): [string, boolean?][] {
  const gross = live?.grossKg ?? sheet.grossKg
  const arm = live?.arm ?? sheet.cg / 0.0254
  const cg = arm < (live?.forward ?? cub.cgFwd / 0.0254) ? 'FWD' : arm > (live?.aft ?? cub.cgAft / 0.0254) ? 'AFT' : 'OK'
  const loose = sheet.stowed.some(i => i.secured === false)
  const { baggage, pod } = sheet.stationKg
  const rear = sheet.stationKg.rear + (live?.companionKg ?? 0)
  const bags = baggage + (live?.baggageKg ?? 0)
  const overload = rear > cub.stations.rear.maxKg || bags > cub.stations.baggage.maxKg || pod > cub.stations.pod.maxKg
  const { roll, ground } = live ?? {}
  return [
    [`N72AK   Fuel ${Math.round(fuelL)} L   ${loose ? 'LOOSE' : 'SECURED'}`, loose],
    [`Gross ${Math.round(gross)} / ${sheet.maxGrossKg} kg   CG ${arm.toFixed(1)}" ${cg}`, gross > sheet.maxGrossKg || cg !== 'OK'],
    [`Rear ${Math.round(rear)}   Bags ${Math.round(bags)}   Pod ${Math.round(pod)} kg`, overload],
    [roll ? `Strip   ${roll.snowy ? 'snowy ' : roll.wet ? 'wet ' : ''}${roll.surface}   ${roll.length} m` : 'Off strip'],
    [live?.grounded ? 'Engine out' : roll ? `Est. roll ${roll.roll} / ${roll.length} m` : 'Est. roll unavailable', live?.grounded || !!roll && roll.roll * 1.5 > roll.length],
    ...(ground && advice(ground) ? [[`Ground  ${phrase(ground).toLowerCase()}`, ground.held >= stuck] as [string, boolean]] : []),
  ]
}

// Pilot logbook, open to the latest page, 1024 × 640 across both pages.
export function logbook(c: CanvasRenderingContext2D, career: Career) {
  const r = paper(c, '#ece3c9', 31)
  c.fillStyle = 'rgba(40,30,10,0.25)'
  c.fillRect(508, 0, 8, 640)
  text(c, 'PILOT LOGBOOK', 30, 40, `bold 22px ${type}`, '#2b3a5c')
  text(c, 'DATE   FROM          TO            AIR  LDG', 30, 74, `bold 15px ${type}`, '#2b3a5c')
  text(c, 'REMARKS', 540, 74, `bold 15px ${type}`, '#2b3a5c')
  c.strokeStyle = 'rgba(43,58,92,0.4)'
  for (let y = 84; y < 600; y += 34) {
    c.beginPath()
    c.moveTo(24, y)
    c.lineTo(1000, y)
    c.stroke()
  }
  const entries = career.state.log.slice(-14)
  entries.forEach((e, i) => {
    const y = 110 + i * 34
    const d = date(e.out)
    const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '.' : s.padEnd(n))
    scrawl(c, r, `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, 30, y, 19)
    scrawl(c, r, pad(e.from, 13), 104, y, 19)
    scrawl(c, r, pad(e.to, 13), 254, y, 19)
    scrawl(c, r, (e.air / 60).toFixed(1), 404, y, 19)
    scrawl(c, r, String(e.landings), 466, y, 19)
    scrawl(c, r, e.remarks, 540, y, 18, e.remarks.startsWith('ACCIDENT') ? red : pencil, 450)
  })
  text(c, 'TOTALS', 30, 620, `bold 16px ${type}`, '#2b3a5c')
  scrawl(c, r, `${career.hours.toFixed(1)} hrs   ${career.landings} ldg`, 120, 620, 22)
  const saved = career.state.memory.filter((m) => m.saved && m.kind !== 'story').length
  if (saved) scrawl(c, r, `Saves: ${saved}`, 540, 620, 22, red)
}

// The business ledger beside the cash box, 512 × 640.
export function ledger(c: CanvasRenderingContext2D, career: Career) {
  const r = paper(c, '#e6efd9', 53)
  c.strokeStyle = 'rgba(60,120,80,0.45)'
  for (let y = 70; y < 640; y += 30) {
    c.beginPath()
    c.moveTo(0, y)
    c.lineTo(512, y)
    c.stroke()
  }
  c.strokeStyle = 'rgba(180,60,60,0.5)'
  for (const x of [80, 380]) {
    c.beginPath()
    c.moveTo(x, 60)
    c.lineTo(x, 640)
    c.stroke()
  }
  text(c, 'LEDGER', 20, 46, `bold 24px ${type}`, '#2d4a33')
  const rows = career.state.ledger.slice(-16)
  rows.forEach((e, i) => {
    const y = 94 + i * 30
    scrawl(c, r, clockText(e.at), 14, y, 17)
    scrawl(c, r, e.memo, 88, y, 17, pencil, 286)
    scrawl(c, r, money(e.amount), 386, y, 18, e.amount < 0 ? red : pencil, 120)
  })
  c.fillStyle = ink
  c.fillRect(380, 600, 126, 2)
  scrawl(c, r, money(career.money), 380, 630, 26, career.money < 0 ? red : '#1f4f2a', 130)
}

// A month calendar, days crossed off, 384 × 448.
export function calendar(c: CanvasRenderingContext2D, minutes: number) {
  paper(c, '#fbf8f0', 3, 0.02)
  c.fillStyle = '#1e4d6b'
  c.fillRect(0, 0, 384, 150)
  text(c, 'BERING SEA FUEL & OIL', 16, 30, `bold 17px ${type}`, '#f6e7b4')
  c.fillStyle = '#7fa7c0'
  for (let i = 0; i < 6; i++) c.fillRect(20 + i * 58, 60 + (i % 2) * 14, 40, 60 - (i % 2) * 14)
  text(c, monthName(minutes) + ' 1997', 16, 186, `bold 28px ${type}`)
  const d = date(minutes)
  const first = new Date(Date.UTC(1997, d.getUTCMonth(), 1)).getUTCDay()
  const days = new Date(Date.UTC(1997, d.getUTCMonth() + 1, 0)).getUTCDate()
  'SMTWTFS'.split('').forEach((k, i) => text(c, k, 22 + i * 51, 216, `bold 16px ${type}`, i ? '#555' : red))
  const startDate = date(startMinutes)
  for (let n = 1; n <= days; n++) {
    const cell = first + n - 1
    const x = 16 + (cell % 7) * 51,
      y = 248 + Math.floor(cell / 7) * 38
    text(c, String(n), x + 6, y, `18px ${type}`, cell % 7 ? ink : red)
    const past = n < d.getUTCDate() && !(d.getUTCMonth() === startDate.getUTCMonth() && n < startDate.getUTCDate())
    if (past) {
      c.strokeStyle = 'rgba(30,30,30,0.7)'
      c.lineWidth = 3
      c.beginPath()
      c.moveTo(x, y - 18)
      c.lineTo(x + 36, y + 6)
      c.moveTo(x + 36, y - 18)
      c.lineTo(x, y + 6)
      c.stroke()
    }
    if (n === d.getUTCDate()) {
      c.strokeStyle = red
      c.lineWidth = 3
      c.beginPath()
      c.ellipse(x + 14, y - 6, 22, 17, 0, 0, Math.PI * 2)
      c.stroke()
    }
  }
  const { sunrise, sunset } = daylight(minutes)
  const hm = (h: number) => clockText(Math.round(h * 60))
  text(c, `Sunrise ${hm(sunrise)}  Sunset ${hm(sunset)}`, 16, 438, `15px ${type}`, '#555')
}

// What Hank found on the systems, in a mechanic's shorthand: the run-up's mag drops, the meter on
// the battery and the belt, the sump cup and the screen, in `celsius`, the air at the shop.
export function systemsNotes(
  wear: SystemsWear,
  celsius: number,
  live?: { charge?: number; line?: number },
): Partial<Record<ServiceJob, string>> {
  const d = diagnoseSystems(wear, { celsius, charge: live?.charge, line: live?.line })
  const { magCheck: m, battery: b, charging: c, fuel: f } = d
  const rpm = (n: number) => Math.round(n / 5) * 5
  const carbon = d.findings.every((x) => x.job !== 'plugs' || x.remedy === 'run-up')
  const starter = b.cranks ? b.crankingVolts.toFixed(1) + ' V cranking' : 'starter only clicks'
  const totalWater = f.water + f.line
  const note: Record<ServiceJob, () => string> = {
    plugs: () => `Mag drop L ${rpm(m.dropLeft)} R ${rpm(m.dropRight)} rpm, ${carbon ? 'carbon, a lean run-up may clear it' : 'leaded, pull them'}`,
    alternator: () =>
      c.slipping
        ? `Belt slips: ${Math.round(c.watts)} of ${Math.round(c.rated)} W at 2000${c.ammeter < 0 ? ', discharging w/ lights' : ''}`
        : 'Belt glazed at the pulley, still charging',
    battery: () =>
      wear.battery >= 0.05
        ? `Holds ${Math.round(b.capacity * 100)}%, ${starter}`
        : `Discharged (${b.restingVolts.toFixed(1)} V), ${starter}`,
    'fuel-sump': () =>
      `${Math.round(totalWater * 1000)} cc water in the sumps${f.water > TRAP || f.line > 0 ? ', past the gascolator' : ''}`,
    'fuel-filter': () => `Screen ${Math.round(f.filter * 100)}% blocked, passes ${Math.round(f.feed)} L/h`,
  }
  const notes: Partial<Record<ServiceJob, string>> = {}
  for (const { job } of d.findings) notes[job] ??= note[job]()
  return notes
}
// The air at the shop, for the run-up and the battery.
export const shopCelsius = (career: Career) => career.weatherAt(career.base).temperatureC

// Hank's squawk sheet: what's wrong with the airplane and what it costs to fix, 512 × 704.
export function squawkSheet(c: CanvasRenderingContext2D, career: Career) {
  const r = paper(c, '#f2f2ec', 71)
  const p = career.state.plane
  text(c, 'N72AK  SQUAWK SHEET', 20, 42, `bold 24px ${type}`)
  text(c, `Tach ${p.smoh.toFixed(1)} SMOH   ${p.sinceInspection.toFixed(1)} since 100-hr`, 20, 74, `16px ${type}`, '#555')
  const bars: [string, number][] = [
    ['Airframe', p.airframe],
    ['Gear', p.gear],
    ['Tires', p.tires],
    ['Prop', p.prop],
    ['Engine', engineHealth(p)],
  ]
  bars.forEach(([k, v], i) => {
    const y = 120 + i * 40
    text(c, k, 20, y, `19px ${type}`)
    c.strokeStyle = ink
    c.strokeRect(150, y - 18, 300, 22)
    c.fillStyle = v > 0.7 ? '#4f7a46' : v > 0.4 ? '#c08a2a' : red
    c.fillRect(152, y - 16, 296 * Math.max(0, v), 18)
  })
  let y = 340
  const due = squawks(p)
  const notes = systemsNotes(p.wear, shopCelsius(career), { charge: p.charge, line: p.lineWater })
  const hours = (h: number) => (Math.abs(h - Math.round(h)) < 0.05 ? Math.round(h).toFixed(0) : h.toFixed(1))
  text(c, 'WORK DUE', 20, y, `bold 18px ${type}`)
  if (!due.length) scrawl(c, r, 'Nothing. Go fly. - H', 30, (y += 40), 26)
  const signatureY = 664
  for (const [i, w] of due.entries()) {
    const details =
      w === 'damage' && !p.rebuild?.includes(w)
        ? estimate(p.damage)
            .lines.slice(0, 3)
            .map((line) => `  ${names[line.part]}  $${line.cost.toLocaleString()}`)
        : isService(w) && notes[w]
          ? ['  ' + notes[w]]
          : []
    const rowHeight = 38 + details.length * 26
    const limit = i + 1 < due.length ? signatureY - 58 : signatureY - 30
    // Reserve the complete row height before drawing so nothing collides with Hank's signature.
    if (y + rowHeight > limit) {
      text(c, `  + ${due.length - i} more`, 44, (y += 26), `16px ${type}`, '#555')
      break
    }
    const o = workOrder(p, w)
    const title = w === 'damage' ? 'ACCIDENT DAMAGE' : isService(w) ? service[w].title : w.toUpperCase()
    scrawl(c, r, `${title}  ${p.rebuild?.includes(w) ? 'paid' : '$' + o.cost.toLocaleString()}  ${hours(o.hours)} hrs`, 30, (y += 38), 24, w === due[0] ? red : pencil, 460)
    // Hank lists the worst of the damage under its line, and what he found on the systems.
    for (const line of details) text(c, line, 44, (y += 26), `16px ${type}`, '#555', 440)
  }
  if (due.length) scrawl(c, r, 'Sign here and I start on the top one.', 30, signatureY, 22, blue, 460)
}

// The parts catalog lying open on the counter, at the page the pilot turned to, 512 × 640.
export function catalog(c: CanvasRenderingContext2D, owned: readonly Upgrade[], balance: number, next = forSale(owned).at(0)) {
  paper(c, '#f8f4ea', 91, 0.02)
  c.fillStyle = '#8c1d18'
  c.fillRect(0, 0, 512, 70)
  text(c, 'WAG-AERO / PA-18 PARTS 1997', 20, 44, `bold 22px ${type}`, '#fff3d6')
  if (!next) {
    text(c, 'You have it all.', 30, 160, `bold 30px ${type}`)
    return
  }
  const u = upgrades[next]
  text(c, u.name, 30, 140, `bold 30px ${type}`, ink, 450)
  c.font = `22px ${type}`
  wrap(c, u.note, 440).forEach((l, i) => text(c, l, 30, 190 + i * 30, `22px ${type}`, '#444'))
  text(c, '$' + u.price.toLocaleString(), 30, 320, `bold 44px ${type}`, '#8c1d18')
  text(c, 'Installed by Hank, 4 hrs', 30, 360, `18px ${type}`, '#555')
  c.font = `16px ${type}`
  wrap(c, 'Owned: ' + (owned.map((k) => upgrades[k].name).join(', ') || 'stock PA-18'), 450).forEach((l, i) => text(c, l, 30, 410 + i * 20, `16px ${type}`, '#555'))
  c.strokeStyle = ink
  c.strokeRect(30, 470, 452, 120)
  text(c, 'ORDER FORM', 44, 500, `bold 18px ${type}`)
  text(c, balance >= u.price ? 'Sign to order' : 'Not enough in the cash box', 44, 560, `22px ${hand}`, balance >= u.price ? blue : red)
}

// A thank-you card for a rescue the world remembers, 384 × 256.
export function note(c: CanvasRenderingContext2D, m: Memory) {
  const r = paper(c, m.saved ? '#fdf6e3' : '#e9e6df', mix(m.at, m.scenario))
  c.font = `21px ${hand}`
  const lines = wrap(c, m.text, 340)
  lines.slice(0, 6).forEach((l, i) => scrawl(c, r, l, 22, 44 + i * 32, 21, m.saved ? blue : pencil))
  if (m.saved && m.kind !== 'story') scrawl(c, r, 'Thank you!', 210, 236, 26, red)
  else scrawl(c, r, dateText(m.at), 230, 236, 20, pencil)
}

// The shipping tag tied to each load, 256 × 128.
export function tag(c: CanvasRenderingContext2D, label: string, kgs: number, to: string, serial: number) {
  paper(c, '#e9d9a8', serial, 0.04)
  text(c, label.toUpperCase(), 10, 32, `bold ${label.length > 24 ? 16 : 22}px ${type}`, ink, 236)
  text(c, Math.round(kgs) + ' KG', 10, 66, `bold 26px ${type}`, red)
  text(c, 'TO ' + to.toUpperCase(), 10, 100, `18px ${type}`, ink, 236)
  text(c, '#' + serial, 190, 66, `16px ${type}`, '#555')
}
