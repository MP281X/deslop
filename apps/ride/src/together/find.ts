// Nobody loses a friend: whoever is far away or out of the picture has a small arrow of paint in the colour of their scarf at its edge, or above their head. See looks/wisps.ts.
import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import {VariantId} from '#room/contract.ts'

export const FIND = VariantId.make('find')
export const find: RuleKind = {id: FIND, name: 'Find friends', rule: game => new Rule(game)}
