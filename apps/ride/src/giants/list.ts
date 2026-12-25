import {antlers} from './antlers.ts'
import type {GiantKind} from './giant.ts'
import {moth} from './moth.ts'
import {serpent} from './serpent.ts'
import {stilts} from './stilts.ts'
import {tortoise} from './tortoise.ts'
import {totem} from './totem.ts'

// Several at once: they take turns along the way, in this order. The first asks for nothing but what a thumb does by itself: down the hill, let go, through the heart.
export const GIANTS: readonly [GiantKind, ...GiantKind[]] = [antlers, stilts, tortoise, moth, serpent, totem]
