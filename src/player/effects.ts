import * as T from 'three'
import { clipCurve, clipRange, firearms, type Clip, type FirearmSound } from '../audio/firearms'
import { sends } from '../audio/space'
import { altitude } from '../land'
import type { Surface } from './body'

// The gunshots and gun handling, rendered once for the page (see src/audio/firearms.ts).
const guns = firearms()

// Synthesized sounds for the walk: gunshots, answered by the land or the room, the actions of both guns,
// footsteps on gravel and grass, fuel pouring, the door. Uses the game's audio context.
export function sounds(context: () => AudioContext | undefined, muted: () => boolean, snowCold: () => number = () => 0.5) {
  guns.warm()
  type Bus = { ctx: AudioContext; out: GainNode; gun: GainNode; noise: AudioBuffer; buffers: Map<Clip, AudioBuffer>; nodes: AudioNode[] }
  let bus: Bus | undefined
  function ready() {
    const ctx = context()
    if (!ctx || ctx.state === 'closed') return undefined
    if (bus?.ctx !== ctx) {
      const out = ctx.createGain()
      out.connect(ctx.destination)
      // Everything close and quiet is answered by a room, never by the mountains.
      out.connect(sends(ctx).near)
      // The guns go through a soft clipper: loud, but never clipping.
      // The gain scales the bus into the clipper's input range.
      const gun = ctx.createGain(),
        clipper = ctx.createWaveShaper()
      clipper.curve = clipCurve()
      gun.connect(clipper).connect(ctx.destination)
      const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const d = noise.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
      bus = { ctx, out, gun, noise, buffers: new Map(), nodes: [out, gun, clipper] }
    }
    bus.out.gain.value = muted() ? 0 : 1
    bus.gun.gain.value = muted() ? 0 : 1 / clipRange
    return bus
  }
  // A rendered gun sound on the gun bus, a little different in pitch and level each time.
  function play(name: FirearmSound, gain: number, detune: number, heard: 'shot' | 'near' = 'near') {
    const b = ready()
    if (!b) return
    const clip = guns.pick(name)
    let buffer = b.buffers.get(clip)
    if (!buffer) {
      const made = b.ctx.createBuffer(clip.channels.length, clip.channels[0].length, clip.rate)
      clip.channels.forEach((c, i) => made.copyToChannel(c, i))
      b.buffers.set(clip, (buffer = made))
    }
    const src = b.ctx.createBufferSource(),
      g = b.ctx.createGain()
    src.buffer = buffer
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * detune
    g.gain.value = gain * (1 - Math.random() * 0.12)
    src.connect(g).connect(b.gun)
    if (!muted()) g.connect(sends(b.ctx)[heard])
    src.start()
  }
  // Which gun is in hand, as far as the last shot or handling sound tells.
  let held: 'shotgun' | 'revolver' = 'shotgun'
  const handle = (name: FirearmSound, kind: typeof held) => {
    held = kind
    play(name, 1, 0.04)
  }
  // A burst of filtered noise with an exponential decay.
  function burst(o: { gain: number; decay: number; freq: number; q?: number; type?: BiquadFilterType; at?: number; attack?: number; rate?: number }) {
    const b = ready()
    if (!b) return
    const t = b.ctx.currentTime + (o.at ?? 0)
    const src = b.ctx.createBufferSource()
    src.buffer = b.noise
    src.playbackRate.value = o.rate ?? 1
    const f = b.ctx.createBiquadFilter()
    f.type = o.type ?? 'bandpass'
    f.frequency.value = o.freq
    f.Q.value = o.q ?? 1
    const g = b.ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(o.gain, t + (o.attack ?? 0.002))
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.decay)
    src.connect(f).connect(g).connect(b.out)
    src.start(t, Math.random() * 0.5)
    src.stop(t + o.decay + 0.05)
  }
  function thump(freq: number, gain: number, decay: number, at = 0) {
    const b = ready()
    if (!b) return
    const t = b.ctx.currentTime + at
    const osc = b.ctx.createOscillator()
    osc.frequency.setValueAtTime(freq, t)
    osc.frequency.exponentialRampToValueAtTime(freq * 0.35, t + decay)
    const g = b.ctx.createGain()
    g.gain.setValueAtTime(gain, t)
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay)
    osc.connect(g).connect(b.out)
    osc.start(t)
    osc.stop(t + decay + 0.05)
  }
  const click = (gain = 0.25, freq = 3200, at = 0) => burst({ gain, decay: 0.035, freq, q: 3, at })
  let pouring: { src: AudioBufferSourceNode; g: GainNode } | undefined
  return {
    // The shot close up, and its own tail off the nearby ground and trees. The land answers from echo.ts.
    shot(kind: 'shotgun' | 'revolver') {
      held = kind
      play(kind, 1, 0.025, 'shot')
      const b = ready()
      play(kind === 'shotgun' ? 'shotgunTail' : 'revolverTail', 1 - 0.7 * (b ? sends(b.ctx).hush : 0), 0.03)
    },
    dry: (kind = held) => handle(kind === 'shotgun' ? 'dryShotgun' : 'dryRevolver', kind),
    pump: () => handle('pump', 'shotgun'),
    insert: () => handle('insert', 'shotgun'),
    open: () => handle('open', 'revolver'),
    eject: () => handle('eject', 'revolver'),
    load: () => handle('load', 'revolver'),
    close: () => handle('close', 'revolver'),
    step(surface: 'gravel' | 'grass' | 'metal' | 'snow' | 'mud' | 'snowshoe', loud: number) {
      const r = Math.random
      // A boot: a soft heel thud, then the ground settling under it.
      thump(85 + r() * 25, 0.1 * loud, 0.07)
      if (surface === 'gravel') {
        // Crunch: a scatter of short stone ticks over the roll of the foot.
        burst({ gain: 0.05 * loud, decay: 0.1, freq: 700, q: 0.7, type: 'lowpass', at: 0.01 })
        for (let i = 0; i < 8; i++)
          burst({ gain: (0.02 + r() * 0.045) * loud, decay: 0.012 + r() * 0.02, freq: 1600 + r() * 3200, q: 1.2, at: 0.008 + r() * r() * 0.11 })
      } else if (surface === 'snow') {
        // Wet snow only packs, soft and dull. The colder it is, the more it sticks and lets go under
        // the weight, until by -13 °C every step creaks.
        const cold = snowCold()
        burst({ gain: 0.09 * loud, decay: 0.2, freq: 650 + 550 * cold + r() * 300, q: 0.8, type: 'lowpass', attack: 0.04, rate: 0.8 })
        const slips = Math.round(9 * cold), note = 900 + r() * 500
        for (let i = 0; i < slips; i++)
          burst({ gain: (0.02 + r() * 0.035) * loud * cold, decay: 0.022, freq: note + i * 60 + r() * 120, q: 7, at: 0.025 + i * 0.017 + r() * 0.006 })
      } else if (surface === 'snowshoe') {
        // A broad, soft pat, then the lacing and the tail hissing through as the shoe slides on.
        burst({ gain: 0.12 * loud, decay: 0.16, freq: 420 + r() * 120, q: 0.7, type: 'lowpass', attack: 0.015 })
        burst({ gain: 0.035 * loud, decay: 0.32, freq: 2600 + r() * 700, q: 0.8, at: 0.1, attack: 0.12, rate: 0.9 })
        for (let i = 0; i < 2; i++) burst({ gain: 0.03 * loud, decay: 0.03, freq: 900 + r() * 500, q: 5, at: 0.04 + r() * 0.09 })
      } else if (surface === 'mud') {
        // In with a slap, then the suck of the boot coming out.
        burst({ gain: 0.1 * loud, decay: 0.09, freq: 480 + r() * 160, q: 1, type: 'lowpass', attack: 0.01 })
        // It rises as the hole fills with air, and ends in a pop.
        const out = 0.15 + r() * 0.05
        for (let i = 0; i < 3; i++)
          burst({ gain: (0.05 + 0.025 * i) * loud, decay: 0.075, freq: 420 + 330 * i + r() * 150, q: 4, at: out + i * 0.045, attack: 0.03, rate: 0.8 })
        thump(230 + r() * 80, 0.05 * loud, 0.04, out + 0.15)
      } else
        burst({ gain: 0.07 * loud, decay: 0.15, freq: 650 + r() * 250, q: 0.6, type: 'lowpass', attack: 0.02, rate: 0.7 })
    },
    land(loud: number) {
      thump(70, 0.35 * loud, 0.15)
      burst({ gain: 0.18 * loud, decay: 0.16, freq: 1000, q: 0.7, type: 'lowpass' })
    },
    handle: () => burst({ gain: 0.18, decay: 0.1, freq: 900, q: 1.5 }),
    door(open: boolean) {
      click(0.3, 2600)
      burst({ gain: 0.12, decay: 0.35, freq: open ? 520 : 420, q: 6, at: 0.05 })
      if (!open) thump(160, 0.25, 0.08, 0.32)
    },
    // The blade going in and the load coming off it.
    dig(what: 'snow' | 'mud') {
      const snow = what === 'snow', r = Math.random
      burst({ gain: snow ? 0.16 : 0.13, decay: 0.24, freq: (snow ? 1500 : 620) + r() * 250, q: 0.8, attack: 0.05, rate: snow ? 0.9 : 0.7 })
      if (snow) for (let i = 0; i < 4; i++) burst({ gain: 0.02 + r() * 0.02, decay: 0.03, freq: 2100 + r() * 1300, q: 3, at: 0.05 + r() * 0.14 })
      else burst({ gain: 0.1, decay: 0.16, freq: 1000 + r() * 300, q: 4, at: 0.24, attack: 0.07, rate: 0.8 })
      thump(snow ? 70 : 95, snow ? 0.12 : 0.2, 0.1, 0.52)
      burst({ gain: 0.07, decay: 0.2, freq: snow ? 800 : 450, q: 0.7, type: 'lowpass', at: 0.52, attack: 0.02 })
    },
    // A board dropped flat.
    board() {
      thump(170, 0.28, 0.09)
      burst({ gain: 0.12, decay: 0.07, freq: 820, q: 2.5 })
      burst({ gain: 0.05, decay: 0.06, freq: 1150, q: 3, at: 0.07 })
    },
    // Two leather straps pulled through their buckles.
    strap() {
      for (const at of [0, 0.32]) {
        burst({ gain: 0.09, decay: 0.2, freq: 1700, q: 1.4, at, attack: 0.09 })
        click(0.12, 3000, at + 0.2)
      }
    },
    thud: (loud: number) => thump(110, 0.3 * loud, 0.12),
    // The gascolator's drain valve pushed up, and a short trickle into the cup.
    drain() {
      click(0.22, 2400)
      burst({ gain: 0.07, decay: 0.6, freq: 1500, q: 2.5, at: 0.04, attack: 0.05, rate: 0.8 })
    },
    pour(on: boolean) {
      const b = ready()
      if (!b) return
      if (on && !pouring) {
        const src = b.ctx.createBufferSource()
        src.buffer = b.noise
        src.loop = true
        const f = b.ctx.createBiquadFilter()
        f.type = 'bandpass'
        f.frequency.value = 700
        f.Q.value = 2
        const lfo = b.ctx.createOscillator(),
          depth = b.ctx.createGain()
        lfo.frequency.value = 7
        depth.gain.value = 260
        lfo.connect(depth).connect(f.frequency)
        const g = b.ctx.createGain()
        g.gain.value = 0
        g.gain.setTargetAtTime(0.16, b.ctx.currentTime, 0.1)
        src.connect(f).connect(g).connect(b.out)
        src.start()
        lfo.start()
        src.onended = () => lfo.stop()
        pouring = { src, g }
      } else if (!on && pouring) {
        const p = pouring
        p.g.gain.setTargetAtTime(0, b.ctx.currentTime, 0.06)
        p.src.stop(b.ctx.currentTime + 0.3)
        pouring = undefined
      }
    },
    dispose() {
      pouring?.src.stop()
      for (const n of bus?.nodes ?? []) n.disconnect()
      bus = undefined
    },
  }
}
export type Sounds = ReturnType<typeof sounds>

