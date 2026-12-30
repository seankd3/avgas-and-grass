import { bear } from './bear'
import type { Mammal } from './behavior'
import { caribou } from './caribou'
import type { Design } from './features'
import { fox } from './fox'
import { moose } from './moose'
import { sheep } from './sheep'

export const designs: Record<Mammal, Design> = { bear, moose, caribou, sheep, fox }
