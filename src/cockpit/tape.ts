// Two battered cassette players: a flat one propped on the airplane's dash, wired to its bus, and a
// bigger one on the hangar workbench, on the mains. Each is a thing with a place: its speaker is
// heard from there, through the cabin, the headset, the engine or a wall like anything else.
//
// The works are in deck.ts and the recordings in src/audio/tape.ts. This file is what you see, press
// and hear.
import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Sound } from '../audio'
import { clack, sideLength, tapeRate, tapes, type Clack, type TapeId } from '../audio/tape'
import { absorptionCutoff } from '../audio/space'
import { box, group, mesh, rod } from '../shapes'
import { prompt } from '../ui/bindings'
import { Deck, keys, wow, type DeckKey } from './deck'
import type { CockpitControls } from './interaction'

// ── The machine ──

const W = 0.17, H = 0.05, D = 0.15
const pitch = 0.031 // between keys
const names: Record<DeckKey, string> = { rewind: 'Rewind', play: 'Play', forward: 'Fast forward', stop: 'Stop', eject: 'Eject' }
const paint = (color: number, roughness: number, metalness = 0) => new T.MeshStandardMaterial({ color, roughness, metalness })

function drawn(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d')!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return new T.MeshStandardMaterial({ map, roughness: 0.8 })
}
// The paper label of a home-made tape, in ballpoint.
const label = (id: TapeId) =>
  drawn(256, 96, (c) => {
    const t = tapes.find((x) => x.id === id)!
    c.fillStyle = '#e9e2cb'
    c.fillRect(0, 0, 256, 96)
    c.fillStyle = '#b4472f'
    c.fillRect(0, 0, 256, 12)
    c.fillStyle = '#26345e'
    c.font = "bold 32px 'Courier New', 'IBM Plex Mono', monospace"
    c.fillText(t.title, 14, 52, 228)
    c.font = "22px 'Courier New', 'IBM Plex Mono', monospace"
    c.fillText(t.kind, 14, 82, 228)
  })
// The key signs, screened on the front under the keys and half rubbed off.
const signs = () =>
  drawn(512, 48, (c) => {
    c.fillStyle = '#2b2c2b'
    c.fillRect(0, 0, 512, 48)
    c.fillStyle = '#cfc7ae'
    const arrow = (x: number, way: number) => {
      c.beginPath()
      c.moveTo(x - way * 9, 12)
      c.lineTo(x + way * 9, 24)
      c.lineTo(x - way * 9, 36)
      c.fill()
    }
    for (const [i, key] of keys.entries()) {
      const x = 256 + ((i - 2) * pitch * 512) / W
      if (key === 'rewind') arrow(x - 9, -1), arrow(x + 9, -1)
      if (key === 'play') arrow(x, 1)
      if (key === 'forward') arrow(x - 9, 1), arrow(x + 9, 1)
      if (key === 'stop') c.fillRect(x - 10, 14, 20, 20)
      if (key === 'eject') c.fillRect(x - 12, 30, 24, 5), c.beginPath(), c.moveTo(x - 12, 26), c.lineTo(x, 11), c.lineTo(x + 12, 26), c.fill()
    }
    c.fillStyle = '#2b2c2b66'
    for (let i = 0; i < 70; i++) c.fillRect((i * 97) % 512, (i * 53) % 48, 14, 1.5)
  })

/** Draws the painted pieces that move together as one, each keeping its colour. */
function fuse(part: T.Group, plastic: T.Material) {
  const pieces = part.children.filter((o): o is T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> => o instanceof T.Mesh && !o.material.map)
  const shapes = pieces.map((o) => {
    o.updateMatrix()
    const g = o.geometry.toNonIndexed().applyMatrix4(o.matrix), n = g.getAttribute('position').count
    g.deleteAttribute('uv')
    g.setAttribute('color', new T.Float32BufferAttribute(Array.from({ length: n }, () => o.material.color.toArray()).flat(), 3))
    o.geometry.dispose()
    return g
  })
  part.remove(...pieces)
  mesh(part, mergeGeometries(shapes), plastic)
  for (const g of shapes) g.dispose()
}

