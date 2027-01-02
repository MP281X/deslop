import {Array, DateTime, Duration, Function, Number, Option, Order, String, Struct, Tuple, pipe} from 'effect'

import {SIGN_OUT} from '@deslop/components/components'
import {agoOf, nounOf, withUnit} from '@deslop/components/format'
import {HOURS, Hour, Tile, TileActionId, TileId, TileMark, TileRemoval} from '@deslop/components/wall'
import {isTailnetAddress} from '@deslop/runtime/server/machine'

import {hoursSince} from './shared.ts'

import type {CookieSession} from '#sessions/contract.ts'
import {browserOf, deviceOf} from '#sessions/shared.ts'

// How long ago as a figure and its words, such as `2` and `hours ago`.
function sinceOf(at: DateTime.Utc, now: DateTime.Utc) {
	const distance = DateTime.distance(at, now)
	const [count, unit] = pipe(
		[
			[Duration.toDays(distance), 'day'],
			[Duration.toHours(distance), 'hour'],
			[Duration.toMinutes(distance), 'minute']
		] as const,
		Array.findFirst(step => step[0] >= 1),
		Option.getOrElse(() => Tuple.make(0, ''))
	)
	const whole = Math.floor(count)
	return whole === 0
		? {figure: 'Now', words: ''}
		: {
				brief: Option.some(withUnit(withUnit(whole, String.takeLeft(unit, 1)), 'ago')),
				figure: `${whole}`,
				words: `${nounOf(whole, unit, `${unit}s`)} ago`
			}
}

// A tile for each browser signed in, the one used last first. The one asking is in use now, and signs out from its account instead.
export function deviceTiles(
	rows: readonly {readonly current: boolean; readonly host: Option.Option<string>; readonly session: CookieSession}[],
	now: DateTime.Utc
) {
	return pipe(
		rows,
		Array.map(row =>
			Struct.assign(row, {at: Option.getOrElse(row.session.lastActivityAt, () => row.session.createdAt)})
		),
		Array.sortWith(row => (row.current ? now : row.at), Order.flip(DateTime.Order)),
		Array.map(row => {
			const browser = browserOf(row.session.browser)
			const device = deviceOf(row.session.browser)
			const kind = Option.map(device, Struct.get('name'))
			// With where it runs, so two of the same browser read apart.
			const name = row.current
				? `This ${Option.getOrElse(kind, Function.constant('browser'))}`
				: Array.match(Array.getSomes([Option.map(browser, Struct.get('name')), Option.orElse(row.host, () => kind)]), {
						onEmpty: Function.constant('Browser'),
						onNonEmpty: Array.join(' on ')
					})
			const symbol = Option.map(device, Struct.get('symbol'))
			const idle = hoursSince(row.at, now)
			return Tile.make({
				// Without a logo the device is the mark itself.
				badge: Option.filter(symbol, () => Option.isSome(browser)),
				counted: Option.some({label: 'Used', peak: Option.none()}),
				...(row.current ? {figure: 'Now', words: ''} : sinceOf(row.at, now)),
				facts: [
					{label: 'Signed in', value: agoOf(row.session.createdAt, now)},
					...Option.toArray(
						Option.map(row.session.address, address => ({
							label: 'From',
							value: isTailnetAddress(address)
								? Option.getOrElse(row.host, Function.constant('The tailnet'))
								: 'Outside the tailnet'
						}))
					)
				],
				health: 'fine',
				hours: Array.makeBy(HOURS, hour => {
					const ago = Number.decrement(HOURS) - hour
					// Hours before its last activity's own, a bit each.
					const before = ago - idle
					const used = before >= 0 && Number.remainder(Math.floor(row.session.activeHours / 2 ** before), 2) === 1
					return Hour.make({
						at: Option.some(Hour.clockAt(now, ago)),
						health: 'fine',
						much: used ? 1.8 : 0,
						value: used ? Option.some('Used') : Option.none()
					})
				}),
				id: TileId.make(row.session.id),
				kind: Option.some('browser'),
				mark: Option.some(
					Option.match(browser, {
						onNone: () =>
							TileMark.cases.Symbol.make({symbol: Option.getOrElse(symbol, Function.constant('globe' as const))}),
						onSome: found => TileMark.cases.Brand.make({brand: found.brand})
					})
				),
				name,
				removal: Option.liftPredicate(
					TileRemoval.make({
						id: TileActionId.make('sign-out'),
						kind: 'signOut',
						question: `${SIGN_OUT.label} ${name}?`
					}),
					() => !row.current
				)
			})
		})
	)
}
