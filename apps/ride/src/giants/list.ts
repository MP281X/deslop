import {antlers} from './antlers.ts'
import type {GiantKind} from './giant.ts'

// Several at once: they take turns along the way.
export const GIANTS: readonly [GiantKind, ...GiantKind[]] = [antlers]
