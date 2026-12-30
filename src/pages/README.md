# World pages

Lets the game stream all 208 x 304 km of Alaska at 16 m instead of loading one
44 km square. Nothing imports this folder yet. The land still comes from
`worldsim.ts`.

| File | Does |
| --- | --- |
| `tools/alaska/pages.py` | Cuts a world into page files and checks them |
| `format.ts` | The file layout, its checks, and `Sheet`, a rectangle of nodes in memory |
| `store.ts` | 108 fixed slots with handles that die with their page |
| `loader.ts` | Three lanes, look-ahead, cancelling, retries |
| `sampler.ts` | One height with no steps, and one for physics |
| `source.ts`, `page.worker.ts` | HTTP, the worker that unpacks, and `openWorld` |
| `rolling.ts` | Where ground maps wrap and which texels to fill |
| `origin.ts` | The local origin for 32-bit maths |

## The pages

All levels share one lattice: node (i, j) of level L stands at
(16 · 2^L · i, 16 · 2^L · j) metres from home. A page covers 256 cells, so an L0
page is 4,096 m and lines up with a mesh root.

| Level | Cell | Page | Loaded | Always reaches |
| --- | --- | --- | --- | --- |
| 0 | 16 m | 4 km | 5 x 5 | 4 km behind, 8 km ahead |
| 1 | 32 m | 8 km | 5 x 5 | 8 km behind, 16 km ahead |
| 2 | 64 m | 16 km | 5 x 5 | 16 km behind, 32 km ahead |
| 4 | 256 m | whole map | always | everywhere |

- A sheet is 265 x 265 nodes: both edges and four more on each side. Rivers,
  normals and cliffs can read their neighbours without a second page.
- Height is in decimetres from 1000 m below the sea, and is never more than
  5 cm from the bake. The packer stops if it is. Under the sea it is the bed.
- Water keeps the codes of `worldsim.ts`. Runoff, ice, shore, nine planes of
  plants, gravel and snow sit on every second node, also as today.
- Every value is a function of its place alone, so shared nodes are identical,
  sideways and between levels. `pages.py check` reads a whole world back and
  proves it.
- Each header holds the format version, world id, address, lowest and highest
  ground, how far the level strays from the 16 m nodes, and a checksum over
  header and body.
- Open sea more than 300 m from land has no page. `world.json` says which exist.
- The world id is part of every path, so a new bake never mixes with a cached
  old one.

### Sizes

Measured with gzip 7. Unpacked, every page is 476 KB.

| World | L0 | L1 | L2 | 256 m map |
| --- | --- | --- | --- | --- |
| Synthetic, 33 km square (`--pages 8`) | 48 pages, 75 KB each | 12, 85 KB | 3, 98 KB | 24 KB |
| Shipped data round home, 16 km square | 15 pages, 103 KB each | 4, 120 KB | 4, 105 KB | 825 KB for all Alaska |

All Alaska is at most 3,952 L0 pages. At the size of home ground that is about
0.4 GB, less whatever open sea leaves out.

| In memory | |
| --- | --- |
| 108 slots, never more | 51.4 MB |
| Whole map at 256 m | 6.6 MB |
| Under way, at most three pages | 1.4 MB unpacked |

## Plug it in

1. **Bake.** `python tools/alaska/pages.py world public/worldsim src/survey.json public/pages --workers 8`,
   then `pages.py check public/pages`. This lays the shipped data on the page
   lattice. Beyond the home square it can only smooth the 200 m map: it adds no
   valleys, knows forest but not species, and has no rivers, gravel or snow
   there. When a fine bake exists, give `pages.py` a class with `id`, `box`,
   `fine(x, z)` and `cover(x, z)`, like `Synthetic`. Work each value out from
   its place alone.
2. **Open it.** The worker needs the world id, so read `world.json` first.

   ```ts
   const { id } = await (await fetch('/pages/world.json')).json()
   const worker = new Worker(new URL('./pages/page.worker.ts', import.meta.url), { type: 'module', name: `/pages ${id}` })
   const world = await openWorld('/pages', remotePages(worker))
   ```

   `remotePages` listens with `addEventListener`. That is enough for a Worker. A
   MessagePort also needs `start()`.
3. **Drive it** once a frame: `world.loader.update(seconds, x, z, vx, vz)`. It
   stores one page at most, a 476 KB copy. Before a spawn or a teleport, keep
   calling it until `loader.settled(x, z)`. That always comes true: a page that
   will not load is given up after three tries of at most 20 seconds. If nothing
   answers at all, that adds up to some minutes.
