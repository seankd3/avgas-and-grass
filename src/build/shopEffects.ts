// Portable cords follow the terrain between the real machine positions. Moving
// workpieces are separate from the shared, static 1997 machine castings.
import * as T from 'three'
import type { Plant } from './plant'
import { fires } from '../fx/flame'
import { feedRate, manual, stage, type Station } from './power'
import { petrol, rpm } from './homebuilt'
import { toWorld } from './state'

export type ShopAudio = () => { ctx: AudioContext; bus: AudioNode } | undefined
const points = {
  generator: [0.098, 0.344, 0.27],
  bench: [0.805, 0.746, 0.35],
  drill: [0, 1.51, 0.295],
  mill: [0.25, 0.89, 0.48],
  lathe: [-0.59, 1.2, 0.25],
  welder: [-0.15, 0.54, 0.21],
} as const
function socket(s: Station) {
  const xyz = s.custom?.socket ?? points[s.tool as keyof typeof points]
  return new T.Vector3(...toWorld(s.pose, [...xyz]))
}
function cable(source: Station, bench: Station, x: number, ground: (x: number, z: number) => number) {
  const drill = !source.custom && source.tool === 'drill'
  const a = drill ? new T.Vector3(...toWorld(source.pose, [0, 1.34, -0.37])) : socket(source)
  const b = new T.Vector3(...toWorld(bench.pose, [x, 0.746, 0.36]))
  const dir = new T.Vector3().subVectors(b, a).setY(0).normalize()
  const outward = (s: Station) =>
    new T.Vector3(Math.sin(s.pose.yaw), 0, Math.cos(s.pose.yaw)).multiplyScalar(
      drill && s === source ? -1 : 1,
    )
  const from = a.clone().addScaledVector(outward(source), 0.23)
  const to = b.clone().addScaledVector(outward(bench), 0.29)
  const trace = [a, a.clone().addScaledVector(outward(source), 0.12)]
  const n = Math.max(6, Math.ceil(from.distanceTo(to) * 2))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const v = from.clone().lerp(to, t)
    const offset = 0.17 * Math.sin(2 * Math.PI * t)
    v.x += dir.z * offset
    v.z -= dir.x * offset
    v.y = ground(v.x, v.z) + 0.023
    trace.push(v)
  }
  trace.push(b.clone().addScaledVector(outward(bench), 0.13), b)
  return new T.TubeGeometry(new T.CatmullRomCurve3(trace), 4 * n + 16, 0.014, 6, false)
}

// One looped second of white noise per audio context, shared by every voice: exhaust, chips, arc.
const noises = new WeakMap<BaseAudioContext, AudioBuffer>()
function noise(ctx: BaseAudioContext) {
  let buffer = noises.get(ctx)
  if (!buffer) {
    buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    noises.set(ctx, buffer)
  }
  return buffer
}

/** A running sound: its output gain, every node to disconnect, and how it follows the machine. */
type Graph = {
  out: GainNode
  sources: AudioScheduledSourceNode[]
  nodes: AudioNode[]
  /** `hz` the firing or spindle frequency, `load` 0..1 how hard it works. */
  follow(hz: number, load: number, now: number): void
}
function parts(ctx: AudioContext, bus: AudioNode) {
  const out = ctx.createGain()
  out.gain.value = 0
  out.connect(bus)
  const sources: AudioScheduledSourceNode[] = []
  const nodes: AudioNode[] = [out]
  const gain = (value: number, to: AudioNode = out) => {
    const g = ctx.createGain()
    g.gain.value = value
    g.connect(to)
    nodes.push(g)
    return g
  }
  const filter = (type: BiquadFilterType, hz: number, q: number, to: AudioNode) => {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.value = hz
    f.Q.value = q
    f.connect(to)
    nodes.push(f)
    return f
  }
  const tone = (type: OscillatorType, to: AudioNode) => {
    const o = ctx.createOscillator()
    o.type = type
    o.connect(to)
    o.start()
    sources.push(o)
    nodes.push(o)
    return o
  }
  // Swings a parameter about its own value: an oscillator into this moves it by ±depth.
  const swing = (param: AudioParam, depth: number) => {
    const g = ctx.createGain()
    g.gain.value = depth
    g.connect(param)
    nodes.push(g)
    return g
  }
  const hiss = (to: AudioNode) => {
    const n = ctx.createBufferSource()
    n.buffer = noise(ctx)
    n.loop = true
    // Each voice starts somewhere else in the loop, so two machines don't hiss in unison.
    n.start(0, Math.random())
    n.connect(to)
    sources.push(n)
    nodes.push(n)
    return n
  }
  return { graph: { out, sources, nodes }, gain, filter, tone, swing, hiss }
}

