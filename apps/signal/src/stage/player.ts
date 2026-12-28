// Who plays here, for whom the hook looks round, in whichever game runs.
import {Option} from 'effect'

import type {Player} from '#hands/hands.ts'
import type {Game} from '#rules/game.ts'

export function playerOf(game: Game, slot: number) {
	return Option.map(
		game.m.fighter(slot),
		me =>
			({
				foe: other => (game.m.on[other] === 1 ? game.m.fighter(other) : Option.none()),
				land: game.land,
				me
			}) satisfies Player
	)
}
