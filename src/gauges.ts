import * as T from 'three'
import type { Plane } from './flight'
import { ft, kt, rad } from './flight'
import { clamp } from './land'
import { box, knob, mesh, rod } from './shapes'
import { canvas, texture, type Finishes } from './cockpit/materials'
import type { Readout } from './systems'

const ivory = '#fff4d3',
  green = '#54b684',
  amber = '#eeb853',
  red = '#ed4835'
const turn = 2 * Math.PI
const sweep = (f: number) => (f - 0.5) * 285 * rad
const climb = (f: number) => -Math.PI / 2 + f * 160 * rad
const oil = (f: number) => f * 126 * rad
const amps = (f: number) => f * 60 * rad // center zero, ±30 A
export const centers = [-0.236, -0.118, 0, 0.118, 0.236]

// Each dial's scale: the angle of a reading, clockwise from twelve o'clock. The printed face and
// the needle both use these, so a needle always points at the mark for the value it reads.
export const dial = {
  airspeed: (knots: number) => sweep(clamp(knots / 140)),
  altitude: (feet: number) => (turn * feet) / 1000,
  thousands: (feet: number) => (turn * feet) / 10000,
  climb: (feetPerMinute: number) => climb(clamp(feetPerMinute / 2000, -1, 1)),
  rpm: (rpm: number) => sweep(clamp(rpm / 3000)),
  oilTemp: (fahrenheit: number) => oil(clamp((fahrenheit - 150) / 200, -0.5, 0.5)),
  oilPressure: (psi: number) => Math.PI + oil(clamp(psi / 100) - 0.5),
  amps: (amperes: number) => amps(clamp(amperes / 30, -1.08, 1.08)),
}

// Every needle's angle for the airplane and its systems: what the pilot reads off the panel.
// The instruments' own lags live in src/systems (the pitot, static and VSI capsule).
export function needles(p: Plane, s: Readout) {
  const feet = s.altimeter * ft
  return {
    airspeed: dial.airspeed(s.indicatedSpeed * kt),
    altitude: dial.altitude(feet),
    thousands: dial.thousands(feet),
    climb: dial.climb(s.climb * ft * 60),
    rpm: dial.rpm(s.rpm),
    oilTemp: dial.oilTemp(s.oilTemp * 1.8 + 32),
    oilPressure: dial.oilPressure(s.oilPressure),
    ammeter: dial.amps(s.ammeter),
    bank: p.bank,
    pitch: clamp(p.pitch, -0.51, 0.51),
  }
}

