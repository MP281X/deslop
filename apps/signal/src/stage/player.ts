// Who plays here, for whom the hook looks round, in whichever game runs.
import {Option} from 'effect'

import type {Player} from '#hands/hands.ts'
import type {Game} from '#rules/game.ts'

export function playerOf(game: Game, slot: number, strikes = 0) {
	return Option.map(
		game.m.fighter(slot),
		me =>
			({
				charging: game.m.charging(slot),
				foe: other => (game.m.on[other] === 1 ? game.m.fighter(other) : Option.none()),
				land: game.land,
				me,
				strikes
			}) satisfies Player
	)
}
