// The pilot's breath in cold air, and steam rising off wet clothing beside real heat: soft sprites
// in front of the face, driven by the survival cues (src/player/survival.ts). No overlay.

import * as T from 'three'

type Puff = { sprite: T.Sprite; mat: T.SpriteMaterial; age: number; life: number; vel: T.Vector3; grow: number; peak: number }

export function breath(scene: T.Scene) {
  const group = new T.Group()
  group.name = 'onfoot-breath'
  group.visible = false
  group.matrixWorldAutoUpdate = false
  scene.add(group)
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,0.8)')
  g.addColorStop(0.55, 'rgba(255,255,255,0.28)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  const map = new T.CanvasTexture(c)
  const puffs: Puff[] = []
  for (let i = 0; i < 24; i++) {
    const mat = new T.SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0, color: 0xe8edf0 })
    const sprite = new T.Sprite(mat)
    sprite.visible = false
    sprite.raycast = () => {}
    group.add(sprite)
    puffs.push({ sprite, mat, age: 1, life: 1, vel: new T.Vector3(), grow: 1, peak: 0 })
  }
  let next = 0, cycle = 0, steamClock = 0
  const fwd = new T.Vector3(), down = new T.Vector3()
  function emit(at: T.Vector3, vel: T.Vector3, life: number, size: number, grow: number, peak: number, tint: number) {
    const p = puffs[next]
    next = (next + 1) % puffs.length
    p.sprite.position.copy(at)
    p.sprite.scale.setScalar(size)
    p.vel.copy(vel)
    p.age = 0
    p.life = life
    p.grow = grow
    p.peak = peak
    p.mat.color.setHex(tint)
    p.sprite.visible = true
  }
  return {
    /** Where the breath is: the exhale is the first 30 % of each whole turn. */
    get cycle() {
      return cycle
    },
    /**
     * breathe: 0–1 how visible the breath is; steam: 0–1 how hard wet cloth steams; rate: breaths a
     * minute; heave: 0–1 how deep each one is, from the work and the debt from it.
     */
    update(dt: number, camera: T.Camera, breathe: number, steam: number, rate: number, heave: number, wind: { x: number; z: number }) {
      if (!Number.isFinite(dt) || dt <= 0) return
      camera.getWorldDirection(fwd)
      // About sixteen breaths a minute at rest, near forty spent; each exhale lasts about a second.
      if (Number.isFinite(rate) && rate > 0) cycle = (cycle + (dt * rate) / 60) % 1
      const safeHeave = Number.isFinite(heave) ? Math.max(0, Math.min(1, heave)) : 0
      const safeBreathe = Number.isFinite(breathe) ? breathe : 0
      const safeSteam = Number.isFinite(steam) ? steam : 0
      if (safeBreathe > 0.02 && cycle < 0.3 && Math.random() < dt * 14) {
        const at = camera.position.clone().addScaledVector(fwd, 0.16).add(down.set(0, -0.07, 0))
        const vel = fwd.clone().multiplyScalar(0.5 + 0.4 * safeHeave).add(new T.Vector3(wind.x * 0.3, 0.06, wind.z * 0.3))
        // A hard-breathing pilot blows bigger, denser clouds.
        emit(at, vel, 1.1 + 0.6 * Math.random(), 0.06 * (1 + 0.5 * safeHeave), 0.32 * (1 + 0.4 * safeHeave), 0.22 * safeBreathe * (1 + 0.5 * safeHeave), 0xe8edf0)
      }
      // Steam curls up off the chest and arms, into the bottom of the view.
      steamClock += dt
      if (safeSteam > 0.02 && steamClock > 0.12 / safeSteam) {
        steamClock = 0
        const side = (Math.random() - 0.5) * 0.5
        const right = new T.Vector3(-fwd.z, 0, fwd.x).normalize()
        const at = camera.position.clone().addScaledVector(fwd, 0.3).addScaledVector(right, side).add(down.set(0, -0.5, 0))
        emit(at, new T.Vector3(wind.x * 0.1, 0.25 + Math.random() * 0.15, wind.z * 0.1), 1.6, 0.08, 0.25, 0.14 * safeSteam, 0xf4f1ea)
      }
      let anyVisible = false
      for (const p of puffs) {
        if (!p.sprite.visible) continue
        p.age += dt
        if (p.age >= p.life) {
          p.sprite.visible = false
          p.mat.opacity = 0
          continue
        }
        anyVisible = true
        const t = p.age / p.life
        p.sprite.position.addScaledVector(p.vel, dt)
        p.vel.multiplyScalar(1 - Math.min(1, dt * 1.6))
        p.sprite.scale.addScalar(p.grow * dt)
        p.mat.opacity = p.peak * Math.min(1, t * 6) * (1 - t)
      }
      group.visible = anyVisible
      group.matrixWorldAutoUpdate = anyVisible
    },
    hide() {
      for (const p of puffs) (p.sprite.visible = false), (p.mat.opacity = 0)
      group.visible = false
      group.matrixWorldAutoUpdate = false
    },
    dispose() {
      scene.remove(group)
      for (const p of puffs) p.mat.dispose()
      map.dispose()
    },
  }
}
