import { sculpt } from '../../src/dog/sculpture'
import { designs } from '../../src/wildlife/designs'
import { pack, skins, type Packed } from '../../src/wildlife/pack'
import { Skin } from '../../src/wildlife/sculpt'
import { thin } from '../../src/wildlife/thin'

export function wild(say: (line: string) => void) {
  const meshes: Packed[] = []
  for (const [name, design] of Object.entries(designs)) {
    const skin = new Skin()
    design.sculpt(skin)
    let mesh = skin.finish()
    say(`${name}: ${mesh.skin / 3} triangles`)
    // Each one is thinned from the last, so a marking or a muzzle never jumps between them.
    skins.forEach((triangles, level) => meshes.push({ name, level, mesh: (mesh = thin(mesh, triangles, !level)) }))
  }
  // The far ones first: they are wanted first.
  return pack(meshes.sort((a, b) => b.level - a.level))
}

export function dog() {
  const skin = new Skin()
  sculpt(skin)
  return pack([{ name: 'dog', level: 0, mesh: thin(skin.finish(), 9000) }])
}
