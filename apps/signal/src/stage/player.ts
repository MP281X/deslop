// Who plays here, for whom the hook looks round, in whichever game runs.
import {Array, Option} from 'effect'

import type {Player} from '#hands/hands.ts'
import type {Standing} from '#hands/subject.ts'
import type {Fighter} from '#rules/fighter.ts'
import type {Game} from '#rules/game.ts'
import {FRIENDS} from '#rules/wire.ts'

export function playerOf(
	game: Game,
	slot: number,
	options: {readonly shown?: (other: number) => Option.Option<Fighter>} = {}
) {
	return Option.map(
		game.m.fighter(slot),
		me =>
			({
				foe: other => options.shown?.(other) ?? (game.m.on[other] === 1 ? game.m.fighter(other) : Option.none()),
				land: game.land,
				me,
				untilRise: game.untilRise(slot)
			}) satisfies Player
	)
}

export function crowdOf(standing: readonly Standing[]) {
	const enemies = Array.countBy(standing, one => one.nth > FRIENDS)
	return {enemies, players: standing.length - enemies}
}
