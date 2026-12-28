import {Array, Option, Order, String, pipe} from 'effect'
import type {DateTime} from 'effect'

import {agoOf} from '@deslop/components/format'
import {Tile, TileAct, TileActionId, TileId, TileMark, TileRemoval} from '@deslop/components/wall'
import {UserId, avatarOf} from '@deslop/runtime/shared/auth'

import {Decision} from '#people/contract.ts'
import type {Person} from '#people/contract.ts'

const PREFIX = 'person_'
const FIRST = {refused: 2, user: 1, waiting: 0} as const satisfies Record<Person['standing'], number>

const APPROVE = TileAct.make({
	id: TileActionId.make(Decision.make('approve')),
	label: 'Approve',
	leads: true,
	symbol: 'checkmark'
})
const REFUSE = TileAct.make({
	id: TileActionId.make(Decision.make('refuse')),
	label: 'Refuse',
	leads: false,
	symbol: 'xmark'
})

// A person's tile. No app's name and no key's tile begins so.
export function personTile(id: UserId) {
	return TileId.make(`${PREFIX}${String.replace(id, 'github:', '')}`)
}

// The person a tile is of.
export function personOf(tile: string) {
	return pipe(
		tile,
		Option.liftPredicate(String.startsWith(PREFIX)),
		Option.map(found => UserId.make(`github:${String.slice(found, PREFIX.length)}`))
	)
}

// Whoever waits leads, with what decides about them in sight; then who was approved, and who was refused.
export function personTiles(people: readonly Person[], now: DateTime.Utc) {
	return pipe(
		people,
		Array.sortWith(person => FIRST[person.standing], Order.Number),
		Array.map(person => {
			const decided = Option.map(person.decidedAt, at => ({
				label: person.standing === 'user' ? 'Approved' : 'Refused',
				value: agoOf(at, now)
			}))
			const shared = {
				facts: [{label: 'Asked', value: agoOf(person.askedAt, now)}, ...Option.toArray(decided)],
				hours: [],
				id: personTile(person.id),
				mark: Option.some(
					Option.match(avatarOf(person.id), {
						onNone: () => TileMark.cases.Symbol.make({symbol: 'person.crop.circle'}),
						onSome: source => TileMark.cases.Person.make({name: person.name, source})
					})
				),
				name: person.name
			}
			if (person.standing === 'waiting') {
				return Tile.make({
					...shared,
					acts: [APPROVE, REFUSE],
					figure: 'Waiting',
					health: 'odd',
					kind: Option.some('waiting'),
					words: ''
				})
			}
			if (person.standing === 'refused') {
				return Tile.make({
					...shared,
					acts: [APPROVE],
					dimmed: true,
					figure: 'Refused',
					health: 'fine',
					kind: Option.some('person'),
					words: ''
				})
			}
			return Tile.make({
				...shared,
				figure: 'Approved',
				health: 'fine',
				kind: Option.some('person'),
				removal: Option.some(
					TileRemoval.make({
						id: TileActionId.make(Decision.make('remove')),
						kind: 'remove',
						question: `Remove ${person.name}?`
					})
				),
				words: ''
			})
		})
	)
}
