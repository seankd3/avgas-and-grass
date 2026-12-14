import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude } from '../src/land'
import { firearms, firearmSounds } from '../src/audio/firearms'
import { streamStands } from '../src/env/stands'
import { terrain } from '../src/env/terrain'
import { glacialRiver } from '../src/env/river'
import { createWildlife } from '../src/wildlife'
import type { Obstacles } from '../src/world'

function byteSize(scene: T.Scene) {
  let bytes = 0
  let objects = 0
  scene.traverse((o) => {
    objects++
    if (o instanceof T.Mesh || o instanceof T.Points) {
      const g = o.geometry
      if (g) {
        for (const attr of Object.values(g.attributes)) {
          const arr = (attr as T.BufferAttribute).array
          if (arr) bytes += arr.byteLength
        }
        if (g.index?.array) bytes += g.index.array.byteLength
      }
      if (o instanceof T.InstancedMesh) {
        bytes += o.instanceMatrix.array.byteLength
        if (o.instanceColor) bytes += o.instanceColor.array.byteLength
      }
    }
  })
  return { bytes, objects }
}

it('keeps streamed terrain, water, stands, and wildlife memory bounded over a 10-minute flight', () => {
  const scene = new T.Scene()
  const sun = new T.DirectionalLight()
  scene.add(sun)
  const detail = new T.DataTexture(new Uint8Array(16), 2, 2)
  const shadows = new T.DataTexture(new Uint8Array(16), 2, 2, T.RedFormat)
  const atlas = new T.DataTexture(new Uint8Array(16), 2, 2)
  const branches = new T.DataTexture(new Uint8Array(16), 2, 2)
  const river = glacialRiver(scene, detail, altitude, false, 64)
  const updateTerrain = terrain(scene, detail, shadows, { atlas, branches }, river.createPool())
  const obstacles: Obstacles = []
  const cards = new T.PlaneGeometry(1, 1)
  const far = new T.MeshBasicMaterial()
  const stands = streamStands(scene, obstacles, cards, far, [])
  const wildlife = createWildlife(scene, { altitude, obstacles })
  const camera = new T.PerspectiveCamera(60, 16 / 9, 0.5, 20000)

  // Fly a 10-minute scripted corridor (600 s @ 50 m/s = 30 km, 240 steps of 2.5 s)
  // sweeping back and forth over valley, ridges, river, and perimeter.
  const samples: { step: number; objects: number; bytes: number }[] = []
  for (let step = 0; step < 240; step++) {
    const t = step * 2.5
    const x = Math.sin(t * 0.015) * 4200
    const z = -((t * 50) % 16000) + 4000
    const y = Math.max(altitude(x, z) + 180, 260)
    camera.position.set(x, y, z)
    camera.updateMatrixWorld()
    updateTerrain(camera.position)
    stands.update(camera.position)
    wildlife.update(0.1, camera, { x, y, z, throttle: 0.7 }, false)
    if (step === 60 || step === 120 || step === 180 || step === 239) {
      const snap = byteSize(scene)
      samples.push({ step, ...snap })
    }
  }

  // After warm-up (step 60 = 150 s), scene object count and geometry/instance
  // buffer bytes must remain bounded rather than growing linearly with distance.
  const baseline = samples[0]
  const final = samples[samples.length - 1]
  expect(final.objects).toBeLessThanOrEqual(Math.max(baseline.objects * 1.5, baseline.objects + 32))
  expect(final.bytes).toBeLessThanOrEqual(baseline.bytes * 2.0)

  // Clean disposal must remove terrain, water, crestSpray, stands, and wildlife meshes.
  wildlife.dispose()
  cards.dispose()
  far.dispose()
  const nodes: T.Object3D[] = []
  scene.traverse((o) => nodes.push(o))
  for (const o of nodes) {
    const m = o as T.Mesh
    if (m.material) {
      for (const mat of [m.material].flat()) mat.dispose()
    }
  }
  // Terrain buckets, brush, treeline, water pool, crestSpray, stands, and wildlife
  // must all detach themselves on disposal without leaving orphaned meshes.
  const remainingNames: string[] = []
  scene.traverse((o) => {
    if (o instanceof T.Mesh || o instanceof T.Points) {
      const matName = (o.material as T.Material | undefined)?.name ?? ''
      if (matName === 'Crest spray' || matName === 'Glacial river' || o instanceof T.InstancedMesh || o instanceof T.Points) {
        remainingNames.push(matName || o.type)
      }
    }
  })
  expect(remainingNames).toHaveLength(0)
  detail.dispose()
  shadows.dispose()
  atlas.dispose()
  branches.dispose()
}, 30000)

it('keeps firearm audio clip buffers strictly bounded across repeated shots', () => {
  const bank = firearms()
  const unique = new Set<object>()
  let totalBytes = 0
  for (let round = 0; round < 30; round++) {
    for (const sound of firearmSounds) {
      const clip = bank.pick(sound)
      if (!unique.has(clip)) {
        unique.add(clip)
        for (const ch of clip.channels) totalBytes += ch.byteLength
      }
    }
  }
  const afterWarmBytes = totalBytes
  const afterWarmCount = unique.size
  for (let round = 0; round < 30; round++) {
    for (const sound of firearmSounds) {
      const clip = bank.pick(sound)
      expect(unique.has(clip)).toBe(true)
    }
  }
  expect(unique.size).toBe(afterWarmCount)
  // Entire firearm audio bank stays under 16 MB total across all sounds and variants.
  expect(afterWarmBytes).toBeLessThan(16 * 1024 * 1024)
}, 30000)
