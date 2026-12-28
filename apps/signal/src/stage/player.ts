// Who plays here, for whom the hook looks round, in whichever game runs.
import {Array, Option} from 'effect'

import type {Player} from '#hands/hands.ts'
import type {Standing} from '#hands/subject.ts'
import type {Game} from '#rules/game.ts'
import {FRIENDS} from '#rules/wire.ts'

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

export function crowdOf(standing: readonly Standing[]) {
	const enemies = Array.countBy(standing, one => one.nth > FRIENDS)
	return {enemies, players: standing.length - enemies}
}