/** The player's meshes, base centre at the origin and its keys facing +z. */
function machine(shell: number) {
  const root = new T.Group()
  root.name = 'tape player'
  const body = paint(shell, 0.62), dark = paint(0x1d1e1d, 0.7), steel = paint(0xaaa9a2, 0.35, 1), worn = paint(0x8f8b80, 0.55, 0.6)
  const labels = Object.fromEntries(tapes.map((t) => [t.id, label(t.id)])) as Record<TapeId, T.MeshStandardMaterial>
  box(root, body, 0, H / 2, 0, W, H, D)
  // Rubbed to bare plastic along the edges, with a split corner held by tape.
  box(root, worn, 0, H, D / 2, W * 0.98, 0.0016, 0.0016)
  box(root, worn, -W / 2, H * 0.6, D / 2, 0.0016, H * 0.7, 0.0016)
  box(root, paint(0x9c9b93, 0.75), W / 2 - 0.018, H - 0.004, -D / 2 + 0.02, 0.038, 0.0095, 0.042)
  mesh(root, new T.PlaneGeometry(W - 0.006, 0.016), signs(), 0, 0.011, D / 2 + 0.0004)
  // Speaker slots over a dark cone, on the right of the top.
  box(root, dark, 0.06, H, -0.012, 0.038, 0.0012, 0.098)
  for (let i = 0; i < 9; i++) box(root, body, 0.06, H + 0.0008, -0.055 + i * 0.0108, 0.038, 0.0016, 0.0045)
  // A carrying handle, folded back, and the bent stub of an aerial.
  for (const x of [-1, 1]) rod(root, steel, [x * W * 0.46, H * 0.7, -D / 2], [x * W * 0.46, H * 0.7, -D / 2 - 0.02], 0.003)
  rod(root, steel, [-W * 0.46, H * 0.7, -D / 2 - 0.02], [W * 0.46, H * 0.7, -D / 2 - 0.02], 0.0035)

  // The lid lifts at its back edge with the cassette in it.
  const lid = group(root, -0.022, H, -0.062)
  box(root, dark, -0.022, H - 0.0006, -0.024, 0.11, 0.002, 0.074)
  const cassette = group(lid, 0, 0.002, 0.038)
  box(cassette, dark, 0, 0, 0, 0.1, 0.009, 0.064)
  const card = mesh(cassette, new T.PlaneGeometry(0.09, 0.034), labels['gravel-bar'], 0, 0.0047, 0.01)
  card.rotation.x = -Math.PI / 2
  const spools = [-0.021, 0.021].map((x) => {
    const hub = group(cassette, x, 0.0048, -0.018)
    for (let i = 0; i < 3; i++) {
      const tooth = box(hub, steel, 0, 0, 0, 0.0016, 0.001, 0.009)
      tooth.rotation.y = (i * Math.PI) / 3
    }
    return hub
  })
  for (const x of [-0.053, 0.053]) box(lid, body, x, 0.005, 0.038, 0.005, 0.01, 0.078)
  for (const z of [0.001, 0.0755]) box(lid, body, 0, 0.005, z, 0.11, 0.01, 0.005)
  // The next tape, lying beside the machine where a hand finds it.
  const spare = group(root, W / 2 + 0.062, 0.006, 0.02)
  spare.rotation.y = -0.12
  box(spare, dark, 0, 0, 0, 0.1, 0.012, 0.064)
  const spareCard = mesh(spare, new T.PlaneGeometry(0.094, 0.04), labels['late-light'], 0, 0.0063, 0.006)
  spareCard.rotation.x = -Math.PI / 2

  const caps = keys.map((key, i) => {
    const cap = group(root, (i - 2) * pitch, 0.032, D / 2)
    cap.name = 'tape ' + key
    box(cap, key === 'play' ? worn : steel, 0, 0, 0.009, pitch - 0.004, 0.013, 0.018)
    box(cap, dark, 0, 0.007, 0.012, pitch - 0.012, 0.0012, 0.002)
    return cap
  })
  const plastic = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 })
  for (const part of [root, lid, cassette, spare, ...spools, ...caps]) fuse(part, plastic)
  root.traverse((o) => {
    if (o instanceof T.Mesh) o.castShadow = false
  })
  return {
    root,
    caps,
    cassette,
    speaker: new T.Vector3(0.06, H, -0.012),
    pose(deck: Deck, next: TapeId, dt: number) {
      const ease = 1 - Math.exp(-dt * 26)
      for (const [i, key] of keys.entries())
        caps[i].rotation.x += ((deck.key === key ? 0.42 : 0) - caps[i].rotation.x) * ease
      lid.rotation.x += ((deck.open ? -0.85 : 0) - lid.rotation.x) * (1 - Math.exp(-dt * 11))
      cassette.visible = !!deck.tape
      if (deck.tape) card.material = labels[deck.tape]
      spareCard.material = labels[next]
      const way = deck.key === 'rewind' ? -14 : deck.key === 'forward' ? 14 : 2.4
      for (const hub of spools) hub.rotation.y -= way * deck.speed * dt
    },
    dispose() {
      root.removeFromParent()
      root.traverse((o) => {
        if (!(o instanceof T.Mesh)) return
        o.geometry.dispose()
        if (o.material instanceof T.ShaderMaterial) return // the cockpit's shared outline
        ;(o.material as T.MeshStandardMaterial).map?.dispose()
        ;(o.material as T.Material).dispose()
      })
      for (const m of Object.values(labels)) m.map?.dispose(), m.dispose()
    },
  }
}

