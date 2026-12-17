// Portable cords follow the terrain between the real machine positions. Moving
// workpieces are separate from the shared, static 1997 machine castings.
import * as T from 'three'
import type { Plant } from './plant'
import { feedRate, manual, stage, type Station } from './power'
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

function voice(audio: ShopAudio) {
  let source: OscillatorNode | undefined, gain: GainNode | undefined, filter: BiquadFilterNode | undefined
  function stop() {
    if (source) {
      source.stop()
      source.disconnect()
      gain?.disconnect()
      filter?.disconnect()
    }
    source = undefined
  }
  function update(hz: number, volume: number) {
    const sink = volume > 0 ? audio() : undefined
    if (!sink) {
      if (gain && source) {
        const now = gain.context.currentTime
        gain.gain.setTargetAtTime(0, now, 0.03)
        if (gain.gain.value < 0.00001) stop()
      }
      return
    }
    const { ctx, bus } = sink
    if (source && source.context !== ctx) stop()
    if (!source) {
      source = ctx.createOscillator()
      source.type = 'sawtooth'
      filter = ctx.createBiquadFilter()
      filter.frequency.value = 410
      gain = ctx.createGain()
      gain.gain.value = 0
      source.connect(filter).connect(gain).connect(bus)
      source.start()
    }
    source.frequency.setTargetAtTime(hz, ctx.currentTime, 0.04)
    gain!.gain.setTargetAtTime(volume, ctx.currentTime, 0.04)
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
  // registers it on every pass once and NUM_POINT_LIGHTS never changes at runtime.
  const arcLight = new T.PointLight(0xd8f0ff, 0, 4.5, 2)
  group.add(arcLight)
  scene.add(group)
  let arcTime = 0
  const engine = voice(audio),
    cutter = voice(audio)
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
    let power = 0,
      freq = 0,
      tool = 0,
      pitch = 0,
      bestArcDist2 = Infinity,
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
              arcLight.position.set(worldPos[0], worldPos[1], worldPos[2])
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
      if (s.tool === 'generator') {
        const volume = (dist * (0.046 + (0.035 * (r?.watts ?? 0)) / 1500) * d.rpm) / 3600
        if (volume > power) {
          power = volume
          freq = Math.max(20, d.rpm / 60)
        }
      } else if (r?.watts) {
        const volume = dist * (r.load ? 0.048 : 0.019)
        if (volume > tool) {
          tool = volume
          pitch = s.tool === 'welder' ? 120 : Math.max(30, d.rpm / 10)
        }
      }
    }
    arcLight.intensity = bestArcIntensity
    engine.update(freq, dt > 0 ? power : 0)
    cutter.update(pitch, dt > 0 ? tool : 0)
  }
  return {
    sync,
    update,
    dispose() {
      scene.remove(group)
      engine.stop()
      cutter.stop()
      arcLight.dispose()
      for (const m of leads.values()) m.geometry.dispose()
      for (const r of [sphere, block, round, orange, black, steel, brass, green, amber, arc]) r.dispose()
    },
  }
}