/** A small petrol engine: a warm, low-passed firing note, a sub-harmonic thump, and exhaust
 * noise pulsed at the firing rate. Labour opens the filter and leans on the thump. */
function engineSound(ctx: AudioContext, bus: AudioNode): Graph {
  const p = parts(ctx, bus)
  const body = p.filter('lowpass', 200, 0.9, p.gain(0.55))
  const firing = p.tone('triangle', body)
  const thump = p.gain(0.5)
  const sub = p.tone('sine', thump)
  // The exhaust: band-passed noise whose level swings with each firing stroke.
  const pulse = p.gain(0.5, p.gain(0.22))
  const exhaust = p.filter('bandpass', 420, 0.8, pulse)
  p.hiss(exhaust)
  const stroke = p.tone('sine', p.swing(pulse.gain, 0.45))
  return {
    ...p.graph,
    follow(hz, load, now) {
      firing.frequency.setTargetAtTime(hz, now, 0.05)
      sub.frequency.setTargetAtTime(hz / 2, now, 0.05)
      stroke.frequency.setTargetAtTime(hz / 2, now, 0.05)
      body.frequency.setTargetAtTime(hz * (3 + 3 * load), now, 0.08)
      thump.gain.setTargetAtTime(0.4 + 0.35 * load, now, 0.08)
      exhaust.frequency.setTargetAtTime(260 + hz * 6, now, 0.08)
    },
  }
}

/** A motor and its cutter: a soft, low-passed hum with its second harmonic, and band-passed
 * chip or arc crackle that rises only while the tool is cutting. */
function spindleSound(ctx: AudioContext, bus: AudioNode, arc: boolean): Graph {
  const p = parts(ctx, bus)
  const hum = p.filter('lowpass', 600, 0.7, p.gain(0.6))
  const motor = p.tone('triangle', hum)
  const whine = p.tone('sine', p.gain(0.12))
  const bite = p.gain(0)
  const chips = p.filter('bandpass', arc ? 3200 : 1800, arc ? 0.7 : 1.3, bite)
  p.hiss(chips)
  return {
    ...p.graph,
    follow(hz, load, now) {
      motor.frequency.setTargetAtTime(hz, now, 0.05)
      whine.frequency.setTargetAtTime(hz * 2, now, 0.05)
      hum.frequency.setTargetAtTime(Math.max(300, hz * 5), now, 0.08)
      bite.gain.setTargetAtTime(load * (arc ? 0.9 : 0.6), now, load > 0 ? 0.03 : 0.12)
    },
  }
}

/** One voice that follows the loudest machine of its kind and fades out and lets go when silent. */
function voice(audio: ShopAudio, build: (ctx: AudioContext, bus: AudioNode) => Graph) {
  let graph: Graph | undefined
  function stop() {
    if (!graph) return
    for (const s of graph.sources) s.stop()
    for (const n of graph.nodes) n.disconnect()
    graph = undefined
  }
  function update(volume: number, hz: number, load: number) {
    const sink = volume > 0 ? audio() : undefined
    if (!sink) {
      if (graph) {
        graph.out.gain.setTargetAtTime(0, graph.out.context.currentTime, 0.03)
        if (graph.out.gain.value < 0.00001) stop()
      }
      return
    }
    const { ctx, bus } = sink
    if (graph && graph.out.context !== ctx) stop()
    graph ??= build(ctx, bus)
    graph.follow(hz, load, ctx.currentTime)
    graph.out.gain.setTargetAtTime(volume, ctx.currentTime, 0.04)
  }
  return { stop, update }
}

