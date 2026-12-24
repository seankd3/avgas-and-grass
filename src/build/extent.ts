// The map the game is running on: how far it reaches, and which map it is.
import survey from '../survey.json'

const { west, north, cols, rows, cell } = survey.map
export const onMap = (x: number, z: number) =>
  x > west && x < west + cols * cell && z > north && z < north + rows * cell

/** Names the survey by what is in it, so a saved position is known to belong to this land or another. */
export const worldId = fingerprint(JSON.stringify(survey))

/** FNV-1a: a short name for a text. Not a guard against tampering. */
export function fingerprint(text: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}
