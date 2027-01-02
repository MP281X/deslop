import {Array, DateTime, Equal, Function, Option, Order, Record, String, pipe} from 'effect'

import {appTitle} from '@deslop/components/components'
import {agoOf, spanOf} from '@deslop/components/format'
import {Tile, TileAct, TileActionId, TileId, TileLabel, TileMark, TileRemoval} from '@deslop/components/wall'
import {UserId, avatarOf} from '@deslop/runtime/shared/auth'

import type {Impersonation, SeenAs} from '#impersonations/contract.ts'
import {Decision, GIVEN_APPS, OPEN_APPS} from '#people/contract.ts'
import type {Grant, Person} from '#people/contract.ts'

const PREFIX = 'person_'
// Who waits leads.
const FIRST: Readonly<Record<string, number>> = {person: 2, refused: 3, waiting: 1}
// A tap goes round: from nothing to use, to admin, and back.
const LABELS = {
	admin: {look: 'lead', next: 'nothing', value: 'admin'},
	nothing: {look: 'off', next: 'use', value: 'nothing'},
	use: {look: 'on', next: 'admin', value: 'use'}
} as const
// Names too long for a label.
const SHORT: Readonly<Record<string, string>> = {'purcit-in-ostarie': 'Purcît'}
// Whoever has no account. No id of GitHub's reads so.
export const GUEST_TILE = TileId.make(`${PREFIX}guest`)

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
// Makes the device that presses it them in every app, and makes it its owner's again.
export const SEE_AS = TileAct.make({id: TileActionId.make('see-as'), label: 'See as', leads: false, symbol: 'eye'})
export const SEE_NO_MORE = TileAct.make({
	id: TileActionId.make('see-no-more'),
	label: 'Stop seeing as',
	leads: true,
	symbol: 'xmark'
})

function labelOf(app: string) {
	return SHORT[app] ?? appTitle(app)
}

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

export type PeopleShown = {
	readonly grants: readonly Grant[]
	readonly people: readonly Person[]
	// Who the device that looks is in every app.
	readonly seen: Option.Option<SeenAs>
	// Each time a device was somebody else, the newest first.
	readonly times: readonly Impersonation[]
}

// Who this device is now leads, lit, with how long it stays so; then whoever waits, with what decides about them in sight; who was approved, a guest, and who was refused.
export function personTiles(shown: PeopleShown, now: DateTime.Utc) {
	// What can be seen as, how it stands while this device is it, and when one of the owner's devices last was.
	function seenOf(person: Option.Option<UserId>) {
		return {
			facts: pipe(
				Array.findFirst(shown.times, time => Equal.equals(time.person, person)),
				Option.map(time => ({
					label: 'Opened as them',
					value: Option.match(time.endedAt, {
						onNone: () => agoOf(time.startedAt, now),
						onSome: ended => `${agoOf(time.startedAt, now)}, ${spanOf(DateTime.distance(time.startedAt, ended))}`
					})
				})),
				Option.toArray
			),
			tile: {
				kind: Option.some('person'),
				...pipe(
					shown.seen,
					Option.filter(seen => Equal.equals(seen.person, person)),
					Option.match({
						onNone: () => ({
							acts: [SEE_AS],
							figure: Option.isNone(person) ? 'Guest' : 'Approved',
							health: 'fine' as const,
							words: ''
						}),
						onSome: seen => ({
							acts: [SEE_NO_MORE],
							figure: 'This device',
							health: 'odd' as const,
							words: `${spanOf(DateTime.distance(now, seen.expiresAt))} left`
						})
					})
				)
			}
		}
	}
	const guest = seenOf(Option.none())
	const guests = Tile.make({
		...guest.tile,
		facts: guest.facts,
		hours: [],
		id: GUEST_TILE,
		labels: Array.map(OPEN_APPS, app => TileLabel.make({look: 'on', name: labelOf(app), value: 'open'})),
		mark: Option.some(TileMark.cases.Symbol.make({symbol: 'person.crop.circle'})),
		name: 'Guest'
	})
	return Array.sortWith(
		[
			...Array.map(shown.people, person => {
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
						kind: Option.some('refused'),
						words: ''
					})
				}
				const seen = seenOf(Option.some(person.id))
				return Tile.make({
					...shared,
					...seen.tile,
					facts: [...shared.facts, ...seen.facts],
					labels: Array.map(GIVEN_APPS, app => {
						const label = pipe(
							shown.grants,
							Array.findFirst(grant => grant.person === person.id && grant.app === app),
							Option.match({onNone: () => LABELS.nothing, onSome: grant => LABELS[grant.role]})
						)
						return TileLabel.make({
							id: Option.some(TileActionId.make(`${app}:${label.next}`)),
							look: label.look,
							name: labelOf(app),
							value: label.value
						})
					}),
					removal: Option.some(
						TileRemoval.make({
							id: TileActionId.make(Decision.make('remove')),
							kind: 'remove',
							question: `Remove ${person.name}?`
						})
					)
				})
			}),
			guests
		],
		(tile: Tile) =>
			pipe(
				tile.kind,
				Option.filter(() => !Array.contains(tile.acts, SEE_NO_MORE)),
				Option.flatMap(kind => Record.get(FIRST, kind)),
				Option.getOrElse(Function.constant(0))
			),
		Order.Number
	)
}
