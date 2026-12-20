// Reject hidden terrain twice. Depth-only ground and opaque water hide
// plants behind ridges. The surviving leaves then write depth before the
// terrain material runs, so it only shades the gaps between the branches.
export const worldOrder = {
  terrainDepth: 0.5,
  waterDepth: 0.6,
  vegetation: 0.8,
  terrain: 1, // distance bands occupy [1, 1.95]
  water: 3,
} as const
