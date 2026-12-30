import type { Mammal } from '../../src/wildlife/behavior'
import { designs } from '../../src/wildlife/designs'
import { pack, skins } from '../../src/wildlife/pack'
import { Skin, type Mesh } from '../../src/wildlife/sculpt'
import { thin } from '../../src/wildlife/thin'

export function run(say: (line: string) => void) {
  return pack((Object.keys(designs) as Mammal[]).map((species): [Mammal, Mesh[]] => {
    const skin = new Skin()
    designs[species].sculpt(skin)
    const meshes: Mesh[] = []
    let from = skin.finish()
    say(`${species}: ${from.skin / 3} triangles`)
    // Each one is thinned from the last, so a marking or a muzzle never jumps between them.
    skins.forEach((triangles, level) => meshes.push((from = thin(from, triangles, !level))))
    return [species, meshes]
  }))
}