export function shopEffects(
  scene: T.Scene,
  plant: Plant,
  ground: (x: number, z: number) => number,
  audio: ShopAudio = () => undefined,
) {
  const group = new T.Group()
  group.name = 'Workshop leads and workpieces'
  const orange = new T.MeshStandardMaterial({ color: 0xe4731e, roughness: 0.85 })
  const black = new T.MeshStandardMaterial({ color: 0x282725, roughness: 0.84 })
  const steel = new T.MeshStandardMaterial({ color: 0xb0b9bd, metalness: 0.55, roughness: 0.38 })
  const brass = new T.MeshStandardMaterial({ color: 0xc89549, metalness: 0.32, roughness: 0.52 })
  const green = new T.MeshBasicMaterial({ color: 0x8eff81 })
  const amber = new T.MeshBasicMaterial({ color: 0xff4518 })
  const arc = new T.MeshBasicMaterial({ color: 0xdaf5ff })
  const sphere = new T.SphereGeometry(0.022, 8, 6)
  const block = new T.BoxGeometry()
  const round = new T.CylinderGeometry(1, 1, 1, 16)
  const leads = new Map<string, T.Mesh>()
  const parts = new Map<
    string,
    { root: T.Group; motor: T.Group; lamp: T.Mesh; work: T.Group; arcBead?: T.Mesh }
  >()
  // One constant PointLight mounted before scene.add(group) so createPipeline's shareLight
  // registers it on every pass once and NUM_POINT_LIGHTS never changes at runtime. A welder's
  // arc has it while it strikes, and otherwise the brightest open fire near the pilot.
  const arcColor = new T.Color(0xd8f0ff), fireColor = new T.Color(1, 0.42, 0.13)
  const spare = new T.PointLight(arcColor, 0, 4.5, 2)
  group.add(spare)
  scene.add(group)
  let arcTime = 0
  // The loudest engine and the loudest spindle within earshot each get one voice.
  const engine = voice(audio, engineSound)
  const cutter = voice(audio, (ctx, bus) => spindleSound(ctx, bus, false))
  const welder = voice(audio, (ctx, bus) => spindleSound(ctx, bus, true))
  function sync() {
    const keep = new Set<string>()
    for (const s of plant.devices.values()) {
      const link = s.drive.lead
      if (s.fixed || manual(s.tool) || !link) continue
      const panel = plant.panelOf(s)!
      const x = plant.outlet(s, panel)
      const key = [
        s.id,
        x,
        link.kind,
        panel.id,
        ...(s.custom?.socket ?? []),
        ...Object.values(s.pose),
        ...Object.values(panel.pose),
      ].join('/')
      keep.add(key)
      if (leads.has(key)) continue
      const mesh = new T.Mesh(cable(s, panel, x, ground), link.kind === 'heavy' ? orange : black)
      mesh.name = 'Cord ' + s.id
      leads.set(key, mesh)
      group.add(mesh)
    }
    for (const [key, mesh] of leads)
      if (!keep.has(key)) {
        mesh.geometry.dispose()
        group.remove(mesh)
        leads.delete(key)
      }
    for (const [id, v] of parts)
      if (!plant.devices.has(id)) {
        group.remove(v.root)
        parts.delete(id)
      }
  }
  function motion(s: Station) {
    const root = new T.Group(),
      motor = new T.Group(),
      work = new T.Group()
    const lamp = new T.Mesh(sphere, green)
    root.add(motor, lamp, work)
    group.add(root)
    const piece = (
      parent: T.Object3D,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      cylinder = false,
      mat: T.Material = steel,
    ) => {
      const m = new T.Mesh(cylinder ? round : block, mat)
      m.position.set(x, y, z)
      m.scale.set(w, h, d)
      parent.add(m)
      return m
    }
    if (s.custom) {
      lamp.position.fromArray(s.custom.socket)
      lamp.scale.setScalar(0.58)
      const head = s.custom.head.pose
      work.position.fromArray(head.position)
      work.quaternion.fromArray(head.quaternion)
      if (s.custom.ram) piece(work, 0, 0.209, 0, 0.075, 0.055, 0.075, false, brass)
      else if (s.tool !== 'generator' && s.tool !== 'welder')
        piece(work, 0.161, 0, 0, 0.055, 0.12, 0.11, false, brass)
    } else if (!manual(s.tool)) lamp.position.fromArray(points[s.tool as keyof typeof points])
    let arcBead: T.Mesh | undefined
    if (!s.custom || s.tool === 'welder')
      switch (s.tool) {
        case 'drill':
        case 'mill': {
          const drill = s.tool === 'drill'
          motor.position.set(0, drill ? 1.207 : 1.29, drill ? 0.16 : 0.327)
          piece(motor, 0.038, 0, 0, 0.019, 0.022, 0.012, false, brass)
          if (!drill) piece(motor, 0, -0.11, 0, 0.018, 0.2, 0.018, true)
          piece(
            work,
            0,
            drill ? 1.045 : 1.08,
            motor.position.z,
            drill ? 0.24 : 0.42,
            0.09,
            0.19,
            false,
            brass,
          )
          break
        }
        case 'lathe':
          motor.position.set(-0.25, 1.166, -0.04)
          piece(motor, 0.18, 0, 0, 0.054, 0.43, 0.054, true, brass).rotation.z = Math.PI / 2
          piece(motor, 0.12, 0.054, 0, 0.29, 0.004, 0.012)
          break
        case 'press':
          piece(work, 0, 1.036, 0, 0.044, 0.085, 0.044, true, brass)
          break
        case 'hoist':
          piece(work, 0, 1.25, 0.777, 0.42, 0.36, 0.36, false, brass)
          break
        case 'welder': {
          piece(work, 0.3, 0.958, 0.09, 0.4, 0.072, 0.17)
          arcBead = new T.Mesh(sphere, arc)
          arcBead.position.set(0.3, 1, 0.09)
          arcBead.visible = false
          work.add(arcBead)
          break
        }
      }
    const v = { root, motor, lamp, work, arcBead }
    parts.set(s.id, v)
    return v
  }
  function update(dt: number, camera: T.Vector3) {
    arcTime += dt
    const loudest = { engine: { volume: 0, hz: 0, load: 0 }, cutter: { volume: 0, hz: 0, load: 0 }, welder: { volume: 0, hz: 0, load: 0 } }
    const hear = (kind: keyof typeof loudest, volume: number, hz: number, load: number) => {
      if (volume > loudest[kind].volume) loudest[kind] = { volume, hz, load }
    }
    let bestArcDist2 = Infinity,
      bestArcIntensity = 0
    for (const s of plant.devices.values()) {
      const d = s.drive,
        r = plant.readings.get(s.id)
      const b = plant.workpiece(s)
      const active = b && stage(b).tool === s.tool
      const distance2 = (s.pose.x - camera.x) ** 2 + (s.pose.z - camera.z) ** 2 + (s.pose.y - camera.y) ** 2
      const live = d.rpm > 0 || d.trip || active || (!s.fixed && r?.volts)
      let v = parts.get(s.id)
      if (!live || distance2 > 50 ** 2) {
        if (v) v.root.visible = false
        continue
      }
      if (!v) v = motion(s)
      v.root.visible = true
      v.root.position.set(s.pose.x, s.pose.y, s.pose.z)
      v.root.rotation.y = s.pose.yaw
      v.lamp.visible = !manual(s.tool) && !!(d.trip || r?.volts)
      v.lamp.material = d.trip ? amber : green
      const progress = active ? b.done / stage(b).work : 0
      v.work.visible = !!active
      v.motor.visible = !!active || d.rpm > 0
      if (s.tool === 'lathe') v.motor.rotation.x += ((d.rpm * Math.PI) / 30) * dt
      else v.motor.rotation.y += ((d.rpm * Math.PI) / 30) * dt
      // A tripped lamp stays live even after the lead has been pulled.
      const bench = active && s.tool === 'welder' && plant.panelOf(s)
      if (bench) {
        v.work.position
          .set(bench.pose.x - s.pose.x, bench.pose.y - s.pose.y, bench.pose.z - s.pose.z)
          .applyAxisAngle(T.Object3D.DEFAULT_UP, -s.pose.yaw)
        v.work.rotation.y = bench.pose.yaw - s.pose.yaw
        if (v.arcBead) {
          const strike = !!r?.load && feedRate(s, r) > 0
          const x = 0.13 + 0.34 * progress
          v.arcBead.visible = strike
          v.arcBead.position.x = x
          if (strike) {
            const flicker = 0.5 + 0.5 * Math.sin(arcTime * 73) * Math.cos(arcTime * 41)
            v.arcBead.scale.setScalar(0.45 + 0.5 * flicker)
            if (distance2 < bestArcDist2) {
              bestArcDist2 = distance2
              bestArcIntensity = 1.8 + 2.8 * flicker
              const worldPos = toWorld(bench.pose, [x, 1, 0.09])
              spare.position.set(worldPos[0], worldPos[1], worldPos[2])
            }
          }
        }
      } else {
        if (v.arcBead) v.arcBead.visible = false
        if (s.custom) {
          v.work.position.fromArray(s.custom.head.pose.position)
          if (s.custom.ram) v.work.translateY(progress * 0.12)
          else v.work.translateX(-progress * 0.025)
        } else if (s.tool === 'mill') v.work.position.x = (progress - 0.5) * 0.31
        else if (s.tool === 'hoist') v.work.position.y = progress * 0.12
        else if (s.tool === 'press') v.work.position.y = -progress * 0.013
      }
      const dist = 1 / (1 + distance2 * 0.045)
      const cutting = r?.load && (s.tool === 'welder' ? feedRate(s, r) > 0 : d.rpm > 0) ? 1 : 0
      // A petrol engine is heard by its crankshaft, whatever it drives: a generator's alternator
      // or a self-powered drill, lathe, mill or welder that draws nothing from the panel.
      const petrolDriven = s.custom ? petrol(s.custom) : s.tool === 'generator'
      const crank = (s.custom && petrolDriven && rpm(s.custom, s.custom.driver)) || d.rpm
      if (petrolDriven && crank > 0) {
        const labour = s.tool === 'generator' ? Math.min(1, (r?.watts ?? 0) / 1500) : cutting
        hear('engine', dist * (0.046 + 0.035 * labour) * Math.min(1.2, crank / 3600), Math.max(20, crank / 60), labour)
      }
      // Hand pumps and the bench itself make no running noise.
      if (s.tool === 'generator' || s.tool === 'bench' || manual(s.tool)) continue
      if (s.tool === 'welder' && (r?.watts || cutting)) hear('welder', dist * (cutting ? 0.048 : 0.019), 120, cutting)
      else if (d.rpm > 0 || cutting) hear('cutter', dist * (cutting ? 0.048 : 0.019), Math.max(30, d.rpm / 10), cutting)
    }
    if (bestArcIntensity > 0) {
      spare.color.copy(arcColor)
      spare.distance = 4.5
      spare.intensity = bestArcIntensity
    } else {
      spare.color.copy(fireColor)
      spare.distance = 16
      spare.intensity = fires.brightest.candela
      if (fires.brightest.candela > 0) spare.position.copy(fires.brightest.at)
    }
    for (const [sound, v] of [[engine, loudest.engine], [cutter, loudest.cutter], [welder, loudest.welder]] as const)
      sound.update(dt > 0 ? v.volume : 0, v.hz, v.load)
  }
  return {
    sync,
    update,
    dispose() {
      scene.remove(group)
      engine.stop()
      cutter.stop()
      welder.stop()
      spare.dispose()
      for (const m of leads.values()) m.geometry.dispose()
      for (const r of [sphere, block, round, orange, black, steel, brass, green, amber, arc]) r.dispose()
    },
  }
}
