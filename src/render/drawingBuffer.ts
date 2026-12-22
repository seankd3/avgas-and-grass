import type { WebGLRenderer } from 'three'

// A browser short of graphics memory may hand back a smaller buffer than the
// canvas asked for, without an error. Three still draws at the requested size,
// so the player sees one magnified corner of the picture. Ask again for the
// size that was granted and let the page stretch it.
export function sizeDrawingBuffer(renderer: WebGLRenderer, width: number, height: number, ratio: number) {
  renderer.setDrawingBufferSize(width, height, ratio)
  const gl = renderer.getContext()
  const granted = Math.min(gl.drawingBufferWidth / renderer.domElement.width, gl.drawingBufferHeight / renderer.domElement.height)
  if (granted > 0 && granted < 0.99) renderer.setDrawingBufferSize(width, height, ratio * granted)
}
