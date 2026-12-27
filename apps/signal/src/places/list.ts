import {Schema} from 'effect'

import {FOUNDRY} from './foundry.ts'
import {GARDEN} from './garden.ts'
import {HARBOUR} from './harbour.ts'

import type {Place} from '#rules/place.ts'

export type WorldId = typeof WorldId.Type
export const WorldId = Schema.Literals(['foundry', 'harbour', 'garden'])

export const PLACES: Readonly<Record<WorldId, Place>> = {foundry: FOUNDRY, garden: GARDEN, harbour: HARBOUR}
