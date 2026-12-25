import {direct} from './direct.ts'
import {thumb} from './drive.ts'
import type {Steering} from './drive.ts'

// One at a time, the first is today's.
export const STEERINGS: readonly [Steering, ...Steering[]] = [thumb, direct]
