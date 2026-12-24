import {Array, Number, Option, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {countFormat, nounOf} from '@deslop/components/format'
import {Tile, TileAction, TileActionId, TileMark, TileRemoval} from '@deslop/components/wall'

import {hoursOf, hoursSince, isToday, peakOf, spendText} from './shared.ts'

import {UseSum} from '#ai-metering/contract.ts'
import type {AiHour} from '#ai-metering/contract.ts'
import {keyTile, providerKeys} from '#ai-proxy/contract.ts'
import type {AiKeyEntry} from '#ai-proxy/contract.ts'

export const PASTE = TileActionId.make('paste')

const paste = Option.some(TileAction.make({id: PASTE, label: 'Paste', paste: true}))

// A tile for each provider, saved or not, under its company's logo.
export function keyTiles(keys: readonly AiKeyEntry[], calls: readonly AiHour[], now: DateTime.Utc) {
	return Array.map(providerKeys(keys), row => {
		const made = Array.filter(calls, call => Option.contains(call.provider, row.provider))
		// The hour its provider started refusing it in.
		const refusing = Option.flatMap(row.key, Struct.get('refusedSince'))
		const shared = {
			action: paste,
			counted: Option.some({
				label: 'Calls',
				peak: peakOf(made, Struct.get('calls'), hour =>
					countFormat.format(Number.sumAll(Array.map(hour, Struct.get('calls'))))
				)
			}),
			hours: hoursOf(made, Struct.get('calls'), hour =>
				Option.exists(refusing, since => hour.ago <= hoursSince(since, now)) ? 'broken' : 'fine'
			),
			id: keyTile(row.provider),
			mark: Option.some(TileMark.cases.Brand.make({brand: row.provider})),
			name: row.name
		}
		return Option.match(row.key, {
			onNone: () =>
				Tile.make({
					...shared,
					brief: Option.some('Not saved'),
					dimmed: true,
					facts: [],
					figure: '0',
					health: 'fine',
					words: 'keys saved'
				}),
			onSome: found => {
				const today = Number.sumAll(pipe(made, Array.filter(isToday), Array.map(Struct.get('calls'))))
				const kept = {
					...shared,
					facts: [
						{label: 'Key', value: String.isEmpty(found.last4) ? '••••' : `•••• ${found.last4}`},
						...(row.state === 'Accepted' ? [{label: 'Last call', value: 'Accepted'}] : []),
						{label: '30 days', value: spendText(UseSum.combineAll(made))}
					],
					// It names the key, so it never deletes one saved in its place.
					removal: Option.some(
						TileRemoval.make({
							id: TileActionId.make(found.id),
							kind: 'delete',
							question: `Delete the ${shared.name} key?`
						})
					)
				}
				return row.state === 'Refused'
					? Tile.make({
							...kept,
							cause: Option.some(`${shared.name} no longer takes this key. Paste a new one.`),
							figure: countFormat.format(found.refusedCalls),
							health: 'broken',
							words: `${nounOf(found.refusedCalls, 'call', 'calls')} refused`
						})
					: Tile.make({
							...kept,
							brief: Option.some(`${countFormat.format(today)} ${nounOf(today, 'call', 'calls')}`),
							figure: countFormat.format(today),
							health: 'fine',
							words: `${nounOf(today, 'call', 'calls')} today`
						})
			}
		})
	})
}
