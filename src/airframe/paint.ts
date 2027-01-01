import type * as T from 'three'

/**
 * Adds a step to how a paint is drawn. Steps follow each other in the order they were added, each
 * once, and go along to every paint cloned from it.
 */
export function treat<M extends T.Material>(paint: M, name: string, step: (shader: T.WebGLProgramParametersWithUniforms) => void): M {
  const { onBeforeCompile: before, customProgramCacheKey: key, clone } = paint
  if (key.call(paint).split('|').includes(name)) return paint
  paint.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer)
    step(shader)
  }
  paint.customProgramCacheKey = function () { return key.call(this) + '|' + name }
  paint.clone = function () { return treat(clone.call(this) as M, name, step) }
  return paint
}
