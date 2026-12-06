import type {Native} from '@effect/ui-native'

import {Array, Function, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}

import {updateBar} from '@deslop/components/native'
import {nativeComponents} from '@deslop/components/native/components'
import {expoUi, neutralTint, systemRow} from '@deslop/components/native/expo-ui'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {noteSplit, unavailable} from '@deslop/components/native/navigation'
import {RANGE_GLYPHS} from '@deslop/components/native/rail'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {nativeStyles} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {StashScreen} from '#app'

import {chartOf, mark} from './screen.ts'
import type {noteRow} from './screen.ts'

import {Thumbnail} from '#media/iphone.ts'
import type {TagPage} from '#rules/screen.ts'

const SECONDARY = {$type: 'foregroundStyle', style: {hierarchical: 'secondary', type: 'hierarchical'}}
const CHART_HEIGHT = 150
// The legend's tags to a line.
const LEGEND_ROW = 3
// How the feed marks a rule a page added and one it rewrote.
const KIND_MARKS = {added: '+', changed: '~', removed: '−'} as const
// The rail's slider runs from the longest range at the top to the shortest.
const STOPS = Array.reverse(TimeFrame.literals)

export const system = expoUi(expoUiPackage.version)
export type PhoneHost = Native.H<never>

// A titled section of the list; its rows go in the section's content slot.
export function section(key: string, title: string, rows: Native.NoTextInput<never>) {
	return system
		.Section<never>()
		.key(key)
		.prop('title', title)
		.children(system.Slot<never>().prop('name', 'content').children(rows))
}

function text(value: string, modifiers: readonly object[] = []) {
	return system
		.Text<never>()
		.prop('text', value)
		.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxWidth: 10_000}, ...modifiers])
}

function retryButton() {
	return system
		.Button<never>()
		.prop('label', 'Retry')
		.prop('modifiers', [{$type: 'buttonStyle', style: 'bordered'}, neutralTint])
}

// A save that waits for the person, with its Retry.
function waitingRow(key: string, title: string, line: string, retry: ReturnType<typeof retryButton>) {
	return system
		.Stack<never>()
		.key(key)
		.prop('spacing', 8)
		.children(
			system
				.Column<never>()
				.prop('alignment', 'leading')
				.children(
					text(title, [
						{$type: 'font', size: 15},
						{$type: 'lineLimit', limit: 2}
					]),
					text(line, [{$type: 'font', size: 12}, SECONDARY])
				),
			retry
		)
}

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
					system
						.Column<never>()
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.children(
							text(row.title, [
								{$type: 'font', size: 15},
								{$type: 'lineLimit', limit: 2}
							]),
							text(row.line, [{$type: 'font', size: 12}, SECONDARY, {$type: 'lineLimit', limit: 1}])
						)
				),
			{active: false, item: {id: row.id, line: row.line, title: row.title}, select: screen.openNote},
			true
		)
	)
}

