import * as T from 'three'
import survey from '../survey.json'
import { worldReady } from '../land'
import { landscape } from '../world'
import { contact } from '../wilderness/water'
import { createPipeline, defaultQuality } from '../render'
import type { Field } from './ground'

export async function valley(renderer: T.WebGLRenderer, model: T.Group) {
  await worldReady
  const scene = new T.Scene()
  const world = landscape(scene, renderer, defaultQuality)
  world.weather.set('clear', 0)
  world.weather.clock.setTime(13)
  const pipeline = createPipeline(
    renderer,
    scene,
    model,
    world.weather.sun,
    defaultQuality,
    world.prepareReflection,
    world.clouds,
  )
  // Low sun across thin plates otherwise leaves broad bands of self-shadow.
  world.weather.sun.shadow.normalBias *= 1.6
  renderer.toneMapping = T.NoToneMapping
  renderer.toneMappingExposure = 1
  const size = new T.Vector2()
  const buffer = new T.Vector2()
  return {
    scene,
    launch(lake: boolean): Field {
      return {
        ...(lake ? survey.sites.lake : { x: 0, z: 0 }),
        obstacles: world.obstacles,
        sample: contact,
      }
    },
    render(camera: T.PerspectiveCamera) {
      renderer.getDrawingBufferSize(buffer)
      if (!size.equals(buffer)) {
        size.copy(buffer)
        pipeline.resize(1)
      }
      world.update(camera, model.position)
      world.weather.update(camera)
      pipeline.render(camera, false)
    },
  }
}