// ── Its sound ──

/** Where a player is heard from and through what, filled in each frame. */
type Hearing = { x: number; y: number; z: number; open: number; near: boolean }

function speaker(ctx: BaseAudioContext, out: AudioNode, sideOf: (id: TapeId) => AudioBuffer | undefined) {
  const gain = (value: number) => {
    const g = ctx.createGain()
    g.gain.value = value
    return g
  }
  const filter = (type: BiquadFilterType, hz: number, q = 0.7, db = 0) => {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = hz
    f.Q.value = q
    f.gain.value = db
    return f
  }
  // A paper cone the size of a jar lid: no bass, a honk near 1.2 kHz, nothing above 5.
  const cone = filter('highpass', 210)
  const wall = filter('lowpass', 20000, 0.5)
  const place = new PannerNode(ctx, { panningModel: 'equalpower', distanceModel: 'inverse', refDistance: 0.6, rolloffFactor: 1.1, maxDistance: 1000 })
  const level = gain(0.9)
  cone.connect(filter('peaking', 1250, 1.1, 5)).connect(filter('lowpass', 5200)).connect(level).connect(wall)
  wall.connect(place).connect(out)
  // The motor: gears and brushes, a little whine that follows its speed.
  const whirr = ctx.createOscillator(), hum = gain(0)
  whirr.type = 'triangle'
  whirr.frequency.value = 0
  whirr.connect(filter('lowpass', 1400)).connect(hum).connect(wall)
  whirr.start()
  const lfos = wow.map(({ hz, share }) => {
    const osc = ctx.createOscillator(), depth = gain(share)
    osc.frequency.value = hz
    osc.connect(depth)
    osc.start()
    return { osc, depth }
  })
  const clacks = new Map<Clack, AudioBuffer>()
  let music: AudioBufferSourceNode | undefined
  let playing: TapeId | undefined
  let rate = 0, whine = 0
  const heard = { x: NaN, y: NaN, z: NaN, cut: 20000, level: 0.9, hrtf: false }

  function silence() {
    if (!music) return
    for (const { depth } of lfos) depth.disconnect()
    music.stop()
    music.disconnect()
    music = playing = undefined
  }
  return {
    ctx,
    clack(kind: Clack) {
      let buffer = clacks.get(kind)
      if (!buffer) {
        const data = clack(kind, ctx.sampleRate)
        buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
        buffer.copyToChannel(data, 0)
        clacks.set(kind, buffer)
      }
      const hit = ctx.createBufferSource()
      hit.buffer = buffer
      hit.connect(gain(0.22)).connect(wall)
      hit.onended = () => hit.disconnect()
      hit.start()
    },
    update(deck: Deck, on: boolean, h: Hearing) {
      const t = ctx.currentTime
      const side = deck.tape && sideOf(deck.tape)
      const sounding = on && deck.sounding && !!side
      if (!sounding || playing !== deck.tape) silence()
      if (sounding && !music) {
        music = ctx.createBufferSource()
        music.buffer = side!
        music.playbackRate.value = rate = deck.speed
        for (const { depth } of lfos) depth.connect(music.playbackRate)
        music.connect(cone)
        music.start(0, deck.at)
        playing = deck.tape
      }
      if (music && Math.abs(deck.speed - rate) > 0.002) music.playbackRate.setTargetAtTime((rate = deck.speed), t, 0.01)
      const spin = on ? deck.speed * (deck.key && deck.key !== 'play' ? 3.1 : 1) : 0
      if (Math.abs(spin - whine) > 0.01 || (!spin && whine)) {
        whine = spin
        whirr.frequency.setTargetAtTime(118 * spin, t, 0.03)
        hum.gain.setTargetAtTime(spin ? 0.006 + 0.006 * spin : 0, t, 0.03)
      }
      if (h.near === heard.hrtf) place.panningModel = (heard.hrtf = !h.near) ? 'HRTF' : 'equalpower'
      if (!(Math.abs(h.x - heard.x) + Math.abs(h.y - heard.y) + Math.abs(h.z - heard.z) < 0.01)) {
        const first = Number.isNaN(heard.x)
        for (const [param, v] of [[place.positionX, (heard.x = h.x)], [place.positionY, (heard.y = h.y)], [place.positionZ, (heard.z = h.z)]] as const)
          if (first) param.value = v
          else param.setTargetAtTime(v, t, 0.03)
      }
      // A wall or a shut door takes the highs and most of the level.
      const cut = Math.min(absorptionCutoff(Math.hypot(h.x, h.y, h.z)), 650 * (20000 / 650) ** h.open)
      if (Math.abs(cut - heard.cut) > 20) wall.frequency.setTargetAtTime((heard.cut = cut), t, 0.12)
      const loud = 0.9 * (0.3 + 0.7 * h.open)
      if (Math.abs(loud - heard.level) > 0.004) level.gain.setTargetAtTime((heard.level = loud), t, 0.12)
    },
    dispose() {
      silence()
      whirr.stop()
      for (const { osc } of lfos) osc.stop()
      place.disconnect()
    },
  }
}

