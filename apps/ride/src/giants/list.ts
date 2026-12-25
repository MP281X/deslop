import {antlers} from './antlers.ts'
import type {GiantKind} from './giant.ts'
import {moth} from './moth.ts'
import {serpent} from './serpent.ts'
import {stilts} from './stilts.ts'
import {tortoise} from './tortoise.ts'
import {totem} from './totem.ts'

// Several at once: they take turns along the way, in this order. The first shows best that the heart is what one goes for, and every other one stands well where a giant is too tall for one.
export const GIANTS: readonly [GiantKind, ...GiantKind[]] = [stilts, moth, tortoise, antlers, serpent, totem]
