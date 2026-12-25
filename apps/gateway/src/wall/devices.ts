import {Array, DateTime, Duration, Function, Number, Option, String, Struct, Tuple, pipe} from 'effect'

import {SIGN_OUT} from '@deslop/components/components'
import {agoOf, countFormat, nounOf, withUnit} from '@deslop/components/format'
import {HOURS, Hour, Tile, TileActionId, TileId, TileMark, TileRemoval} from '@deslop/components/wall'

import {hoursSince} from './shared.ts'

import type {CookieSession} from '#sessions/contract.ts'
import {UNKNOWN_BROWSER, browserOf, deviceOf} from '#sessions/shared.ts'
import {isTailnetAddress} from '#tailnet/server.ts'

const BROWSERS = TileId.make('browsers')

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

// The browsers signed in share one tile, which opens to a tile for each, the newest sign-in first, so using one moves nothing. The one asking signs out from its account instead.
export function deviceTiles(
	rows: readonly {readonly current: boolean; readonly host: Option.Option<string>; readonly session: CookieSession}[],
	now: DateTime.Utc
) {
	const browsers = Array.map(rows, row => {
		const browser = browserOf(row.session.browser)
		const device = deviceOf(row.session.browser)
		const kind = Option.map(device, Struct.get('name'))
		// With where it runs, so two of the same browser read apart.
		const name = row.current
			? `This ${Option.getOrElse(kind, Function.constant('browser'))}`
			: pipe(
					row.host,
					Option.orElse(() => kind),
					Option.match({
						onNone: Function.constant(browser),
						onSome: found => (browser === UNKNOWN_BROWSER ? found : `${browser} on ${found}`)
					})
				)
		const at = Option.getOrElse(row.session.lastActivityAt, () => row.session.createdAt)
		const idle = hoursSince(at, now)
		return Tile.make({
			counted: Option.some({label: 'Used', peak: Option.none()}),
			...(row.current ? {figure: 'Now', words: ''} : sinceOf(at, now)),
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
			mark: Option.some(
				TileMark.cases.Symbol.make({
					symbol: Option.match(device, {onNone: Function.constant('globe'), onSome: Struct.get('symbol')})
				})
			),
			name,
			removal: Option.liftPredicate(
				TileRemoval.make({id: TileActionId.make('sign-out'), kind: 'signOut', question: `${SIGN_OUT.label} ${name}?`}),
				() => !row.current
			),
			within: Option.some(BROWSERS)
		})
	})
	const count = countFormat.format(rows.length)
	return Array.isArrayEmpty(browsers)
		? []
		: [
				Tile.make({
					brief: Option.some(count),
					facts: [],
					figure: count,
					health: 'fine',
					hours: [],
					id: BROWSERS,
					kind: Option.some('browsers'),
					mark: Option.some(TileMark.cases.Symbol.make({symbol: 'laptopcomputer'})),
					name: 'Browsers',
					words: nounOf(rows.length, 'browser', 'browsers')
				}),
				...browsers
			]
}
