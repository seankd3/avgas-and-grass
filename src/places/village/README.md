# Villages grown from their site

```ts
const plan = planVillage({ name, kind, people, x, z, strip, road, shore }, land)
if (plan) buildVillage(shell, near, smoke, plan, land)
```

- `strip`, `road` and `shore` are optional. Without a road, one is laid behind the shore or beside the runway, wherever the most lots fit. Without a shore, the nearest water is traced. `kind` is carried through for the caller and does not change the layout. `people` sets the number of homes and which public buildings exist.
- `planVillage` is pure. It draws nothing, needs no scene, and gives the same village for the same site on the same land. It returns `undefined` where nothing fits.
- `buildVillage` fills a place's two `Yard`s, at any position and heading. Bake them as `destinations.ts` does: far and near, five draws together, plus one for smoke.
- `clearing(plan)` tells whether ground belongs to the village. Trees, brush and rocks must stay off it, because lots reach past the ground cleared beside a runway.
- Show the near yard by distance to the village, not to the runway: `plan.center` and `plan.radius`.

## In the game

`tools/alaska/towns.ts` plans the towns and ships them with the land. `towns.ts`
raises a street when someone comes near: it reads the ground, and `raise.ts` builds
the meshes in a worker. `src/clearings.ts` keeps plants and rocks off the lots.

## Looks

`look.ts` picks paint, roof and siding from a house's seed and the climate of its place. `dressing.ts` sets out what people leave about: none of it is solid, so the walls shipped with the land stay as they are. `boats.ts` holds the boats, which `towns.ts` moors on the sea off each beach.

## Heights

One height, `land.ground`, serves for everything. What is drawn and what is solid therefore always agree, including decks, steps, houses, fences and poles. None of it goes through `seat()`.

`earth` uses `altitude` at the time of building. Where `surveyAltitude` exists, pass that instead, so a village does not depend on where the player was standing:

```ts
const land = landFrom(surveyAltitude)
```

Posts go 0.5 m into the ground, which hides the fine detail added around the player. Mud and contact shadows are laid on the same surveyed ground.

## Checking a plan by eye

`VILLAGE_MAPS=artifacts/villages npx vitest run src/places/village` writes a map of three villages and their triangle counts.
