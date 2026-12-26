# Alaska, grown

This grows a whole world, 208 by 304 km, from moving plates to the last cabin.
No real elevation is used anywhere. Real Alaska only informs the physics: how
warm, how wet, how strong the rock.

| Step | File | What happens |
| --- | --- | --- |
| Plates | `crust.py` | An ocean plate dives under the south coast. Crust thickens, tears and floats. |
| Air | `climate.py` | Storms cross the map, rain out on mountains and leave a dry far side. |
| Rivers | `rivers.py` | Water cuts valleys, slopes fail, sediment fills basins and builds deltas. |
| Rock | `geology.py` | Folded beds, granite, faults, erupting volcanoes and calderas. |
| Ice | `ice.py` | Four ice ages grind the valleys, drop moraines and leave lakes and fjords. |
| Ground | `ground.py` | Permafrost, soil, ground water, wetlands and thaw lakes. |
| Life | `life.py` | Nine plant kinds compete, spread seed and burn for a thousand years. |
| People | `people.py` | Camps settle where a living exists. Roads, trails and airstrips follow. |
| Roads | `ways.py` | Roads, trails and bridges take the easiest ground between the fields near home. |
| Towns | `towns.ts` | Each settlement near home finds its harbour or creek and grows streets, lots and boardwalks. |
| Names | `names.py` | Each place is named for something true about it. |

The steps feed one another. Mountains steer the storms, storms feed the rivers
and glaciers, erosion unloads the crust and the crust rises in reply.

## Four scales

| Scale | Where | What it adds |
| --- | --- | --- |
| 800 m to 200 m | `bake.py`, the whole map | Plates, ranges, big rivers, ice sheets, coasts, islands, forests |
| 100 m to 10 m | `close.py`, 44 km around home | Ravines, cliffs, cirques, hanging valleys, tarns |
| 10 m to the game | `field.py` | Runways, river beds, bars, waterfalls, plants |
| 25 cm | `src/env/close`, in the game | Joints, rubble, rills, tussocks, cobbles |

The last scale cannot be stored. The square around home alone would be 31
billion points. The game works it out as the player approaches, on the real
slope, and every random choice is tied to a place, so the same ground comes out
each time.

## Roads

`ways.py` joins the fields. A way costs its length, its climbs, side slopes, bog
and every stream it crosses. The cheapest line wins, is cut into the hill, and
gets a log bridge where a stream is too deep to ford. Ground already opened up
is cheaper for the next way, so trails share a road and fork off it. A field
that would cost too much to reach stays fly-in only.

## Towns

The whole map only knows a town to within 200 m, so `towns.ts` settles it again on
the fine ground. A port tries every stretch of level shore within 6.5 km. Each
seat gets a full street plan, and the one that houses the most people wins.
Bigger towns add streets until everyone has a roof or the good ground runs out.
Bogs, roads, runways and wreck sites are left alone.

A port then gets a runway on level, dry ground, with a road to the nearest street.
Shorter and one-way fields are tried when a long one will not fit. A town with no
such ground goes without. `towns.mjs` adds the road to `ways.bin`, so to run it
again, first put back the `ways.bin` that `field.py` wrote.

Plans, cleared ground and walls ship in `towns.bin`. The game raises the houses
in a worker as someone comes within about 5 km. `field.py` empties the file, so
always run `towns.mjs` after it. `--maps folder` draws each street.

## Run it

```sh
pip install numpy scipy numba torch pillow
python tools/alaska/bake.py --out artifacts/alaska/run --seed 7
python tools/alaska/close.py artifacts/alaska/run/today.pkl artifacts/alaska/run/near.pkl --at EAST NORTH
python tools/alaska/field.py artifacts/alaska/run/today.pkl artifacts/alaska/run/near.pkl
node tools/alaska/towns.mjs
```

On eight cores the whole map takes about ten minutes, the close-up about
fifteen and the hand-over about five. None of it needs a graphics card. Each
stage of the map is saved, so `--start ice1` or `--start today` picks up from
there. EAST and NORTH are kilometres from the south-west corner.

`field.py` writes `public/worldsim` and `src/survey.json`. Keep the two
together. Home always lies at the origin of the game. The other nine fields go
wherever the land suits them: the lodge beside a lake, the mine on granite, the
glacier strip on ice.

`python tools/alaska/check.py` tests the physics on small made-up lands.

`picture.py` has `relief` (a plain map), `aerial` (from space) and `view` (from
a cockpit).

## What the game loads

| File | Holds |
| --- | --- |
| `0-0.bin` to `4-4.bin` | 8.8 km squares. At 10 m: height of ground or water in decimetres, low and high byte, differenced along rows, then water. At 20 m: runoff, glacier, distance to the sea (two bytes) and nine planes of plants |
| `surface.bin` | At 20 m, gravel and snow, for the ground's colour |
| `ways.bin` | At 20 m, side and distance of the nearest road, and the width of its bed |
| `towns.bin` | Towns near home: streets, lots, houses, walks, fences and what is solid, as JSON |
| `chart.bin` | The whole map at 200 m: height, lakes, forest and ice |

Water is 0 on dry ground, 1 to 220 for a lake's depth in decimetres, 221 to 254
for a river's and 255 for the sea. Runoff holds the direction of flow in three
bits and the size of the catchment in five.

## Sources

- Thin viscous crust: England and McKenzie, 1982.
- River cutting, solved implicitly: Braun and Willett, 2013. With deposition:
  Yuan, Braun, Guerit, Rouby and Cordonnier, 2019.
- Glacial erosion in terrain synthesis: Cordonnier and others, SIGGRAPH 2023.
- Villages and roads on terrain: Emilien and others, 2012.

What is chosen by hand: where the plates start, how fast they move, the
prevailing winds, the river that enters from the east and the list of things
people look for.
