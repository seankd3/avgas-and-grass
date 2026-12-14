import * as T from 'three'
import { altitude, strips } from './land'
import { shoulders } from './env/shoulders'
import { bake, box, group, rod } from './shapes'
import { forest } from './env/forest'
import { glacialRiver } from './env/river'
import { terrain } from './env/terrain'
import { destinations } from './places/destinations'
import { surfaceNoise, weather } from './env/weather'

export type Obstacle = { x: number; z: number; y: number; w: number; d: number; h: number }
export type Obstacles = Obstacle[] & {
  nearby?: (pos: T.Vector3, test: (tree: Obstacle) => boolean) => boolean
}
export function landscape(scene: T.Scene, reflectionWidth?: number) {
  const obstacles: Obstacles = []
  const detail = surfaceNoise()
  const light = weather(scene, detail)
  const trees = forest(scene, obstacles, altitude)
  const river = glacialRiver(scene, detail, altitude, false, reflectionWidth)
  const ground = terrain(scene, detail, trees.shadows, trees.crowns, river.attach)
  const places = destinations(scene, obstacles)
  const field = group(scene)
  const white = 0xfff4d2,
    red = 0xd64625

  const original = strips.slice(0, 2)
  for (const s of original) {
    for (const side of [-1, 1]) {
      for (let i = 0; i <= 10; i++) {
        const z = s.z + s.length * (i / 10 - 0.5),
          x = s.x + side * (s.width / 2 + 1)
        box(field, white, x, s.y + 0.23, z, 0.19, 0.46, 0.19)
        box(field, red, x, s.y + 0.44, z, 0.195, 0.16, 0.195)
      }
      for (let j = -3; j <= 3; j++) {
        box(
          field,
          white,
          s.x + 3.3 * j,
          s.y + 0.05,
          s.z + side * (s.length / 2 - 7),
          1.45,
          0.018,
          6,
        )
      }
    }
    const x = s.x + s.width / 2 + 4,
      z = s.z + 43
    rod(field, white, [x, s.y, z], [x, s.y + 7, z], 0.073)
    for (let i = 0; i < 5; i++)
      rod(
        field,
        i % 2 ? white : red,
        [x + 0.54 * i, s.y + 7 - 0.134 * i, z],
        [x + 0.54 * (i + 1), s.y + 7 - 0.134 * (i + 1), z],
        0.49 - 0.059 * i,
        0.431 - 0.059 * i,
      )
    obstacles.push({ x, z, y: s.y, h: 7, w: 0.3, d: 0.3 })
  }
  const barn = group(field, -36, 8, -4)
  box(barn, 0x8f402a, 0, 4, 0, 19, 8, 23)
  box(barn, 0x241d1a, 9.51, 3.4, 0, 0.1, 6.8, 16)
  for (const s of [-1, 1]) {
    box(barn, 0x485154, 0, 9.13, 6 * s, 20, 0.28, 12.6).rotation.x = 0.213 * s
    for (let j = 0; j < 7; j++)
      box(barn, 0xaf5b3c, 9.65, 3.4, s * (7.7 + j * 0.57), 0.19, 6.8, 0.53)
    box(barn, white, 9.7, 3.4, s * 7.57, 0.18, 6.9, 0.13)
    for (let i = -4; i < 5; i++) box(barn, 0xffcf79, i * 1.98, 5.5, s * 11.53, 1.47, 1.7, 0.09)
    box(barn, white, 9.65, 9.06, 6 * s, 0.12, 0.17, 12.55).rotation.x = 0.213 * s
  }
  box(barn, white, 9.68, 6.93, 0, 0.2, 0.23, 22)
  obstacles.push({ x: -36, z: -4, y: 8, w: 19, h: 10, d: 23 })
  // Fuel drums and an old pickup parked beside the hangar.
  for (let i = 0; i < 6; i++) {
    const z = 8 + i * 0.83
    rod(field, i < 3 ? red : 0x364445, [-24, 8, z], [-24, 8.96, z], 0.31)
    rod(field, white, [-24, 8.4, z], [-24, 8.55, z], 0.32)
  }
  const truck = group(field, -19, 8, 18)
  box(truck, 0x447b7b, 0, 0.89, 0, 2, 0.86, 5.1)
  box(truck, 0x283638, 0, 1.6, -0.3, 1.9, 0.75, 1.8)
  box(truck, white, 0, 1.98, -0.3, 2.04, 0.1, 1.88)
  for (const i of [-1, 1])
    for (const j of [-1, 1])
      rod(truck, 0x202122, [i * 0.82, 0.5, j * 1.5], [i * 1.14, 0.5, j * 1.5], 0.5)
  obstacles.push({ x: -19, z: 18, y: 8, h: 2, w: 2, d: 5.1 })
  bake(field)
  const grass = shoulders(scene)
  return {
    obstacles,
    weather: light.system,
    update(camera: T.Camera, focus: T.Vector3) {
      const seconds = performance.now() * 0.001
      grass(camera.position)
      ground(camera.position)
      places(camera.position)
      light(focus)
      trees.update(seconds, camera.position)
      river(seconds)
    },
  }
}
