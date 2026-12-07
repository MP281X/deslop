import {Array, Function, Option, String} from 'effect'

import {listRowBackground} from '@expo/ui/swift-ui/modifiers'

import type {SFSymbol} from '@deslop/components/model'
import {system} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState} from '@deslop/components/native/mirror'
import {chartCell, list, rangeRow, row, section} from '@deslop/components/native/pane'
import {LogoTile} from '@deslop/components/native/tile'
import {palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {StashScreen} from '#app'

import {chartOf, organizingOf, tagRowId, tagRows} from '#home/screen.ts'
import {noteLink} from '#rules/iphone.ts'

function mark(scheme: Scheme, symbol: SFSymbol, tint: string) {
	return LogoTile<never>(system, {scheme, symbol, tint})
}

// The home: what needs him, the range, the chart of what was saved over it, then the notes being read and the tags the saves carry, each with its saves.
export function saved(h: PhoneHost, screen: StashScreen, scheme: Scheme) {
	const hue = palettes[scheme].accent.stash
	const error = palettes[scheme].error
	const quiet = palettes[scheme].secondary
	const range = screen.home.range
	const chart = chartOf(screen.home.notes, range, screen.now, Function.constant(hue), hue)
	const answer = [
		...Option.toArray(
			Option.map(screen.actionProblem, problem =>
				row<never>(system, {
					color: error,
					id: 'problem',
					mark: mark(scheme, 'exclamationmark.triangle', error),
					name: problem
				})
			)
		),
		// Shares Stash has not taken yet; they are sent again by themselves.
		...Array.map(screen.home.refused, share =>
			row<never>(system, {
				color: error,
				id: `share:${share.id}`,
				mark: mark(scheme, 'square.and.arrow.up', error),
				name: share.text
			})
		),
		...Array.map(screen.home.failed, note =>
			row<never>(system, {color: error, id: `note:${note.id}`, mark: mark(scheme, 'link', error), name: note.title})
		)
	]
	const reading = Array.map(organizingOf(screen.home.notes), note =>
		row<never>(system, {
			action: system.Progress<never>(),
			id: `note:${note.id}`,
			mark: mark(scheme, 'link', quiet),
			name: note.title
		})
	)
	return BoardState(h, {
		key: 'board',
		props: {first: 0, span: Option.some(range)},
		view: state => {
			// The slot a finger is on, else the whole range: every number follows it.
			const slot = Option.fromUndefinedOr(state.slot)
			const tags = Array.map(tagRows(chart.saves, slot), found =>
				row<never>(system, {
					id: tagRowId(found.tag),
					mark: mark(scheme, 'number', quiet),
					name: found.tag,
					value: found.count === 0 ? '—' : countFormat.format(found.count)
				})
			)
			return list<never>(system, {
				key: 'home',
				// A search lists the tags it names, then the notes it finds, in place of the home; the list stays, so its field keeps the keyboard.
				rows: Option.match(screen.home.results, {
					onNone: () => [
						Array.isReadonlyArrayNonEmpty(answer) && section<never>(system, 'answer', '', answer),
						rangeRow<never>(system, {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: range}),
						chartCell<never>(system, {
							chart: {
								down: [],
								empty: 'Nothing saved',
								readouts: chart.readouts,
								slots: chart.slots,
								span: range,
								ticks: chart.ticks,
								up: chart.up
							},
							pick: state.pick,
							total: Option.some({
								unit: 'saved',
								value: compactCountFormat.format(
									Option.match(slot, {onNone: () => chart.saved, onSome: at => chart.totals[at] ?? 0})
								)
							})
						}),
						(Array.isReadonlyArrayNonEmpty(reading) || Array.isReadonlyArrayNonEmpty(tags)) &&
							section<never>(system, 'tags', '', [...reading, ...tags])
					],
					onSome: found => {
						const named = Array.map(found.tags, match =>
							row<never>(system, {
								id: tagRowId(match.tag),
								mark: mark(scheme, 'number', quiet),
								name: match.tag,
								value: match.line
							})
						)
						const notes = Array.map(found.rows, note => noteLink(screen, scheme, note, `note:${note.id}`))
						return [
							Array.isReadonlyArrayNonEmpty(named) && section<never>(system, 'named', 'Tags', named),
							Array.isReadonlyArrayNonEmpty(notes) && section<never>(system, 'notes', 'Notes', notes),
							!found.loading &&
								Array.isReadonlyArrayEmpty(named) &&
								Array.isReadonlyArrayEmpty(notes) &&
								system
									.Unavailable<never>()
									.key('none')
									.prop('title', `No Results for “${String.trim(screen.searchText)}”`)
									.prop('systemImage', 'magnifyingglass')
									.prop('modifiers', [listRowBackground('#00000000')])
						]
					}
				}),
				search: {host: h, input: screen.searchInput, prompt: 'Search Notes', query: screen.searchText},
				selection: {id: screen.selection.id, select: screen.chosen}
			})
		}
	})
}
