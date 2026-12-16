// Count completed renders, never polls. A new view invalidates the previous
// streak immediately, even before the first traversal at its new position.
export function sceneReadiness(surveyRequired: boolean) {
  let frames = 0
  let surveyLoaded = false, pendingTiles = 0, pendingGroves = 0
  return {
    reset() { frames = 0 },
    rendered(survey: boolean, tiles: number, groves: number, texturesReady: boolean) {
      surveyLoaded = survey
      pendingTiles = tiles
      pendingGroves = groves
      frames = (!surveyRequired || survey) && texturesReady && !tiles && !groves ? frames + 1 : 0
    },
    ready: () => ({ settled: frames >= 3, surveyLoaded, pendingTiles, pendingGroves, frames }),
  }
}
