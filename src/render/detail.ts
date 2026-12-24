// When a small thing is worth drawing: while it is at least about a pixel on the screen it is
// really drawn on, whatever the window, the render scale or the binoculars. Pure but for the one
// number the renderer keeps up to date.

/** Pixels a metre covers at one metre: the projection's height scale by half the world picture's height. */
export const screen = { pixelsPerMetre: 743 }

/** How far past the limit a thing must go to change, so a pilot walking the line sees no flicker. */
const HOLD = 0.15

/** Whether something `size` metres across should be drawn `distance` metres off, given whether it is now. */
export const worthDrawing = (shown: boolean, size: number, distance: number, pixels = 1) =>
  size * screen.pixelsPerMetre > pixels * distance * (shown ? 1 - HOLD : 1 + HOLD)