// ── Both players in the world ──

type Pose = { x: number; y: number; z: number; yaw: number }
export type TapeDeps = {
  aircraft: T.Object3D
  scene: T.Object3D
  controls: CockpitControls
  sound: Pick<Sound, 'context' | 'bus'>
  bench: Pose // where the hangar's player stands
  indoors: (at: T.Vector3) => boolean // inside the hangar
  recorder?: (id: TapeId, done: (side: Float32Array<ArrayBuffer>) => void) => () => void
}
/** What a frame tells the players. `volts` is on the airplane's bus. */
export type TapeFrame = { run: boolean; seated: boolean; door: number; volts: number; camera: T.Camera }

const REACH = 1.7 // m from the eye to a key, on foot
const MAINS = 12

// Recorded in a worker the first time a tape is put in.
const recordInWorker: NonNullable<TapeDeps['recorder']> = (id, done) => {
  const worker = new Worker(new URL('../audio/tape.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) => (worker.terminate(), done(data))
  worker.postMessage(id)
  return () => worker.terminate()
}

export function createTapes(d: TapeDeps) {
  const recorder = d.recorder ?? recordInWorker
  const sides = new Map<TapeId, Float32Array<ArrayBuffer>>()
  const buffers = new Map<TapeId, AudioBuffer>()
  const pending = new Map<TapeId, () => void>()
  let bufferCtx: BaseAudioContext | undefined

  const following = (id?: TapeId) => tapes[(tapes.findIndex((t) => t.id === id) + 1) % tapes.length].id
  function player(shell: number, bus: 'effects' | 'environment', first: TapeId) {
    const deck = new Deck(sideLength)
    deck.load(first)
    const made = machine(shell)
    let voice: ReturnType<typeof speaker> | undefined
    const at = new T.Vector3()
    const hearing: Hearing = { x: 0, y: 0, z: 0, open: 1, near: true }
    return {
      deck,
      made,
      at,
      hearing,
      press(key: DeckKey) {
        // With the lid up, Eject takes the tape beside the machine, and shuts it.
        const said: Clack | undefined = key === 'eject' && deck.open ? (deck.load(following(deck.tape)), 'seat') : deck.press(key)
        if (said) voice?.clack(said)
      },
      /** What a key would do now, for a hint. */
      says: (key: DeckKey) =>
        key === 'eject' ? (deck.open ? 'Put in ' + title(following(deck.tape)) : 'Eject') : names[key] + (key === 'play' && deck.tape ? ' ' + title(deck.tape) : ''),
      update(dt: number, f: TapeFrame, volts: number) {
        if (f.run && deck.step(dt, volts)) voice?.clack('up')
        made.pose(deck, following(deck.tape), dt)
        const ctx = d.sound.context, out = d.sound.bus(bus)
        if (voice && voice.ctx !== ctx) voice = (voice.dispose(), undefined)
        // Too far off to hear, or not yet touched: no nodes at all.
        const audible = at.distanceToSquared(f.camera.position) < 80 * 80
        if (!voice && ctx && out && audible && deck.key) voice = speaker(ctx, out, sideOf)
        voice?.update(deck, f.run && audible, hearing)
      },
      dispose() {
        voice?.dispose()
        made.dispose()
      },
    }
  }
  const title = (id: TapeId) => tapes.find((t) => t.id === id)!.title.toLowerCase().replace(/^./, (c) => c.toUpperCase())

  // The buffer for a side, or undefined while it is being recorded. Tapes out of both machines go.
  function sideOf(id: TapeId) {
    const ctx = d.sound.context
    if (!ctx) return undefined
    if (bufferCtx !== ctx) buffers.clear(), (bufferCtx = ctx)
    const ready = buffers.get(id)
    if (ready) return ready
    const data = sides.get(id)
    if (data) {
      const buffer = ctx.createBuffer(1, data.length, tapeRate)
      buffer.copyToChannel(data, 0)
      sides.delete(id) // the audio system has its own copy now
      buffers.set(id, buffer)
      return buffer
    }
    if (!pending.has(id)) pending.set(id, recorder(id, (side) => (pending.delete(id), void sides.set(id, side))))
    return undefined
  }

  const cockpit = player(0x34383a, 'effects', 'gravel-bar'),
    hangar = player(0x6d2f28, 'environment', 'fuel-stop')
  const players = [cockpit, hangar]
  // Propped level on the sloping dash by a block of foam, left of the compass and below the horizon.
  cockpit.made.root.position.set(-0.1, 0.515, -0.677)
  cockpit.made.root.rotation.x = 0.1
  const foam = mesh(cockpit.made.root, new T.BoxGeometry(0.15, 0.07, 0.05), paint(0x59544a, 0.98), 0, -0.036, -0.045)
  foam.castShadow = false
  cockpit.made.root.userData.interior = true
  d.aircraft.add(cockpit.made.root)
  hangar.made.root.position.set(d.bench.x, d.bench.y, d.bench.z)
  hangar.made.root.rotation.y = d.bench.yaw
  hangar.made.root.scale.setScalar(1.5)
  d.scene.add(hangar.made.root)
  const detach = d.controls.attach(
    keys.map((key, i) => ({ key: `tape ${key}` as const, part: cockpit.made.caps[i], center: [0, 0, 0.012], radius: 0.012, tap: () => cockpit.press(key) })),
  )

  const ray = new T.Vector3(), to = new T.Vector3(), turn = new T.Quaternion(), rel = new T.Vector3()
  let under: DeckKey | undefined
  /** The hangar player's key under the dot, on foot. */
  function aim(camera: T.Camera) {
    under = undefined
    if (hangar.at.distanceToSquared(camera.position) > REACH * REACH) return
    camera.getWorldDirection(ray)
    let best = 0.0012 // 1 - cos of about 3°
    for (const [i, key] of keys.entries()) {
      const cap = hangar.made.caps[i]
      const miss = 1 - cap.localToWorld(to.set(0, 0, 0.012)).sub(camera.position).normalize().dot(ray)
      if (miss < best) (best = miss), (under = key)
    }
  }
  return {
    cockpit: cockpit.deck,
    hangar: hangar.deck,
    /** Whether the airplane's player is drawing on the bus. */
    get drawing() {
      return cockpit.deck.key !== undefined
    },
    /** Each frame, after the camera is placed. `walking` on foot, when the dot can work the hangar's keys. */
    update(dt: number, f: TapeFrame, walking: boolean) {
      if (walking) aim(f.camera)
      else under = undefined
      turn.copy(f.camera.quaternion).invert()
      for (const p of players) {
        p.made.root.localToWorld(p.at.copy(p.made.speaker))
        rel.copy(p.at).sub(f.camera.position).applyQuaternion(turn)
        p.hearing.x = rel.x
        p.hearing.y = rel.y
        p.hearing.z = rel.z
      }
      cockpit.hearing.near = f.seated
      cockpit.hearing.open = f.seated ? 1 : f.door
      hangar.hearing.near = f.seated
      hangar.hearing.open = d.indoors(f.camera.position) ? 1 : 0.25
      cockpit.update(dt, f, f.volts)
      hangar.update(dt, f, MAINS)
      const wanted = players.map((p) => p.deck.tape)
      for (const id of buffers.keys()) if (!wanted.includes(id)) buffers.delete(id)
    },
    usable: () => under !== undefined,
    /** The use button on foot. Says nothing: the key does. Undefined when no key is under the dot. */
    use() {
      if (!under) return undefined
      hangar.press(under)
      return ''
    },
    hint: (pad: boolean) => (under ? prompt('foot', pad, 'a', 'KeyE') + ' ' + hangar.says(under) : ''),
    /** Both players' keys, for the test-only list of controls (src/ui/tree.ts). */
    list: () =>
      ([['Cockpit tape player', cockpit], ['Hangar tape player', hangar]] as const).flatMap(([where, p]) =>
        keys.map((key) => ({
          name: where + ': ' + p.says(key),
          state: key === 'eject' ? (p.deck.open ? 'open' : 'shut') : p.deck.key === key ? 'down' : 'up',
          focused: p === cockpit ? d.controls.target === `tape ${key}` : under === key,
        })),
      ),
    dispose() {
      detach()
      for (const stop of pending.values()) stop()
      for (const p of players) p.dispose()
    },
  }
}
