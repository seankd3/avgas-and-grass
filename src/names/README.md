# Names on the land

Rivers, forks, lakes, passes, glaciers, bays, islands, peaks and ranges are found
in the survey and named when the chart is printed. Nothing is stored: move the
land and the names follow it.

| File | What it does |
| --- | --- |
| `ground.ts` | Lays the water of the close survey into the whole 200 m map |
| `features.ts` | Finds the features and ranks them |
| `words.ts` | What people name things after, and the ground each word suits |
| `names.ts` | Gives each feature its name. Relatives share one: Loon Lake, Loon Creek, Loon Pass |
| `labels.ts` | Sets the names on a sheet without touching each other |
| `lookup.ts` | "2 miles west of Loon Lake", for any note or voice |
| `usable.ts` | Checks that a field can be flown from and walked around |
| `sites.ts` | Each field with its buildings, doors and pads, for the check |

`whereIs(x, z)` in `index.ts` is the one place to ask what a spot is called. It
answers once the chart worker has printed the chart.

The names are plain English and the people in them are invented. Real Alaska
Native names belong to the people of each place. `Name.consulted` is where one
goes after they have been asked. Never fill it with a guess.

To write down what is wrong with today's fields:

```sh
PLACE_REPORT=docs/place-check.json npx vitest run src/names/usable.test.ts
```
