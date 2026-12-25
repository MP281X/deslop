import {brush} from './brush.ts'
import {drag} from './drag.ts'
import {thumb} from './drive.ts'
import type {Steering} from './drive.ts'
import {leash} from './leash.ts'

// One at a time, the first is today's.
export const STEERINGS: readonly [Steering, ...Steering[]] = [brush, drag, leash, thumb]
