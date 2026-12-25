// Whoever broke the last heart wears a crown until a friend breaks the next one. See looks/crown.ts.
import {Array, Option, Struct, pipe} from 'effect'

import {Rule} from './rule.ts'
import type {RuleKind} from './rule.ts'

import type {Game} from '#game/game.ts'
import {VariantId} from '#room/contract.ts'
import type {Place} from '#room/contract.ts'

export const CROWN = VariantId.make('crown')

// Nobody wears it alone, and the computer never does.
export function crowned(game: Game): Option.Option<Place> {
	return pipe(
		game.won,
		Array.findLast(won => game.people.length > 1 && game.isPerson(won.place)),
		Option.map(Struct.get('place'))
	)
}

export const crown: RuleKind = {id: CROWN, name: 'Crown', rule: game => new Rule(game)}
