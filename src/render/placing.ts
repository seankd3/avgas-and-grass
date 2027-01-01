import * as T from 'three'

const { updateMatrixWorld } = T.Object3D.prototype

/**
 * Work out where everything in sight stands, as three's own walk of the scene does, but leave out what
 * is hidden: three quarters of it all. The walk starts anew from the top every time, so a thing is
 * right again in the first frame that shows it, wherever its parents have gone meanwhile.
 */
export function placeShown(o: T.Object3D) {
  // A camera, or a body with bones, has more of its own to bring up to date.
  if (o.updateMatrixWorld !== updateMatrixWorld) return o.updateMatrixWorld(true)
  if (o.matrixAutoUpdate) o.updateMatrix()
  if (o.matrixWorldAutoUpdate) {
    if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix)
    else o.matrixWorld.copy(o.matrix)
  }
  o.matrixWorldNeedsUpdate = false
  for (const child of o.children) if (child.visible) placeShown(child)
}
