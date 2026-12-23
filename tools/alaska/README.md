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
| Names | `names.py` | Each place is named for something true about it. |

The steps feed one another. Mountains steer the storms, storms feed the rivers
and glaciers, erosion unloads the crust and the crust rises in reply.

## Run it

```sh
pip install numpy scipy numba torch pillow
python tools/alaska/bake.py --out artifacts/alaska/run --seed 7
```

The rough map takes about fifteen minutes on eight cores and needs no graphics
card. Each stage is saved, so `--start ice1` or `--start today` picks up from
there. The grid sharpens as time gets shorter: 800 m while the plates move,
400 m for the last three million years and `--fine` (200 m) from the third ice
age on.

`python tools/alaska/check.py` tests the physics on small made-up lands.

`picture.py` has `relief` (a plain map), `aerial` (from space) and `view` (from
a cockpit).

## Sources

- Thin viscous crust: England and McKenzie, 1982.
- River cutting, solved implicitly: Braun and Willett, 2013. With deposition:
  Yuan, Braun, Guerit, Rouby and Cordonnier, 2019.
- Glacial erosion in terrain synthesis: Cordonnier and others, SIGGRAPH 2023.
- Villages and roads on terrain: Emilien and others, 2012.

What is chosen by hand: where the plates start, how fast they move, the
prevailing winds, the river that enters from the east and the list of things
people look for.