// Each 512 px face uses a 256-unit drawing grid. Scale marks and live hands share the same
// angle functions, including zero at nine o'clock on the vertical speed dial.
// The sixth tile is the small ammeter below the panel's centre.
function faces() {
  const c = canvas(1536, 1024)
  c.scale(2, 2)
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  function print(text: string, x: number, y: number, size: number, width = 110, color = ivory) {
    c.save()
    c.translate(x, y)
    // Instrument lettering is narrow. Squeeze the plain face every machine has.
    c.scale(0.84, 1)
    c.fillStyle = color
    c.font = 'bold ' + size + 'px sans-serif'
    c.fillText(text, 0, 0, width)
    c.restore()
  }
  function band(a: number, b: number, color: string, r = 114) {
    c.beginPath()
    c.arc(0, 0, r, a - Math.PI / 2, b - Math.PI / 2)
    c.strokeStyle = color
    c.lineWidth = 7
    c.stroke()
  }
  function ticks(count: number, angle: (i: number) => number, label: (i: number) => string, major = 5) {
    for (let i = 0; i <= count; i++) {
      const a = angle(i)
      c.save()
      c.rotate(a)
      c.fillStyle = ivory
      const width = i % major ? 2.1 : 4.1
      c.fillRect(-width / 2, -111, width, i % major ? 9 : 20)
      if (i % major === 0) {
        c.translate(0, -76)
        c.rotate(-a)
        print(label(i), 0, 0, 22, 46)
      }
      c.restore()
    }
  }
  for (let i = 0; i < 6; i++) {
    c.save()
    c.translate((i % 3) * 256 + 128, Math.floor(i / 3) * 256 + 128)
    const shade = c.createRadialGradient(0, 27, 42, 0, 8, 121)
    shade.addColorStop(0, '#1d2021')
    shade.addColorStop(0.82, '#131516')
    shade.addColorStop(1, '#030506')
    c.fillStyle = shade
    c.fillRect(-128, -128, 256, 256)
    // A raised retaining ring throws a short shadow across the top of the dial.
    const shadow = c.createLinearGradient(0, -125, 0, -60)
    shadow.addColorStop(0, '#000000d9')
    shadow.addColorStop(1, '#00000000')
    c.fillStyle = shadow
    c.fillRect(-128, -128, 256, 68)
    if (i === 0) {
      // PA-18-150 limits in knots: flaps-up stall 42, Vno 105, Vne 132; white arc 36 to Vfe 80.
      band(dial.airspeed(42), dial.airspeed(105), green)
      band(dial.airspeed(105), dial.airspeed(132), amber)
      band(dial.airspeed(132), dial.airspeed(134.4), red)
      band(dial.airspeed(36), dial.airspeed(80), ivory, 96)
      ticks(
        70,
        (j) => dial.airspeed(j * 2),
        (j) => String(j * 2),
        10,
      )
      // Legends stand where no hand rests: here in the gap under the scale.
      print('AIRSPEED', 0, 43, 10)
      print('KNOTS', 0, 56, 10)
    } else if (i === 1) {
      ticks(
        49,
        (j) => dial.altitude(j * 20),
        (j) => String(j / 5),
      )
      print('ALT', -39, 0, 14)
      print('FEET', 40, 0, 14)
    } else if (i === 2) {
      ticks(
        40,
        (j) => dial.climb((j - 20) * 100),
        (j) => String(Math.abs(j - 20)),
      )
      print('UP', -42, -20, 12)
      print('DN', -42, 21, 12)
      print('VERTICAL', 14, -38, 11)
      print('SPEED', 14, -26, 11)
      print('100 FT', 14, 27, 11)
      print('PER MIN', 14, 39, 11)
    } else if (i === 3) {
      // O-320-A2B (TCDS E-274): green 500 to 2,700 rpm, red line at 2,700.
      band(dial.rpm(500), dial.rpm(2700), green)
      band(dial.rpm(2700), dial.rpm(2760), red)
      ticks(
        60,
        (j) => dial.rpm(j * 50),
        (j) => String(j / 2),
        10,
      )
      print('RPM', 0, -40, 16)
      print('× 100', 0, -26, 11)
      // The hour drums sit at the bottom of the gap, clear of the hand at rest even from the side.
      c.fillStyle = '#050607'
      c.fillRect(-26, 56, 52, 17)
      for (const [digit, number] of [...'08642'].entries()) {
        const x = (digit - 2) * 10
        c.fillStyle = digit === 4 ? ivory : '#17171a'
        c.fillRect(x - 4.6, 57.5, 9.2, 14)
        print(number, x, 65, 12, 15, digit === 4 ? '#181815' : ivory)
      }
      print('HOURS', 0, 47, 9.5)
    } else if (i === 4) {
      // Lycoming O-320 limits: oil 75 to 245 °F, red line 245; pressure 60 to 90 psi, red
      // lines at 25 (idle minimum) and 100.
      band(dial.oilTemp(75), dial.oilTemp(240), green)
      band(dial.oilTemp(240), dial.oilTemp(250), red)
      band(dial.oilPressure(60), dial.oilPressure(90), green)
      band(dial.oilPressure(22), dial.oilPressure(26), red)
      band(dial.oilPressure(97), dial.oilPressure(100), red)
      ticks(
        20,
        (j) => dial.oilTemp(50 + 10 * j),
        (j) => String(50 + 10 * j),
        10,
      )
      ticks(
        20,
        (j) => dial.oilPressure(j * 5),
        (j) => String(j * 5),
        10,
      )
      // Between the two scales, where neither hand can reach.
      print('TEMP °F', -72, -6.5, 10.5)
      print('PRESS PSI', -70, 6.5, 10.5)
      print('OIL', 74, 0, 15)
    } else {
      ticks(
        12,
        (j) => dial.amps((j - 6) * 5),
        (j) => (j === 6 ? '0' : j % 6 ? '' : String((j - 6) * 5)),
        6,
      )
      print('−', -62, 18, 34)
      print('+', 62, 18, 34)
      print('AMPERES', 0, 42, 19, 150)
    }
    // The deep bezel keeps skylight off the rim of every face.
    const well = c.createRadialGradient(0, 5, 78, 0, 0, 128)
    well.addColorStop(0, '#00000000')
    well.addColorStop(0.7, '#00000038')
    well.addColorStop(1, '#000000a8')
    c.fillStyle = well
    c.fillRect(-128, -128, 256, 256)
    c.restore()
  }
  return texture(c)
}
// A pressed instrument glass is slightly domed, so window light slides across
// it as the head moves instead of switching the whole cover on and off.
function cover(radius: number, segments: number) {
  const g = new T.CircleGeometry(radius, segments)
  const { position, normal } = g.attributes
  for (let i = 0; i < position.count; i++) {
    const n = new T.Vector3((position.getX(i) / radius) * 0.42, (position.getY(i) / radius) * 0.42, 1).normalize()
    normal.setXYZ(i, n.x, n.y, n.z)
  }
  return g
}