// The page: the problem the shell puts in its place, else the home beside the open tag's page, with the rail. The home lists what was saved over the range stacked by tag, the saves that wait for Retry, then each day's new rules under their tags; a search lists the notes it finds instead.
export function StashPhone(
	h: PhoneHost,
	screen: StashScreen,
	scheme: Scheme,
	detail: (page: TagPage) => Native.NoTextInput<never>
) {
	const ui = nativeComponents<never>({hue: hues.stash, scheme, system})
	const problem = shellProblem(h, ui, screen)
	if (problem !== undefined) return problem
	const notices = [
		screen.problem !== undefined && text(screen.problem, [{$type: 'font', size: 13}, SECONDARY]).key('problem'),
		screen.stale &&
			system
				.Stack<never>()
				.key('stale')
				.children(
					text('Couldn’t refresh Stash', [{$type: 'font', size: 13}, SECONDARY]),
					screen.retry(retryButton(), 'buttonPress')
				)
	]
	const chart = chartOf(
		screen.home.notes,
		screen.home.range,
		screen.now,
		index => systemColor(scheme, index),
		palettes[scheme].secondary
	)
	const home = Option.match(Option.fromUndefinedOr(screen.home.results), {
		onNone: () => {
			if (screen.failed) return [unavailable(system, 'Couldn’t load Stash', 'Retry', screen.retry).key('failed')]
			if (screen.home.loading && Array.isReadonlyArrayEmpty(screen.home.notes)) {
				return [system.Progress<never>().key('loading')]
			}
			return [
				...notices,
				// Shares Stash refused were never saved; saved links whose read failed are saved and unread.
				...pipe(
					screen.home.refused,
					Array.map(share =>
						waitingRow(share.id, share.text, share.message, screen.retryShare(retryButton(), 'buttonPress', share.id))
					),
					Array.match({onEmpty: Array.empty, onNonEmpty: rows => [section('refused', 'Not saved', rows)]})
				),
				...pipe(
					screen.home.failed,
					Array.map(note =>
						waitingRow(note.id, note.title, note.line, screen.retryNote(retryButton(), 'buttonPress', note.id))
					),
					Array.match({onEmpty: Array.empty, onNonEmpty: rows => [section('failed', 'Not read', rows)]})
				),
				BoardState(h, {
					key: `chart:${screen.home.range}`,
					props: {first: 0},
					view: state =>
						system
							.Column<never>()
							.prop('modifiers', [
								{$type: 'frame', height: CHART_HEIGHT},
								{$type: 'listRowSeparator', visibility: 'hidden'}
							])
							.children(
								MirrorChart<never>(
									{
										down: [],
										readouts: chart.readouts,
										slots: chart.slots,
										ticks: chart.ticks,
										up: chart.up,
										whole: true
									},
									state.pick
								)
							)
				}),
				// The colours, named from the busiest tag down.
				!Array.isReadonlyArrayEmpty(chart.legend) &&
					system
						.Column<never>()
						.key('legend')
						.prop('alignment', 'leading')
						.prop('spacing', 2)
						.prop('modifiers', [{$type: 'listRowSeparator', visibility: 'hidden'}])
						.children(
							pipe(
								chart.legend,
								Array.chunksOf(LEGEND_ROW),
								Array.map(row =>
									system
										.Stack<never>()
										.key(
											pipe(
												row,
												Array.map(entry => entry.key),
												Array.join('|')
											)
										)
										.prop('spacing', 10)
										.children(
											Array.map(row, entry =>
												system
													.Stack<never>()
													.key(entry.key)
													.prop('spacing', 4)
													.children(
														system
															.Image<never>()
															.prop('systemName', 'circle.fill')
															.prop('modifiers', [
																{$type: 'font', size: 7},
																{$type: 'foregroundStyle', style: {color: entry.color, type: 'color'}}
															]),
														system
															.Text<never>()
															.prop('text', entry.tag)
															.prop('modifiers', [
																{$type: 'font', textStyle: 'caption'},
																SECONDARY,
																{$type: 'lineLimit', limit: 1}
															])
													)
											)
										)
								)
							)
						),
				Array.isReadonlyArrayEmpty(screen.home.feed) &&
					text(`No new rules in the last ${screen.home.range}`, [{$type: 'font', size: 13}, SECONDARY]).key('quiet'),
				...Array.map(screen.home.feed, day =>
					section(
						day.key,
						day.title,
						Array.map(day.rows, row =>
							systemRow(
								h,
								system,
								text(`${KIND_MARKS[row.kind]} ${row.text}`, [{$type: 'font', size: 14}]),
								{
									active: false,
									item: {id: row.key, line: '', title: row.text},
									select: (el, event) => screen.openTag(el, event, row.tag)
								},
								true
							)
						)
					)
				)
			]
		},
		onSome: results => [
			...notices,
			// The pages of the tags the search names come before the notes it finds.
			...Array.map(results.tags, match =>
				systemRow(
					h,
					system,
					system
						.Stack<never>()
						.prop('spacing', 12)
						.children(
							LogoTile<never>(system, {scheme, symbol: 'note.text', tint: palettes[scheme].secondary}),
							system
								.Column<never>()
								.prop('alignment', 'leading')
								.prop('spacing', 2)
								.children(
									text(`#${match.tag}`, [{$type: 'font', size: 15}]),
									text(match.line, [{$type: 'font', size: 12}, SECONDARY])
								)
						),
					{
						active: false,
						item: {id: `tag:${match.tag}`, line: match.line, title: match.tag},
						select: (el, event) => screen.openTag(el, event, match.tag)
					},
					true
				)
			),
			results.failed && unavailable(system, 'Couldn’t search notes', 'Retry', screen.retry).key('failed'),
			results.loading && system.Progress<never>().key('searching'),
			!results.loading &&
				!results.failed &&
				Array.isReadonlyArrayEmpty(results.rows) &&
				Array.isReadonlyArrayEmpty(results.tags) &&
				text('No notes match', [{$type: 'font', size: 13}, SECONDARY]).key('none'),
			...noteRows(h, screen, scheme, results.rows)
		]
	})
	const pane = NativeField(h, {
		key: 'search-field',
		view: field =>
			h.view.style({flex: 1}).children(
				noteSplit(
					h,
					system,
					screen.selection,
					(openDirectory: boolean) =>
						pulledList(h, system, {
							children: home,
							key: 'home',
							modifiers: field.modifiers('Stash', 'Search notes', openDirectory),
							press: screen.pull,
							pulling: screen.pulling,
							search: {field, input: screen.searchInput, value: screen.searchText},
							selection: []
						}),
					Option.match(Option.fromUndefinedOr(screen.tag), {
						onNone: () => text('Choose a rule to open its tag', [SECONDARY]),
						onSome: detail
					}),
					{
						accent: systemColor(scheme, 3),
						duoArtwork: mark,
						list: screen.toolbar,
						// The mark leads home, the slider sets the range, and the ring fills as Stash reads the old notes again.
						rail: {
							choose: screen.toolbar.choose,
							icon: {id: 'home', label: 'Stash home', source: mark},
							rings: [{fill: screen.home.read, symbol: 'book'}],
							selected: pipe(
								STOPS,
								Array.findFirstIndex(range => range === screen.home.range),
								Option.getOrElse(Function.constant(-1))
							),
							stops: Array.map(STOPS, range => ({glyph: RANGE_GLYPHS[range], label: range}))
						}
					}
				)
			)
	})
	return h.view
		.style(nativeStyles(scheme).frame)
		.children(pane, accountNotice(h, ui, screen.accountSignOut.problem), updateBar(h, system))
}
