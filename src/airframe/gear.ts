import * as T from 'three'
import { bake, box, group, mesh, rod } from '../shapes'
import { tires, type Plane, type Wheels } from '../flight'
import { canvas, normalMapFromCanvas, texture, type Finishes } from '../cockpit/materials'
import { compile } from '../sim/parts/compile'
import { contactPatch } from './contact'
import { loft, sheet, type Point } from './skin'
import { rudderHorn } from './fuselage'
import { clamp, random, runway, smooth } from '../land'
import { foldAngle, folding, legPivot } from '../sim/damage'

// The casing's own coordinates are metres: round the tread, and across it from bead to bead with the
// crown in the middle. Colour, height and roughness are painted in them, so a groove is as wide and as
// deep as it was moulded and flexes with the contact patch.
const relief = 0.014 // metres from black to white in the height picture
function casing(set: Wheels, m: Finishes) {
  const { radius } = tires[set], round = 2 * Math.PI * radius, half = arcs(profileOf(set)).at(-1)!
  const w = 2048, h = 512, rng = random(set === 'Tundra' ? 296 : 297)
  const tone = (metres: number) => 128 + (metres / relief) * 255
  // Rubber gone grey, silt left in the low places of the sidewall and dust ground into the crown.
  const film = canvas(w / 4, h / 2), pixels = film.createImageData(w / 4, h / 2)
  const lumps = [7, 19, 53].map((cells) => {
    const rows = Math.max(3, Math.round((cells * 2 * half) / round))
    const g = Array.from({ length: cells * rows }, () => rng())
    const ease = (t: number) => t * t * (3 - 2 * t)
    return (u: number, v: number) => {
      const x = u * cells, y = v * (rows - 1), i = Math.floor(x), j = Math.min(rows - 2, Math.floor(y))
      const at = (a: number, b: number) => g[((a % cells) + cells) % cells + b * cells]
      const [s, t] = [ease(x - i), ease(y - j)]
      return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t
    }
  })
  for (let y = 0; y < h / 2; y++)
    for (let x = 0; x < w / 4; x++) {
      const u = x / (w / 4), v = y / (h / 2), out = Math.abs(v - 0.5) * 2
      const [broad, middle, fine] = lumps.map((f) => f(u, v))
      const wear = smooth(0.5, 0.2, out), wall = smooth(0.45, 0.95, out)
      const dust = clamp(0.16 + 0.3 * wear + 0.24 * wall * middle + 0.5 * (broad - 0.5) + 0.34 * (middle - 0.5) + 0.3 * (fine - 0.5))
      const grain = 0.93 + 0.14 * rng()
      const mix = (rubber: number, silt: number) => (rubber + (silt - rubber) * dust * 0.62) * grain
      pixels.data.set([mix(50, 134), mix(49, 122), mix(49, 104), 255], 4 * (y * (w / 4) + x))
    }
  film.putImageData(pixels, 0, 0)
  const c = canvas(w, h), deep = canvas(w, h)
  c.drawImage(film.canvas, 0, 0, w, h)
  deep.fillStyle = `rgb(${tone(0)},0,0)`
  deep.fillRect(0, 0, w, h)
  for (const ctx of [c, deep]) ctx.setTransform(w / round, 0, 0, h / (2 * half), 0, h / 2)
  const level = (metres: number, alpha = 1) => `rgba(${tone(metres)},0,0,${alpha})`
  const pitches = 40, pitch = round / pitches
  if (set === 'Tundra') {
    // Low, square-shouldered blocks in five staggered rows. The outer pair runs on down the shoulder
    // and dies into the sidewall. A block's edges are rounded off by wear, and silt sits in the gaps.
    const depth = 0.0046, gap = 0.0085
    c.fillStyle = '#0f0d0bd0'
    deep.fillStyle = level(-depth)
    for (const ctx of [c, deep]) ctx.fillRect(0, -0.136, round, 0.272)
    for (const [from, to, shift, drop] of [[-0.024, 0.024, 0, 0], [0.024, 0.074, 0.5, 0], [0.074, 0.142, 0, 1]])
      for (const side of from < 0 ? [1] : [-1, 1])
        for (let i = -1; i <= pitches; i++) {
          const x = (i + shift) * pitch + (rng() - 0.5) * 0.0006
          for (const ctx of [c, deep]) {
            ctx.save()
            ctx.scale(1, side)
            for (const [inset, up, ink] of [[0, 0.22, '#1a1816'], [0.0008, 0.62, '#4a453f'], [0.0018, 0.9, '#6f685e'], [0.0032, 1, '']] as const) {
              ctx.beginPath()
              ctx.roundRect(x + gap / 2 + inset, from + gap / 2 + inset, pitch - gap - 2 * inset, to - from - gap - 2 * inset, 0.0045 - inset * 0.6)
              if (ctx === deep) {
                ctx.fillStyle = level(depth * (up - 1))
                ctx.fill()
              } else if (ink) {
                ctx.fillStyle = ink
                ctx.fill()
              } else {
                // The worn face shows the dusty rubber itself.
                ctx.save()
                ctx.clip()
                ctx.setTransform(1, 0, 0, 1, 0, 0)
                ctx.drawImage(film.canvas, 0, 0, w, h)
                ctx.restore()
                ctx.fillStyle = rng() > 0.5 ? '#00000018' : '#b8a88810'
                ctx.fill()
              }
            }
            ctx.restore()
          }
          if (drop) {
            // The gap thins out where the shoulder turns down.
            for (const [ctx, ink] of [[c, '#0f0d0b'], [deep, 'rgb(44,0,0)']] as const) {
              const fade = ctx.createLinearGradient(0, side * 0.132, 0, side * 0.176)
              fade.addColorStop(0, ink)
              fade.addColorStop(1, ctx === c ? '#0f0d0b00' : 'rgba(44,0,0,0)')
              ctx.fillStyle = fade
              ctx.beginPath()
              ctx.moveTo(x - gap / 2, side * 0.13)
              ctx.lineTo(x + gap / 2, side * 0.13)
              ctx.lineTo(x + gap * 0.2, side * 0.176)
              ctx.lineTo(x - gap * 0.2, side * 0.176)
              ctx.fill()
            }
          }
        }
  } else
    // Five straight ribs.
    for (const y of [-0.062, -0.021, 0.021, 0.062])
      for (const [wide, down, ink] of [[0.011, 0.25, '#2a2724'], [0.0085, 0.8, '#151311'], [0.006, 1, '#0c0b0a']] as const) {
        c.fillStyle = ink
        deep.fillStyle = level(-0.006 * down)
        for (const ctx of [c, deep]) ctx.fillRect(0, y - wide / 2, round, wide)
      }
  // Stones have nicked the crown and scuffed the walls.
  for (let i = 0; i < 520; i++) {
    const x = rng() * round, y = (rng() - 0.5) * 1.5 * half, a = 0.0006 + 0.0042 * rng() ** 3
    c.fillStyle = i % 3 ? '#a2947e30' : '#12100e70'
    deep.fillStyle = level(-0.0012, 0.6)
    for (const ctx of i % 3 ? [c] : [c, deep]) {
      ctx.beginPath()
      ctx.ellipse(x, y, a, a * (0.3 + 0.5 * rng()), rng() * 3, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  // Splashes of mud have dried on the walls, thickest toward the tread.
  for (let i = 0; i < 900; i++) {
    const x = rng() * round, y = (rng() > 0.5 ? 1 : -1) * (0.36 + 0.56 * rng() ** 1.4) * half, a = 0.0008 + 0.0034 * rng() ** 2.5
    c.fillStyle = ['#8a6a45', '#6f543a', '#94805f'][i % 3] + (i % 2 ? 'b0' : '70')
    deep.fillStyle = level(0.0006, 0.6)
    for (const ctx of [c, deep]) {
      ctx.beginPath()
      ctx.ellipse(x, y, a, a * (0.5 + 0.5 * rng()), rng() * 3, 0, 2 * Math.PI)
      ctx.fill()
    }
  }
  // Moulded lines round the bead and the rim guard, and the maker's lettering, all standing a little
  // proud of the wall with silt caught along their feet.
  for (const side of [-1, 1]) {
    for (const [f, wide, high] of [[0.945, 0.004, 0.0018], [0.86, 0.0022, 0.0009], [0.5, 0.0022, 0.0009]]) {
      c.fillStyle = '#17151370'
      c.fillRect(0, side * f * half - wide * 0.95, round, wide * 1.9)
      c.fillStyle = '#6a635a80'
      c.fillRect(0, side * f * half - wide * 0.4, round, wide * 0.8)
      for (const [k, up] of [[1.5, 0.5], [0.9, 1]]) {
        deep.fillStyle = level(high * up)
        deep.fillRect(0, side * f * half - (wide * k) / 2, round, wide * k)
      }
    }
    const lines = set === 'Tundra' ? ['LOW PRESSURE  •  TUNDRA', '29 × 13.0 – 6     4 PLY'] : ['8.00 – 6     TYPE III', '8.00 – 6     4 PLY']
    lines.forEach((text, k) => {
      for (const ctx of [c, deep]) {
        ctx.save()
        ctx.translate((0.25 + k * 0.5) * round, side * 0.62 * half)
        // Read from outside, with the letters' feet toward the rim.
        ctx.scale(side * 0.001, side * 0.001)
        ctx.font = `bold ${set === 'Tundra' ? 36 : 24}px sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        if (ctx === c) {
          ctx.strokeStyle = '#14121180'
          ctx.lineWidth = 3
          ctx.strokeText(text, 0, 0)
          ctx.fillStyle = '#8f8778'
        } else ctx.fillStyle = level(0.0011)
        ctx.fillText(text, 0, 0)
        ctx.restore()
      }
    })
  }
  const finish = canvas(4, 256)
  const rubber = finish.createLinearGradient(0, 0, 0, 256)
  for (const [t, g] of [[0, 214], [0.25, 196], [0.38, 232], [0.5, 222], [0.62, 232], [0.75, 196], [1, 214]])
    rubber.addColorStop(t, `rgb(0,${g},0)`)
  finish.fillStyle = rubber
  finish.fillRect(0, 0, 4, 256)
  const material = m.rubber.clone()
  material.fog = true
  material.color.setHex(0xffffff)
  material.map = texture(c)
  material.map.anisotropy = 8
  material.map.wrapS = T.RepeatWrapping
  material.roughnessMap = new T.CanvasTexture(finish.canvas)
  material.normalMap = normalMapFromCanvas(deep, (relief * w) / (2 * round), true)
  material.normalScale = new T.Vector2(1, 1)
  return material
}

// How far each station of a profile lies from its first, along the rubber.
const arcs = (profile: number[][]) => {
  let run = 0
  return profile.map(([r, x], i) => (run += i ? Math.hypot(r - profile[i - 1][0], x - profile[i - 1][1]) : 0))
}
// Trace a single shoulder from the bead to the tread and mirror it.
// LatheGeometry needs increasing axial coordinates for outward normals.
function tireGeometry(profile: number[][], segments: number) {
  const inner = profile.slice(0, -1).map(([r, x]) => new T.Vector2(r, -x))
  const outer = profile.map(([r, x]) => new T.Vector2(r, x)).reverse()
  const g = new T.LatheGeometry([...inner, ...outer], segments).rotateZ(Math.PI / 2)
  // Lay the picture on by distance along the rubber, not by station.
  const run = arcs(profile), end = run[run.length - 1], uv = g.getAttribute('uv'), across = 2 * profile.length - 1
  for (let i = 0; i < uv.count; i++) {
    const k = i % across
    uv.setY(i, k < profile.length ? (0.5 * run[k]) / end : 1 - (0.5 * run[across - 1 - k]) / end)
  }
  return g
}

// Rounded bead, compliant sidewall and broad crown. The widest part is
// below the tread shoulder on the low-pressure casing.
function profileOf(set: Wheels) {
  const { radius: r, width } = tires[set]
  const w = width / 2
  return [
    [0.086, 0.078],
    [0.104, 0.085],
    [r * 0.43, w * 0.8],
    [r * 0.51, w * 0.926],
    [r * 0.56, w * 0.971],
    [r * 0.607, w * 0.995],
    [r * 0.66, w],
    [r * 0.73, w * 0.99],
    [r * 0.807, w * 0.947],
    [r * 0.88, w * 0.845],
    [r * 0.933, w * 0.704],
    [r * 0.974, w * 0.49],
    [r * 0.993, w * 0.25],
    [r, 0],
  ]
}
export const mainCasing = (set: Wheels) => tireGeometry(profileOf(set), 72)

// Inboard disc, pressure plate and two caliper halves on the unsprung
// axle. The hose terminates at the banjo bolt above the inboard piston.
function brake(wheel: T.Group, m: Finishes, s: number) {
  const axis = (x: number) => [-s * x, 0, 0]
  rod(wheel, m.metal, axis(0.091), axis(0.13), 0.054, 0.061, 24)
  rod(wheel, m.metal, axis(0.122), axis(0.132), 0.096, 0.096, 36)
  rod(wheel, m.rim, axis(0.132), axis(0.137), 0.061, 0.058, 24)
  for (let j = 0; j < 6; j++) {
    const a = j * Math.PI / 3
    const pin = (x: number) => [-s * x, 0.047 * Math.sin(a), 0.047 * Math.cos(a)]
    rod(wheel, m.metal, pin(0.137), pin(0.143), 0.006, 0.006, 6)
  }
  const caliper = group(wheel, -s * 0.127, 0.054, 0.066)
  caliper.rotation.x = -0.68
  for (const x of [-0.017, 0.017])
    box(caliper, m.rim, x, 0, 0, 0.022, 0.075, 0.045)
  box(caliper, m.rim, 0, 0, 0.021, 0.047, 0.071, 0.014)
  for (const y of [-0.023, 0.023])
    rod(caliper, m.metal, [-s * 0.029, y, 0], [-s * 0.036, y, 0], 0.007, 0.007, 6)
  rod(wheel, m.metal, [-s * 0.15, 0.067, 0.052], [-s * 0.15, 0.086, 0.052], 0.01, 0.009, 6)
  // The flex line changes parents at axle height. Here the leg's stretch
  // and the axle's translation agree even under full compression or folding.
  const joint = new T.Vector3(-s * 0.224, 0, 0.046)
  const loop = new T.CatmullRomCurve3([
    joint, new T.Vector3(-s * 0.194, -0.012, 0.068),
    new T.Vector3(-s * 0.165, 0.042, 0.087), new T.Vector3(-s * 0.15, 0.08, 0.052),
  ])
  mesh(wheel, new T.TubeGeometry(loop, 10, 0.005, 6), m.seal)
  return joint
}

export function gear(body: T.Group, root: T.Group, m: Finishes, rudder: T.Object3D) {
  // The directional shadow is too coarse to show tire contact during a walkaround.
  // Fade this small ambient shadow out as the aircraft starts rolling.
  const c = canvas(64)
  const shade = c.createRadialGradient(32, 32, 0, 32, 32, 32)
  shade.addColorStop(0, '#000000c0')
  shade.addColorStop(0.39, '#0000009d')
  shade.addColorStop(1, '#00000000')
  c.fillStyle = shade
  c.fillRect(0, 0, 64, 64)
  const shadow = new T.MeshStandardMaterial({
    map: texture(c),
    transparent: true,
    depthWrite: false,
    roughness: 1,
  })
  const first = root.children.length
  const contact = group(root)
  const { main, tail, track, mainAhead, tailBehind, tailwheelRadius } = compile().gear
  const mainY = main[1],
    mainZ = -main[0]
  for (const x of [-track, track, 0]) {
    const size = x ? 2.4 * tires.Tundra.radius : 3.2 * tailwheelRadius
    mesh(
      contact,
      new T.PlaneGeometry(size * 0.86, size),
      shadow,
      x,
      0,
      x ? -mainAhead : tailBehind,
    ).rotation.x = -Math.PI / 2
  }
  // A broad, faint pool below the cabin connects the three wheel shadows.
  mesh(contact, new T.PlaneGeometry(2.25, 3.77), shadow, 0, -0.001, 0).rotation.x = -Math.PI / 2
  bake(contact, true)
  function wheels(set: Wheels) {
    const pair = group(root, 0, 0, mainZ)
    const hubs: T.Group[] = [], spins: T.Group[] = []
    const tire = casing(set, m)
    const patches: ReturnType<typeof contactPatch>[] = []
    const r = tires[set].radius
    for (const s of [-1, 1]) {
      const hub = group(pair, s * track)
      hubs.push(hub)
      // What turns with the wheel. The tyre itself keeps its flat to the ground, and only the
      // rubber's picture runs round it.
      const turning = group(hub)
      spins.push(turning)
      rod(turning, m.metal, [-0.091, 0, 0], [0.091, 0, 0], 0.102, 0.102, 32)
      // Split rim, dished cover and spindle nut. Seat every fitting on the
      // preceding face so the stack stays closed at grazing angles.
      const axis = (x: number) => [s * x, 0, 0]
      rod(turning, m.rim, axis(0.09), axis(0.098), 0.084, 0.081, 32)
      rod(turning, m.metal, axis(0.097), axis(0.12), 0.052, 0.036, 24)
      rod(turning, m.rim, axis(0.119), axis(0.123), 0.029, 0.027, 16)
      rod(turning, m.metal, axis(0.122), axis(0.13), 0.021, 0.02, 6)
      rod(turning, m.rim, axis(0.129), axis(0.133), 0.011, 0.009, 12)
      for (let i = 0; i < 6; i++) {
        const y = 0.065 * Math.sin((i * Math.PI) / 3),
          z = 0.065 * Math.cos((i * Math.PI) / 3)
        rod(turning, m.metal, [s * 0.097, y, z], [s * 0.101, y, z], 0.012, 0.011, 10)
        rod(turning, m.metal, [s * 0.101, y, z], [s * 0.11, y, z], 0.008, 0.008, 6)
      }
      // Capped valve stem between two bolt heads, tilted clear of the bead.
      const valve = (t: number) => [s * (0.097 + t), 0.067 - 0.31 * t, 0]
      rod(turning, m.rubber, valve(0), valve(0.01), 0.009, 0.005, 8)
      rod(turning, m.metal, valve(0.01), valve(0.026), 0.0045, 0.0045, 8)
      rod(turning, m.rim, valve(0.026), valve(0.036), 0.006, 0.005, 8)
      bake(turning, true)
      const surface = mainCasing(set)
      mesh(hub, surface, tire)
      patches.push(contactPatch(surface, r, tires[set].threePoint))
    }
    return { pair, hubs, spins, patches, tire, radius: r }
  }
  const tundra = wheels('Tundra'),
    standard = wheels('Standard')
  // The simulation gives independent travel at all three contact points.
  const legs = [-1, 1].map((s) => {
    const leg = group(root, s * 0.347, -0.36, 0)
    const shock = group(root, 0, -0.562, -0.614)
    const wheel = group(root, s * track, mainY, mainZ)
    wheel.name = s < 0 ? 'Left axle' : 'Right axle'
    const axleX = track - 0.224
    const axle = [s * (axleX - 0.347), mainY + 0.36, mainZ]
    rod(wheel, m.rim, [-s * 0.244, 0, 0], [0, 0, 0], 0.033)
    const joint = brake(wheel, m, s)
    for (const z of [-0.827, 0.144]) {
      rod(leg, m.yellow, [0, 0, z], axle, 0.029, 0.024, 12)
      rod(body, m.rim, [s * 0.327, -0.362, z], [s * 0.396, -0.362, z], 0.036, 0.036, 6)
      rod(body, m.metal, [s * 0.396, -0.362, z], [s * 0.409, -0.362, z], 0.013, 0.013, 6)
    }
    // Fabric over the vee, laced round both tubes and cut square above the axle.
    const reach = new T.Vector3(...axle)
    const across = new T.Vector3(reach.y, -reach.x, 0).normalize().multiplyScalar(-s)
    loft(leg, m.yellow, 9, 33, (i, j) => {
      const t = 0.012 + 0.868 * (i / 8)
      const front = T.MathUtils.lerp(-0.827, axle[2], t), rear = T.MathUtils.lerp(0.144, axle[2], t)
      const r = T.MathUtils.lerp(0.032, 0.027, t), a = (j / 32) * 2 * Math.PI
      const middle = (front + rear) / 2, half = (rear - front) / 2 + r
      // Flat between the tubes, drawn in a little by the dope.
      const e = Math.cos(a), f = Math.sin(a)
      const z = middle + half * Math.sign(e) * Math.abs(e) ** 0.45
      const edge = Math.max(0, 1 - (half - Math.abs(z - middle)) / r)
      const thick = r * Math.sqrt(Math.max(0, 1 - edge * edge)) * (1 - 0.3 * (1 - ((z - middle) / half) ** 2)) * Math.sign(f || 1)
      return [reach.x * t + across.x * thick, reach.y * t + across.y * thick, z, j / 32, t]
    }, s < 0)
    // Flexible brake hose with a service loop at the caliper.
    const line = new T.CatmullRomCurve3([
      new T.Vector3(-s * 0.02, 0.012, 0.08),
      new T.Vector3(s * 0.085, -0.17, -0.09),
      new T.Vector3(s * 0.345, axle[1] + 0.1, mainZ + 0.05),
      joint.add(new T.Vector3(s * (track - legPivot.out), axle[1], mainZ)),
    ])
    mesh(leg, new T.TubeGeometry(line, 14, 0.005, 6), m.seal)
    for (const t of [0.25, 0.57, 0.77])
      rod(
        leg,
        m.metal,
        line.getPoint(t).toArray(),
        line.getPoint(t + 0.019).toArray(),
        0.009,
        0.009,
        7,
      )
    rod(body, m.rim, [s * 0.33, -0.358, -0.768], [0, -0.562, -0.614], 0.021)
    const along = (f: number) => [s * axleX * f, (mainY + 0.562) * f, (mainZ + 0.614) * f]
    rod(shock, m.metal, along(0), along(1), 0.019)
    // Gathered rubber boots over the two bungee packs. Pinch the
    // shroud under the middle band and roll the lips over the end ties.
    const direction = new T.Vector3(...along(1))
    const wrap = [
      [0.08, 0.02], [0.09, 0.043], [0.11, 0.049], [0.122, 0.046],
      [0.15, 0.055], [0.183, 0.052], [0.231, 0.057], [0.31, 0.055],
      [0.345, 0.046], [0.364, 0.046], [0.402, 0.056], [0.51, 0.054],
      [0.54, 0.056], [0.58, 0.047], [0.6, 0.051], [0.621, 0.045], [0.64, 0.02],
    ].map(([t, radius]) => new T.Vector2(radius, t * direction.length()))
    const boot = mesh(shock, new T.LatheGeometry(wrap, 14), m.seal)
    boot.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), direction.normalize())
    for (const t of [0.094, 0.345, 0.603])
      rod(shock, m.metal, along(t), along(t + 0.014), 0.051, 0.051, 14)
    rod(shock, m.rim, along(0.86), along(0.93), 0.024, 0.026)
    for (const part of [leg, shock, wheel]) bake(part, true)
    return { leg, shock, wheel }
  })
  const spring = group(root, 0, -0.023, 4.081)
  spring.name = 'Tail spring'
  // Locate the fork at the axle first. The stack of leaves runs from the
  // fuselage hardpoint to the top bearing, with the wheel trailing the swivel.
  const down = spring.position.y - tail[1], aft = -tail[0] - spring.position.z
  const fork = group(spring, 0, -down, aft)
  const leafY = 0.143 - down, leafZ = aft - 0.094
  for (let j = 0; j < 4; j++) {
    const length = 1 - j * 0.13
    const leaf = new T.CatmullRomCurve3([
      new T.Vector3(0, j * 0.012, 0),
      new T.Vector3(0, leafY * 0.38 * length + j * 0.012, leafZ * 0.53 * length),
      new T.Vector3(0, leafY * length + j * 0.012, leafZ * length),
    ])
    // Wind the bottom face towards the ground and close the exposed
    // ends of each progressively shorter leaf.
    const corner = (i: number, k: number): Point => {
      const { y, z } = leaf.getPoint(i / 8)
      const half = i === 8 && j > 0 ? 0.026 : 0.034
      return [k === 1 || k === 2 ? -half : half, y + (k === 2 || k === 3 ? 0.011 : 0), z]
    }
    loft(spring, m.rim, 9, 5, (i, k) => [...corner(i, k), i / 8, k / 4])
    sheet(spring, m.rim, corner(8, 3), corner(8, 2), corner(8, 1), corner(8, 0))
    sheet(spring, m.rim, corner(0, 0), corner(0, 1), corner(0, 2), corner(0, 3))
  }
  box(spring, m.metal, 0, -0.012, 0.034, 0.093, 0.057, 0.068).rotation.x = 0.47
  // Saddle clamp over the stacked leaves, and the swivel bearing races.
  const saddle = group(spring, 0, leafY * 0.38 + 0.02, leafZ * 0.53)
  saddle.rotation.x = Math.atan2(-leafY, leafZ)
  for (const y of [-0.023, 0.023]) box(saddle, m.metal, 0, y, 0, 0.097, 0.007, 0.042)
  for (const x of [-0.041, 0.041]) {
    rod(saddle, m.rim, [x, -0.032, 0], [x, 0.031, 0], 0.006)
    rod(saddle, m.metal, [x, 0.025, 0], [x, 0.036, 0], 0.01, 0.01, 6)
  }
  const bearing = (y: number) => [0, y, -0.094 - (y - 0.143) * 0.25]
  rod(fork, m.metal, bearing(0.168), bearing(0.071), 0.025, 0.025, 16)
  for (const y of [0.163, 0.112, 0.086])
    rod(fork, m.rim, bearing(y), bearing(y - 0.009), 0.031, 0.031, 18)
  const steering = (s: number) => new T.Vector3(s * 0.094, 0.12, bearing(0.12)[2])
  rod(fork, m.rim, steering(-1).toArray(), steering(1).toArray(), 0.01)
  // Split rim, shoulder and dusty tread. Keep the fork outside the sidewalls.
  const band = tireGeometry([
    [0.035, 0.017],
    [0.042, 0.024],
    [0.056, 0.027],
    [0.065, 0.026],
    [0.072, 0.021],
    [0.075, 0.013],
    [tailwheelRadius, 0],
  ], 40)
  const uv = band.getAttribute('uv')
  for (let i = 0; i < uv.count; i++) uv.setY(i, 0.29 + uv.getY(i) * 0.42)
  // A hard little tyre of its own, turning faster than the mains.
  const small = tundra.tire.clone()
  for (const map of ['map', 'normalMap'] as const) (small[map] = tundra.tire[map]!.clone()).needsUpdate = true
  const castor = group(fork)
  mesh(castor, band, small)
  rod(castor, m.metal, [-0.024, 0, 0], [0.024, 0, 0], 0.039, 0.039, 24)
  for (const s of [-1, 1]) {
    const spindle = (x: number) => [s * x, 0, 0]
    const shoulder = [s * 0.046, 0.077, bearing(0.077)[2]]
    rod(fork, m.metal, bearing(0.077), shoulder, 0.016)
    rod(fork, m.rim, shoulder, spindle(0.046), 0.014)
    rod(castor, m.rim, spindle(0.024), spindle(0.026), 0.032, 0.032, 24)
    rod(fork, m.metal, spindle(0.026), spindle(0.042), 0.021, 0.016, 18)
    rod(fork, m.rim, spindle(0.04), spindle(0.057), 0.016, 0.015, 16)
    rod(fork, m.metal, spindle(0.057), spindle(0.064), 0.011, 0.011, 6)
    for (let i = 0; i < 5; i++) {
      const a = i * Math.PI * 0.4
      const y = 0.026 * Math.sin(a), z = 0.026 * Math.cos(a)
      rod(castor, m.metal, [s * 0.026, y, z], [s * 0.03, y, z], 0.003, 0.003, 6)
    }
    for (const y of [0.077, 0.12])
      rod(fork, m.metal, [s * 0.046, y - 0.012, bearing(y)[2]], [s * 0.046, y + 0.012, bearing(y)[2]], 0.006, 0.006, 6)
  }
  castor.removeFromParent()
  bake(spring, true)
  bake(castor, true)
  castor.position.copy(fork.position)
  spring.add(castor)
  const chains = [-1, 1].map((s) => {
    const chain = group(root)
    // A tension spring runs between the steering arm and the last link.
    const coil = new T.CatmullRomCurve3(
      Array.from({ length: 73 }, (_, i) => {
        const a = (Math.PI * i) / 4
        return new T.Vector3(0.012 * Math.cos(a), 0.321 + 0.00225 * i, 0.012 * Math.sin(a))
      }),
    )
    mesh(chain, new T.TubeGeometry(coil, 72, 0.0027, 5), m.metal)
    for (const [y, end] of [[0.321, 0.31], [0.483, 0.497]])
      rod(chain, m.metal, [0.012, y, 0], [0.005, end, 0], 0.0027, 0.0027, 6)
    for (const y of [0.32, 0.489])
      mesh(chain, new T.TorusGeometry(0.011, 0.0025, 4, 10), m.metal, 0.001, y, 0)
    for (let i = 0; i < 12; i++) {
      const link = mesh(
        chain,
        new T.TorusGeometry(0.008, 0.002, 4, 8),
        m.metal,
        0,
        0.014 + i * 0.026,
        0,
      )
      link.scale.y = 2.2
      link.rotation.y = ((i % 2) * Math.PI) / 2
    }
    bake(chain, true)
    const horn = new T.Vector3(...rudderHorn(s)).sub(rudder.position)
    const arm = steering(s).add(fork.position)
    const delta = new T.Vector3()
    const up = new T.Vector3(0, 1, 0)
    return () => {
      chain.position.copy(horn).applyQuaternion(rudder.quaternion).add(rudder.position)
      delta
        .copy(arm)
        .applyQuaternion(spring.quaternion)
        .add(spring.position)
        .sub(chain.position)
      chain.scale.y = delta.length() / 0.5
      chain.quaternion.setFromUnitVectors(up, delta.normalize())
    }
  })
  const rolling = root.children.slice(first) // what comes off when the floats go on
  let posed = false,
    lastRudder = 0,
    lastSpring = 0
  // Ground run, m, and what the wheels still turn at once they are off it, m/s.
  let run = 0, coast = 0, atX = NaN, atZ = 0, clock = 0
  function roll(p: Plane) {
    const dt = p.time - clock, moved = (p.x - atX) * Math.sin(p.heading) - (p.z - atZ) * Math.cos(p.heading)
    clock = p.time
    atX = p.x
    atZ = p.z
    let step = 0
    if (p.ground && Math.abs(moved) < 5) {
      step = moved
      if (dt > 0.001) coast = moved / dt
    } else if (dt > 0 && dt < 0.5) step = (coast *= Math.exp(-dt * 0.35)) * dt
    if (!step) return
    run += step
    for (const { spins, tire, radius } of [tundra, standard]) {
      const turns = (run / (2 * Math.PI * radius)) % 1
      for (const spin of spins) spin.rotation.x = -turns * 2 * Math.PI
      tire.map!.offset.x = tire.normalMap!.offset.x = -turns
      // Past a fast walk the eye no longer holds the blocks, and a frame would catch them at random.
      tire.normalScale.setScalar(1 - 0.85 * smooth(4, 14, Math.abs(coast)))
    }
    const turns = (run / (2 * Math.PI * tailwheelRadius)) % 1
    castor.rotation.x = -turns * 2 * Math.PI
    small.map!.offset.x = small.normalMap!.offset.x = -turns
  }
  return (p: Plane, cockpit: boolean) => {
    for (const part of rolling) part.visible = !p.floats
    if (p.floats) return
    contact.visible = !cockpit && p.ground && p.speed < 6 && !!runway(p.x, p.z)
    if (contact.visible) {
      contact.rotation.x = -p.pitch
      contact.position.set(0, -p.clearance + 0.026, 0).applyEuler(contact.rotation)
      shadow.opacity = clamp(1 - p.speed / 6)
    }
    roll(p)
    tundra.pair.visible = p.fitted === 'Tundra'
    standard.pair.visible = p.fitted === 'Standard'
    const { hubs, patches } = tundra.pair.visible ? tundra : standard
    const rest = p.gearRest
    const travel = (i: number) =>
      clamp(p.gearCompression[i] - rest[i], -rest[i], i === 2 ? 0.082 : 0.185)
    const angle = p.gear.threePoint
    for (let i = 0; i < 2; i++) {
      const { leg, shock, wheel } = legs[i]
      const displacement = travel(i)
      const y = mainY + displacement / Math.cos(angle)
      if (!cockpit) patches[i](1 + displacement / rest[i])
      leg.scale.y = (y + 0.36) / (mainY + 0.36)
      shock.scale.y = (y + 0.562) / (mainY + 0.562)
      wheel.position.y = hubs[i].position.y = y
      hubs[i].rotation.z = cockpit ? 0 : (i ? 1 : -1) * p.rumble * 0.016 * Math.sin(p.time * 67)
      // Damage (src/sim/damage): a bent or folded vee swings the wheel up and out about the
      // longeron, the shock strut follows it, and a flat tyre sags onto its rim.
      const s = i ? 1 : -1
      const turn = s * foldAngle * (p.damage ? folding(p.damage, i as 0 | 1) : 0)
      const flat = p.damage ? smooth(0.4, 0.8, p.damage.parts[i ? 'tyreRight' : 'tyreLeft']) : 0
      leg.rotation.z = wheel.rotation.z = turn
      shock.rotation.z = turn * 0.7
      hubs[i].rotation.z += turn
      const dx = s * (track - legPivot.out),
        dy = y - legPivot.up
      wheel.position.x = hubs[i].position.x = s * legPivot.out + dx * Math.cos(turn) - dy * Math.sin(turn)
      wheel.position.y = hubs[i].position.y = legPivot.up + dx * Math.sin(turn) + dy * Math.cos(turn)
      hubs[i].scale.y = 1 - 0.35 * flat
    }
    const restAngle = Math.atan2(down, aft) + angle
    spring.rotation.x =
      Math.asin(clamp(Math.sin(restAngle) - travel(2) / Math.hypot(down, aft), -1, 1)) -
      restAngle -
      0.35 * smooth(0.4, 0.9, p.damage?.parts.tailwheel ?? 0)
    if (
      !cockpit &&
      (!posed ||
        Math.abs(rudder.rotation.y - lastRudder) > 1e-5 ||
        Math.abs(spring.rotation.x - lastSpring) > 1e-5)
    ) {
      posed = true
      lastRudder = rudder.rotation.y
      lastSpring = spring.rotation.x
      for (const pose of chains) pose()
    }
  }
}