export function gauges(panel: T.Group, fixed: T.Group, m: Finishes) {
  const map = faces()
  const sheet = new T.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: 0xffffff,
    emissiveIntensity: 0.48,
    roughness: 0.83,
    fog: false,
  })
  const enamel = new T.MeshStandardMaterial({ color: 0xfff5d9, emissive: 0xaba58f, fog: false })
  const orange = new T.MeshStandardMaterial({ color: 0xffa337, emissive: 0xf77a19, fog: false })
  const glass = new T.MeshStandardMaterial({
    name: 'Instrument cover',
    envMap: m.metal.envMap,
    envMapIntensity: 0.95,
    roughness: 0.09,
    transparent: true,
    opacity: 0.31,
    depthWrite: false,
    fog: false,
  })
  glass.defines = { ...glass.defines, USE_UV: '' }
  for (const [i, x] of centers.entries()) {
    rod(fixed, m.seal, [x, 0, 0], [x, 0, 0.006], 0.055, 0.054, 48)
    mesh(fixed, new T.TorusGeometry(0.0495, 0.0046, 7, 48), m.rim, x, 0, 0.008)
    mesh(fixed, new T.TorusGeometry(0.046, 0.0009, 4, 48), m.metal, x, 0, 0.011)
    const face = new T.CircleGeometry(0.046, 48)
    const uv = face.getAttribute('uv')
    for (let k = 0; k < uv.count; k++)
      uv.setXY(k, (uv.getX(k) + (i % 3)) / 3, (uv.getY(k) + 1 - Math.floor(i / 3)) / 2)
    mesh(fixed, face, sheet, x, 0, 0.0065)
    mesh(fixed, cover(0.046, 48), glass, x, 0, 0.013)
    rod(fixed, m.rim, [x, 0, 0.007], [x, 0, 0.013], 0.0055, 0.005, 16)
    rod(fixed, m.metal, [x, 0, 0.013], [x, 0, 0.014], 0.002)
    if (i === 1 || i === 3) {
      knob(fixed, m.rim, [x - 0.039, -0.036, 0.008], [x - 0.039, -0.036, 0.026], 0.006, 0.007)
      rod(fixed, m.metal, [x - 0.039, -0.036, 0.026], [x - 0.039, -0.036, 0.0264], 0.004, 0.004, 20)
    }
  }
  // Each hand drops a thin shadow on its face, down and right of the windshield
  // light. The faces are black, so it can stay opaque and join the panel's batch.
  const shade = m.seal
  const shadows: [T.Mesh, T.Mesh][] = []
  function hand(index: number, short = false) {
    // Flat, counterbalanced hands with fine tips that leave the scale visible.
    const w = short ? 0.0024 : 0.0016,
      length = short ? 0.0235 : 0.04
    const profile = [
      [-0.002, -0.009],
      [0.002, -0.009],
      [0.0013, 0],
      [w, length * 0.58],
      [0.0005, length],
      [-0.0005, length],
      [-w, length * 0.58],
      [-0.0013, 0],
    ]
    const g = new T.ShapeGeometry(new T.Shape(profile.map(([x, y]) => new T.Vector2(x, y))))
    const needle = mesh(panel, g, enamel, centers[index], 0, short ? 0.008 : 0.01)
    const cast = mesh(panel, g.clone(), shade, centers[index] + 0.0011, -0.0017, 0.0071)
    cast.castShadow = false
    shadows.push([needle, cast])
    return needle
  }
  const airspeed = hand(0),
    altitude = hand(1),
    thousands = hand(1, true),
    vsi = hand(2),
    tach = hand(3),
    temp = hand(4),
    pressure = hand(4)
  // Retain the auxiliary gyro low on the panel. Its card turns inside the fixed index.
  const c = canvas(256, 512)
  c.fillStyle = '#346687'
  c.fillRect(0, 0, 256, 256)
  c.fillStyle = '#804730'
  c.fillRect(0, 256, 256, 256)
  c.fillStyle = ivory
  c.fillRect(0, 254, 256, 4)
  for (let i = -5; i <= 5; i++) {
    const w = i % 2 ? 30 : 65
    c.fillRect(128 - w / 2, 255 + i * 21, w, 3)
    if (i && !(i % 2)) {
      c.textAlign = 'center'
      c.font = 'bold 13px sans-serif'
      for (const x of [82, 174]) c.fillText(String(Math.abs(i) * 5), x, 261 + i * 21)
    }
  }
  const horizonMap = texture(c)
  horizonMap.repeat.y = 0.5
  const y = -0.106
  rod(fixed, m.seal, [0, y, 0], [0, y, 0.006], 0.044, 0.043, 36)
  mesh(fixed, new T.TorusGeometry(0.039, 0.004, 8, 36), m.rim, 0, y, 0.009)
  for (const angle of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const a = angle * rad
    box(
      fixed,
      angle ? enamel : orange,
      0.036 * Math.sin(a),
      y + 0.036 * Math.cos(a),
      0.013,
      0.0011,
      angle % 30 ? 0.002 : 0.004,
      0.0004,
    ).rotation.z = -a
  }
  const gyro = mesh(
    panel,
    new T.CircleGeometry(0.035, 36),
    new T.MeshStandardMaterial({ map: horizonMap, emissiveMap: horizonMap, emissive: 0xaaaaaa, fog: false }),
    0,
    y,
    0.008,
  )
  mesh(fixed, cover(0.036, 36), glass, 0, y, 0.013)
  for (const s of [-1, 1]) {
    box(fixed, orange, s * 0.018, y, 0.011, 0.02, 0.0025, 0.001)
    box(fixed, orange, s * 0.009, y - 0.002, 0.011, 0.002, 0.006, 0.001)
  }
  // A small center-zero ammeter right of the gyro, as the electrical Super Cub carries.
  const ax = 0.075,
    ay = -0.1
  rod(fixed, m.seal, [ax, ay, 0], [ax, ay, 0.005], 0.03, 0.029, 32)
  mesh(fixed, new T.TorusGeometry(0.0262, 0.003, 8, 32), m.rim, ax, ay, 0.007)
  const dial = new T.CircleGeometry(0.0245, 32)
  const dialUv = dial.getAttribute('uv')
  for (let k = 0; k < dialUv.count; k++) dialUv.setXY(k, (dialUv.getX(k) + 2) / 3, dialUv.getY(k) / 2)
  mesh(fixed, dial, sheet, ax, ay, 0.0055)
  mesh(fixed, cover(0.0245, 32), glass, ax, ay, 0.011)
  const needle = new T.CylinderGeometry(0.0005, 0.0016, 0.026, 6)
  needle.translate(0, 0.008, 0)
  const ammeter = mesh(panel, needle, enamel, ax, ay, 0.008)
  const trim = box(panel, orange, 0.3058, 0, 0.007, 0.017, 0.004, 0.004)
  // The engine gauges, airspeed, altimeter and VSI read src/systems' readout.
  return (p: Plane, s: Readout, trimPosition: number) => {
    const n = needles(p, s)
    gyro.rotation.z = n.bank
    horizonMap.offset.y = 0.25 + n.pitch * 0.47
    airspeed.rotation.z = -n.airspeed
    altitude.rotation.z = -n.altitude
    thousands.rotation.z = -n.thousands
    vsi.rotation.z = -n.climb
    tach.rotation.z = -n.rpm
    temp.rotation.z = -n.oilTemp
    pressure.rotation.z = -n.oilPressure
    ammeter.rotation.z = -n.ammeter
    for (const [needle, cast] of shadows) cast.rotation.z = needle.rotation.z
    trim.position.y = -0.008 + 0.028 * trimPosition
  }
}
