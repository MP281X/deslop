import type {Native} from '@effect/ui-native'

import {Array, Number, Option, pipe} from 'effect'

import {
	font,
	foregroundStyle,
	frame,
	gaugeStyle,
	lineLimit,
	listRowBackground,
	listRowInsets
} from '@expo/ui/swift-ui/modifiers'

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {KEPT_ROW, systemRow} from '@deslop/components/native/expo-ui'
import {SECONDARY, bordered, section, system, text, titled, waitingRow} from '@deslop/components/native/grouped'
import type {PhoneHost} from '@deslop/components/native/grouped'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {loading, rangePicker, unavailable, withState} from '@deslop/components/native/navigation'
import {noteSplit} from '@deslop/components/native/note-split'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {NATIVE_STYLES} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {countFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {StashScreen} from '#app'

import {chartOf, mark} from './screen.ts'
import type {noteRow} from './screen.ts'

import {Thumbnail} from '#media/iphone.ts'

const CHART_HEIGHT = 150
// The legend's tags to a line.
const LEGEND_ROW = 3
// How the feed marks a rule a page added and one it rewrote.
const KIND_SYMBOLS = {added: 'plus.circle.fill', changed: 'pencil.circle.fill', removed: 'minus.circle.fill'} as const

// A note's row: its picture, title, and where and when it was saved; a tap opens the original post.
export function noteRows(
	h: PhoneHost,
	screen: StashScreen,
	scheme: Scheme,
	rows: readonly ReturnType<typeof noteRow>[]
) {
	return Array.map(rows, row =>
		systemRow(
			h,
			system,
			system
				.Stack<never>()
				.prop('spacing', 12)
				.children(
					Option.match(row.picture, {
						onNone: () => LogoTile<never>(system, {scheme, symbol: 'link', tint: palettes[scheme].secondary}),
						onSome: path =>
							Thumbnail(h, {
								key: `${row.id}:${path}`,
								props: {path},
								view: picture =>
									LogoTile<never>(system, {
										scheme,
										tint: palettes[scheme].secondary,
										...Option.match(Option.fromUndefinedOr(picture.source), {
											onNone: () => ({symbol: 'photo'}),
											onSome: source => ({source})
										})
									})
							})
					}),
					titled(row.title, row.line)
				),
			{active: false, item: {id: row.id, line: row.line, title: row.title}, select: screen.openNote},
			{inList: true}
		)
	)
}

// The page: the problem the shell puts in its place, else the home beside the open tag's page. The home has the range under its title, how much is read, what was saved stacked by tag, the saves that wait for Retry, then each day's new rules under their tags; a search lists the tags and notes it finds instead. Until the first read arrives, or when it failed or a search found nothing, the list shows one centred state over it instead of rows.
export function StashPhone(
	h: PhoneHost,
	screen: StashScreen,
	scheme: Scheme,
	detail: (page: NonNullable<StashScreen['detail']>) => Native.NoTextInput<never>
) {
	const ui = nativeComponents<never>({hue: hues.stash, scheme, system})
	return Option.getOrElse(shellProblem(h, ui, screen, Option.none()), () => {
		const state = Option.match(Option.fromUndefinedOr(screen.home.results), {
			onNone: () => {
				if (screen.failed) {
					return unavailable(
						system,
						'Couldn’t load Stash',
						Option.some({label: 'Retry', press: screen.retry}),
						'exclamationmark.triangle'
					)
				}
				if (screen.home.loading && Array.isReadonlyArrayEmpty(screen.home.notes)) return loading(system)
				return undefined
			},
			onSome: found => {
				if (found.failed) {
					return unavailable(
						system,
						'Couldn’t search notes',
						Option.some({label: 'Retry', press: screen.retry}),
						'exclamationmark.triangle'
					)
				}
				if (found.loading) return loading(system)
				if (Array.isReadonlyArrayEmpty(found.rows) && Array.isReadonlyArrayEmpty(found.tags)) {
					return unavailable(system, 'No notes match', Option.none(), 'magnifyingglass')
				}
				return undefined
			}
		})
		const chart = chartOf(
			screen.home.notes,
			screen.home.range,
			screen.now,
			index => systemColor(scheme, index),
			palettes[scheme].secondary
		)
		const read = `${Number.round(screen.home.read * 100, 0)}%`
		const rows = Option.match(Option.fromUndefinedOr(screen.home.results), {
			onNone: () =>
				state === undefined
					? [
							section(
								'range',
								'',
								system
									.Group<never>()
									.prop('modifiers', [
										listRowBackground('#00000000'),
										listRowInsets({bottom: 0, leading: 0, top: 0, trailing: 0}),
										KEPT_ROW
									])
									.children(
										rangePicker<never>(system, {
											choose: screen.toolbar.choose,
											ranges: TimeFrame.literals,
											selected: screen.home.range
										})
									)
							),
							// The share of notes read whole, as a ring with an empty centre beside its number and what it counts, as Fitness draws its rings.
							section(
								'reading',
								'',
								system
									.Stack<never>()
									.key('read')
									.prop('spacing', 16)
									.prop('modifiers', [KEPT_ROW])
									.children(
										system
											.Gauge<never>()
											.prop('value', screen.home.read)
											.prop('modifiers', [gaugeStyle('circularCapacity')]),
										titled(
											`Read ${read}`,
											Array.join(
												[
													`${countFormat.format(Array.length(Array.filter(screen.home.notes, note => note.read)))} of ${countFormat.format(screen.home.notes.length)} notes`,
													...pipe(
														[screen.home.reading],
														Array.filter(count => count > 0),
														Array.map(count => `${countFormat.format(count)} reading`)
													)
												],
												' · '
											)
										)
									)
							),
							// Kept across ranges, so a new range redraws the bars in place.
							section('saved', `Saved · ${screen.home.range}`, [
								BoardState(h, {
									key: 'chart',
									props: {first: 0, span: Option.some(screen.home.range)},
									view: board =>
										system
											.Column<never>()
											.prop('modifiers', [frame({height: CHART_HEIGHT}), KEPT_ROW])
											.children(
												MirrorChart<never>(
													{
														down: [],
														empty: `Nothing saved in the last ${screen.home.range}`,
														readouts: chart.readouts,
														slots: chart.slots,
														span: screen.home.range,
														ticks: chart.ticks,
														up: chart.up,
														whole: true
													},
													board.pick
												)
											)
								}),
								// The colours, named from the busiest tag down.
								!Array.isReadonlyArrayEmpty(chart.legend) &&
									system
										.Column<never>()
										.key('legend')
										.prop('alignment', 'leading')
										.prop('modifiers', [KEPT_ROW])
										.prop('spacing', 4)
										.children(
											pipe(
												chart.legend,
												Array.chunksOf(LEGEND_ROW),
												Array.map(line =>
													system
														.Stack<never>()
														.key(
															pipe(
																line,
																Array.map(entry => entry.key),
																Array.join('|')
															)
														)
														.prop('spacing', 10)
														.children(
															Array.map(line, entry =>
																system
																	.Stack<never>()
																	.key(entry.key)
																	.prop('spacing', 4)
																	.children(
																		system
																			.Image<never>()
																			.prop('systemName', 'circle.fill')
																			.prop('modifiers', [font({size: 7}), foregroundStyle(entry.color)]),
																		text(entry.tag, [font({textStyle: 'caption'}), SECONDARY, lineLimit(1)])
																	)
															)
														)
												)
											)
										)
							]),
							screen.stale &&
								section(
									'stale',
									'',
									waitingRow(
										'stale',
										'Couldn’t refresh Stash',
										'',
										Option.some(screen.retry(bordered('Retry'), 'buttonPress'))
									)
								),
							// Shares Stash refused were never saved; saved links whose read failed are saved and unread.
							...pipe(
								screen.home.refused,
								Array.map(share =>
									waitingRow(
										share.id,
										share.text,
										share.message,
										Option.some(screen.retryShare(bordered('Retry'), 'buttonPress', share.id))
									)
								),
								Array.match({onEmpty: Array.empty, onNonEmpty: waiting => [section('refused', 'Not saved', waiting)]})
							),
							...pipe(
								screen.home.failed,
								Array.map(note =>
									waitingRow(
										note.id,
										note.title,
										note.line,
										Option.some(screen.retryNote(bordered('Retry'), 'buttonPress', note.id))
									)
								),
								Array.match({onEmpty: Array.empty, onNonEmpty: waiting => [section('failed', 'Not read', waiting)]})
							),
							...Array.match(screen.home.feed, {
								onEmpty: () => [
									section(
										'quiet',
										'Rules',
										text(`No new rules in the last ${screen.home.range}`, [SECONDARY, KEPT_ROW]).key('quiet')
									)
								],
								onNonEmpty: days =>
									Array.map(days, day =>
										section(
											day.key,
											day.title,
											Array.map(day.rows, row =>
												systemRow(
													h,
													system,
													system
														.Stack<never>()
														.prop('spacing', 12)
														.children(
															system
																.Image<never>()
																.prop('systemName', KIND_SYMBOLS[row.kind])
																.prop('modifiers', [font({textStyle: 'title3'}), SECONDARY]),
															titled(row.rule, row.tag, 3)
														),
													{
														active: false,
														item: {id: row.key, line: row.tag, title: row.text},
														select: (el, event) => screen.openTag(el, event, row.tag, row.focus)
													},
													{inList: true}
												)
											)
										)
									)
							})
						]
					: Array.empty(),
			onSome: found => [
				// The pages of the tags the search names come before the notes it finds.
				!Array.isReadonlyArrayEmpty(found.tags) &&
					section(
						'tags',
						'Tags',
						Array.map(found.tags, match =>
							systemRow(
								h,
								system,
								system
									.Stack<never>()
									.prop('spacing', 12)
									.children(
										LogoTile<never>(system, {scheme, symbol: 'number', tint: palettes[scheme].secondary}),
										titled(match.tag, match.line)
									),
								{
									active: false,
									item: {id: `tag:${match.tag}`, line: match.line, title: match.tag},
									select: (el, event) => screen.openTag(el, event, match.tag)
								},
								{inList: true}
							)
						)
					),
				!Array.isReadonlyArrayEmpty(found.rows) && section('notes', 'Notes', noteRows(h, screen, scheme, found.rows))
			]
		})
		const pane = NativeField(h, {
			key: 'search-field',
			view: field =>
				noteSplit(
					h,
					system,
					{...screen.selection, id: Option.fromUndefinedOr(screen.selection.id)},
					listPane =>
						withState(
							system,
							pulledList(h, system, {
								children: rows,
								key: 'home',
								modifiers: field.modifiers('Stash', 'Search notes', listPane.openDirectory, screen.searchText),
								press: screen.pull,
								pulling: screen.pulling,
								search: {field, input: screen.searchInput, value: screen.searchText},
								selection: []
							}),
							Option.fromUndefinedOr(state)
						),
					// Until the feed or the notes name a tag, the open Duo's second pane waits on them.
					Option.match(Option.fromUndefinedOr(screen.detail), {
						onNone: () => {
							if (screen.failed) {
								return unavailable(
									system,
									'Couldn’t load rules',
									Option.some({label: 'Retry', press: screen.retry}),
									'exclamationmark.triangle'
								)
							}
							if (screen.home.feedLoading || screen.home.loading) return loading(system)
							return unavailable(system, 'No rules yet', Option.none(), 'text.book.closed')
						},
						onSome: detail
					}),
					{accent: systemColor(scheme, 3), detailTitle: screen.detail?.tag, duoArtwork: mark, list: screen.toolbar}
				)
		})
		return h.view
			.style(NATIVE_STYLES[scheme].frame)
			.children(pane, ...Option.toArray(accountNotice(h, ui, screen.accountSignOut.problem)), updateBar(h, system))
	})
}