// Dust and debris where shots land, the muzzle flash light, and spent cases.
export function particles(scene: T.Scene) {
  const group = new T.Group()
  const flash = new T.PointLight(0xffb066, 0, 9, 2)
  flash.castShadow = false
  // Keep the muzzle light visible at zero intensity so NUM_POINT_LIGHTS never flips
  // on walk/cockpit transitions or weapon draw (avoids full-scene shader recompiles).
  flash.visible = true
  group.add(flash)
  scene.add(group)
  const smoke = (() => {
    const c = document.createElement('canvas')
    c.width = c.height = 64
    const ctx = c.getContext('2d')!
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(255,255,255,0.9)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.35)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
    return new T.CanvasTexture(c)
  })()
  type Puff = { sprite: T.Sprite; life: number; age: number; vel: T.Vector3; grow: number }
  const puffs: Puff[] = []
  for (let i = 0; i < 48; i++) {
    const sprite = new T.Sprite(new T.SpriteMaterial({ map: smoke, transparent: true, depthWrite: false, opacity: 0 }))
    sprite.visible = false
    group.add(sprite)
    puffs.push({ sprite, life: 1, age: 1, vel: new T.Vector3(), grow: 1 })
  }
  let next = 0
  const tints: Record<Surface | 'muzzle', number> = {
    terrain: 0x8a7a62,
    obstacle: 0x6e5a42,
    plane: 0xe0b040,
    item: 0x9a9a9a,
    muzzle: 0xcfcac0,
  }
  function puff(at: T.Vector3, vel: T.Vector3, size: number, life: number, color: number, opacity = 0.7) {
    const p = puffs[next++ % puffs.length]
    p.sprite.position.copy(at)
    p.sprite.scale.setScalar(size)
    p.sprite.material.color.setHex(color)
    p.sprite.material.opacity = opacity
    p.sprite.material.rotation = Math.random() * 6.28
    p.sprite.visible = true
    p.vel.copy(vel)
    p.age = 0
    p.life = life
    p.grow = size * 1.8
    p.sprite.userData.opacity = opacity
  }
  // Spent shotgun hulls and revolver cases: simple ballistic bodies that bounce once and rest.
  type Case = { mesh: T.Object3D; vel: T.Vector3; spin: T.Vector3; age: number }
  const cases: Case[] = []
  let flashTime = 0
  const temp = new T.Vector3()
  return {
    setArmed(armed: boolean) {
      if (!armed) {
        flash.intensity = 0
        flashTime = 0
      }
    },
    impact(point: T.Vector3, normal: T.Vector3, what: Surface) {
      const color = tints[what]
      for (let i = 0; i < 3; i++) {
        temp.copy(normal).multiplyScalar(0.5 + Math.random() * 0.8)
        temp.x += (Math.random() - 0.5) * 0.6
        temp.z += (Math.random() - 0.5) * 0.6
        temp.y += 0.25
        puff(point.clone().addScaledVector(normal, 0.05), temp.clone(), 0.18 + Math.random() * 0.2, 0.8 + Math.random() * 0.8, color)
      }
    },
    muzzle(at: T.Vector3, dir: T.Vector3) {
      flash.visible = true
      flash.position.copy(at)
      flash.intensity = 60
      flashTime = 0.06
      puff(at.clone().addScaledVector(dir, 0.15), dir.clone().multiplyScalar(0.9).add(temp.set(0, 0.25, 0)), 0.12, 1.4, tints.muzzle, 0.35)
    },
    // What a shovel throws aside.
    spade(what: 'snow' | 'mud', x: number, z: number, side: T.Vector3) {
      const at = new T.Vector3(x, altitude(x, z) + 0.35, z)
      for (let i = 0; i < 5; i++) {
        temp.copy(side).multiplyScalar(1.4 + Math.random() * 1.2)
        temp.y = 0.8 + Math.random() * 0.8
        puff(at, temp, what === 'snow' ? 0.22 : 0.1, 0.5 + Math.random() * 0.3, what === 'snow' ? 0xe8eef4 : 0x3a2c1e, what === 'snow' ? 0.6 : 0.8)
      }
    },
    eject(mesh: T.Object3D, at: T.Vector3, vel: T.Vector3) {
      mesh.position.copy(at)
      group.add(mesh)
      cases.push({ mesh, vel: vel.clone(), spin: new T.Vector3(Math.random() * 20, Math.random() * 20, Math.random() * 20), age: 0 })
      while (cases.length > 14) {
        const old = cases.shift()!
        group.remove(old.mesh)
        old.mesh.traverse((o) => (o as T.Mesh).geometry?.dispose())
      }
    },
    update(dt: number) {
      flashTime -= dt
      if (flashTime <= 0) flash.intensity = 0
      for (const p of puffs) {
        if (!p.sprite.visible) continue
        p.age += dt
        const t = p.age / p.life
        if (t >= 1) {
          p.sprite.visible = false
          continue
        }
        p.vel.multiplyScalar(Math.exp(-dt * 2.2))
        p.vel.y += dt * 0.15
        p.sprite.position.addScaledVector(p.vel, dt)
        p.sprite.scale.setScalar(p.sprite.scale.x + p.grow * dt)
        p.sprite.material.opacity = p.sprite.userData.opacity * (1 - t) * (1 - t)
      }
      for (const c of cases) {
        c.age += dt
        if (c.vel.lengthSq() === 0) continue
        c.vel.y -= 9.81 * dt
        c.mesh.position.addScaledVector(c.vel, dt)
        c.mesh.rotation.x += c.spin.x * dt
        c.mesh.rotation.y += c.spin.y * dt
        c.mesh.rotation.z += c.spin.z * dt
        const floor = altitude(c.mesh.position.x, c.mesh.position.z) + 0.012
        if (c.mesh.position.y < floor) {
          c.mesh.position.y = floor
          if (Math.abs(c.vel.y) > 1.2) {
            c.vel.y *= -0.3
            c.vel.x *= 0.5
            c.vel.z *= 0.5
            c.spin.multiplyScalar(0.4)
          } else {
            c.vel.set(0, 0, 0)
            c.mesh.rotation.set(Math.PI / 2, c.mesh.rotation.y, 0)
          }
        }
      }
    },
    dispose() {
      scene.remove(group)
      for (const c of cases) c.mesh.traverse(o => (o as T.Mesh).geometry?.dispose())
      cases.length = 0
      smoke.dispose()
      for (const p of puffs) p.sprite.material.dispose()
    },
  }
}
export type Particles = ReturnType<typeof particles>