4. **Share it with workers.** Post `store.shared`, `coarseBytes` and `world.json`
   once. There, build `new Sampler(PageStore.attach(shared), coarseSheet(json, bytes))`.
   If `store.shared` is undefined the page is not isolated. Then post
   `store.copy(handle)` from the loader's `arrived` callback to each worker that
   needs that page, and `put` it in a `new PageStore(6, false)` there. Each such
   worker costs another 51 MB, or 36 MB with a side of 5.
5. **Build meshes.** Send a job once its pages are here. Take
   `store.stamp(minX, minZ, maxX, maxZ)` before and after building. If the two
   differ a page came or went, so build again. Keep the number with the tile and
   rebuild when it changes.
6. **Physics** uses `sampler.ground`. It is NaN until the 16 m page is here, and
   later pages never move it. `sampler.height` can move near a missing
   neighbour, so never rest a wheel on it.

Sharing memory needs these two headers from the dev server and the host. Check
voice and the live channel with them on, as they restrict what other sites'
files may load:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

### worldsim.ts

- `Region` with its 25 tiles becomes `sampler.sheet(x, z)`. `Chart` and
  `farHeight` become the coarse sheet.
- `elevation`, `signedInland`, `ruggedness`, `runoff`, `ecology` and
  `freshwaterKind` keep their maths. Replace the constants: `limit` and `step`
  by `sheet.step` and `sheet.left`/`top`, `width` by `sheet.cols`, `wide` by
  `sheet.broadCols`. A node's index is `(b - sheet.top) * cols + a - sheet.left`
  with `a = Math.floor(x / sheet.step)`.
- `head` now starts 1000 m below the sea. Use `metres(code)`. Differences, as in
  `ruggedness`, stay the same.
- Under the sea `head` is the bed. Today `elevation` is not asked there.
- Numbers tuned for 10 m need another look: slopes divide by `20 * step`, the
  water index is in blocks of 160 m, and a river is now 16 m wide at least.
- `indexWater` and `hasFreshwater` need one index per page. Build it in the
  `arrived` callback.
- Pages are coarser than today's 10 m square round home. If that shows, keep
  `Region` there and use pages beyond it, easing over 300 m as `natural` does.

### land.ts

- `surveyed` and `far` become one path over the sheet, so `outside`, `far` and
  the 300 m blend go. Keep the ridges of `farGround` for L1 and coarser, and
  `crags` for L0.
- `bank` reads `sampler.cover('shore', x, z) * 0.1` and `ice` reads
  `sampler.cover('glacier', x, z) / 255`.
- `barren` treats everything past the square as bare. It should ask whether an
  L0 page is here.
- `contactHeight` for physics must rest on L0 alone. Wait while `ground` is NaN.
- `surveyLimit` and code that tests it (saved strips, for one) should use
  `worldBounds`.

### Ground maps

Replace the map-wide textures in `env/fields.ts` and `weather/landShade.ts` with
one `RollingMaps(1024, [20, 40, 80, 160, 320])`. A texel's centre is a node.

- Each frame: `move(x, z)`, then `take(budget, patch => ...)`. Work out the
  texels `x0..x1`, `z0..z1` and upload them at `patch.u`, `patch.v`. A patch never
  crosses the texture's edge.
- When a page arrives, `refresh` its rectangle.
- In the shader, with repeat wrapping: `uv = local.xz / (cell * side) + offset`,
  the offset from `maps.offset(level, origin.x, origin.z)`. Use a level only
  inside `maps.valid(level)`, else read the next.
- Mipmaps would average across the wrap. Pick the level by distance instead.
- Ridge shadow looks about 8.9 km toward the sun, so its far steps read coarser
  levels.

### Local origin

- Keep positions as doubles. Call `origin.follow(x, z)` at the start of a frame,
  and hand shaders and Rapier only `x - origin.x`.
- When it returns true, take `dx`, `dz` from every body, root and stored local
  point in that same frame, before physics steps.
- Add `origin.offset(axis, period)` to shader patterns so they stay put.

## Limits

- `sampler.height` is linear between nodes. Rounding, crags and stream beds stay
  in `land.ts` and `worldsim.ts`.
- `cover` refuses `flow`, whose bits do not mix. Habitat packs two plants in a
  byte, so decode it from the sheet as `ecology` does.
- Saves do not carry the world id yet. `atlas.id` is what they should store.

Tests: `src/pages/pages.test.ts` and `python tools/alaska/pages.py test`. The
fixture comes from `pages.py synthetic src/pages/fixture`.
