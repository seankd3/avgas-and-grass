// Count completed renders, never polls. A new view invalidates the previous
// streak immediately, even before the first traversal at its new position.
export type TextureStatus = 'pending' | 'ready' | 'failed'

export function sceneReadiness(surveyRequired: boolean) {
  let frames = 0
  let surveyLoaded = false, pendingTiles = 0, pendingGroves = 0
  let error: string | null = null
  return {
    reset() { frames = 0 },
    rendered(survey: boolean, tiles: number, groves: number, textures: boolean | TextureStatus) {
      surveyLoaded = survey
      pendingTiles = tiles
      pendingGroves = groves
      const failed = textures === 'failed'
      const texturesReady = textures === true || textures === 'ready'
      error = failed ? 'Terrain PBR textures failed to load' : null
      frames = !failed && (!surveyRequired || survey) && texturesReady && !tiles && !groves ? frames + 1 : 0
    },
    ready: () => ({ settled: !error && frames >= 3, surveyLoaded, pendingTiles, pendingGroves, frames, error }),
  }
}
