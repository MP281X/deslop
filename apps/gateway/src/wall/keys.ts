import {Array, Number, Option, Schema, String, Struct, pipe} from 'effect'
import type {DateTime} from 'effect'

import {countFormat, countOf, nounOf} from '@deslop/components/format'
import {Tile, TileActionId, TileMark, TileRemoval} from '@deslop/components/wall'
import {AccountRefusal} from '@deslop/runtime/shared/ai'

import {appFace} from './apps.ts'
import {byApp, dayOf, hoursSince, inLastDay, monthOf, partsOf} from './shared.ts'

import type {AiHour} from '#ai-metering/contract.ts'
import {REFUSALS, keyTile, providerKeys} from '#ai-proxy/contract.ts'
import type {AiKeyEntry} from '#ai-proxy/contract.ts'

// A tile for each provider, saved or not, under its company's logo.
export function keyTiles(keys: readonly AiKeyEntry[], calls: readonly AiHour[], now: DateTime.Utc) {
	return Array.map(providerKeys(keys), row => {
		const made = Array.filter(
			calls,
			call =>
				Option.contains(call.provider, row.provider) &&
				Option.exists(row.key, key => Option.contains(call.keyId, key.keyId))
		)
		// The hour its provider started refusing it in.
		const refusing = Option.flatMap(row.key, Struct.get('refusedSince'))
		const shared = {
			...dayOf(made, {
				amount: Struct.get('calls'),
				health: hour => (Option.exists(refusing, since => hour.ago <= hoursSince(since, now)) ? 'broken' : 'fine'),
				label: 'Calls',
				now,
				text: hour => countOf(Number.sumAll(Array.map(hour, Struct.get('calls'))), 'call', 'calls')
			}),
			id: keyTile(row.provider),
			kind: Option.some('key'),
			mark: Option.some(TileMark.cases.Brand.make({brand: row.provider})),
			name: row.name,
			takes: true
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
				const parts = partsOf(byApp(made), app => appFace(app.name))
				const dayCalls = Number.sumAll(pipe(made, Array.filter(inLastDay), Array.map(Struct.get('calls'))))
				const kept = {
					...shared,
					facts: [
						{label: 'Key', value: String.isEmpty(found.last4) ? '••••' : `•••• ${found.last4}`},
						...(row.state === 'Accepted' ? [{label: 'Last call', value: 'Accepted'}] : [])
					],
					measures: [monthOf(made, now)],
					// It names the key, so it never deletes one saved in its place.
					removal: Option.some(
						TileRemoval.make({
							id: TileActionId.make(found.keyId),
							kind: 'delete',
							question: `Delete the ${shared.name} key?`
						})
					)
				}
				return pipe(
					found.lastStatus,
					Option.filter(Schema.is(AccountRefusal)),
					Option.match({
						onNone: () =>
							Tile.make({
								...kept,
								brief: Option.some(countOf(dayCalls, 'call', 'calls')),
								figure: countFormat.format(dayCalls),
								health: 'fine',
								// Not on a refused one, whose Paste stays in sight.
								parts,
								shared: Array.isReadonlyArrayNonEmpty(parts),
								words: `${nounOf(dayCalls, 'call', 'calls')} · 24h`
							}),
						onSome: status =>
							Tile.make({
								...kept,
								cause: Option.some(REFUSALS[status].cause(shared.name)),
								figure: countFormat.format(found.refusedCalls),
								health: 'broken',
								words: `${nounOf(found.refusedCalls, 'call', 'calls')} ${REFUSALS[status].refused}`
							})
					})
				)
			}
		})
	})
}
