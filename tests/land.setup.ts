// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import { loadRegion } from '../src/worldsim'

// Every test stands on the land the game ships.
await loadRegion(async name => gunzipSync(await readFile(`public/worldsim/${name}.bin`)), true)
