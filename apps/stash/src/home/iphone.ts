import type {Native} from '@effect/ui-native'

import {Array, Boolean, Number, Option, pipe} from 'effect'

import expoUiPackage from '@expo/ui/package.json' with {type: 'json'}
import {
	buttonStyle,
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
import {expoUi, neutralTint, systemRow} from '@deslop/components/native/expo-ui'
import {BoardState, MirrorChart} from '@deslop/components/native/mirror'
import {failed, loading, noteSplit, rangePicker, unavailable, withState} from '@deslop/components/native/navigation'
import {pulledList} from '@deslop/components/native/refresh'
import {NativeField} from '@deslop/components/native/search-binding'
import {nativeStyles} from '@deslop/components/native/theme'
import {LogoTile} from '@deslop/components/native/tile'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues, palettes} from '@deslop/components/styles'
import type {Scheme} from '@deslop/components/styles'
import {systemColor} from '@deslop/components/system-colors'
import {countOf} from '@deslop/runtime/shared/format'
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

export const SECONDARY = foregroundStyle({style: 'secondary', type: 'hierarchical'})

export const system = expoUi(expoUiPackage.version)
export type PhoneHost = Native.H<never>

// A titled section of the grouped list; its rows go in the section's content slot.
export function section(key: string, title: string, rows: Native.NoTextInput<never>) {
	return system
		.Section<never>()
		.key(key)
		.prop('title', title)
		.children(system.Slot<never>().prop('name', 'content').children(rows))
}

export function text(value: string, modifiers: readonly object[] = []) {
	return system.Text<never>().prop('text', value).prop('modifiers', modifiers)
}

// A title over its secondary line, leading in the row.
function titled(title: string, line: string, lines = 2) {
	return system
		.Column<never>()
		.prop('alignment', 'leading')
		.prop('spacing', 2)
		.prop('modifiers', [frame({alignment: 'leading', maxWidth: Infinity})])
		.children(
			text(title, [font({textStyle: 'body'}), lineLimit(lines)]),
			line !== '' && text(line, [font({textStyle: 'footnote'}), SECONDARY, lineLimit(1)])
		)
}

function retryButton() {
	return system
		.Button<never>()
		.prop('label', 'Retry')
		.prop('modifiers', [buttonStyle('bordered'), neutralTint])
}

// A save that waits for the person, with its Retry.
function waitingRow(key: string, title: string, line: string, retry: ReturnType<typeof retryButton>) {
	return system.Stack<never>().key(key).prop('spacing', 12).children(titled(title, line), retry)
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
					titled(row.title, row.line)
				),
			{active: false, item: {id: row.id, line: row.line, title: row.title}, select: screen.openNote},
			true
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
	const problem = shellProblem(h, ui, screen)
	if (problem !== undefined) return problem
	const state = Option.match(Option.fromUndefinedOr(screen.home.results), {
		onNone: () => {
			if (screen.failed) return failed(system, 'Couldn’t load Stash', screen.retry)
			if (screen.home.loading && Array.isReadonlyArrayEmpty(screen.home.notes)) return loading(system)
			return undefined
		},
		onSome: found => {
			if (found.failed) return failed(system, 'Couldn’t search notes', screen.retry)
			if (found.loading) return loading(system)
			if (Array.isReadonlyArrayEmpty(found.rows) && Array.isReadonlyArrayEmpty(found.tags)) {
				return unavailable(system, 'No notes match', undefined, undefined, 'magnifyingglass')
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
			Boolean.match(state === undefined, {
				onFalse: Array.empty,
				onTrue: () => [
					section(
						'range',
						'',
						system
							.Group<never>()
							.prop('modifiers', [
								listRowBackground('#00000000'),
								listRowInsets({bottom: 0, leading: 0, top: 0, trailing: 0})
							])
							.children(
								rangePicker<never>(system, {
									choose: screen.toolbar.choose,
									ranges: TimeFrame.literals,
									selected: screen.home.range
								})
							)
					),
					// The share of notes read whole, as a ring with its number beside what it counts.
					section(
						'reading',
						'',
						system
							.Stack<never>()
							.key('read')
							.prop('spacing', 16)
							.children(
								system
									.Gauge<never>()
									.prop('value', screen.home.read)
									.prop('modifiers', [gaugeStyle('circularCapacity')])
									.children(system.Slot<never>().prop('name', 'currentValue').children(text(read))),
								titled(
									`Read ${read}`,
									Array.join(
										[
											`${countOf(Array.length(Array.filter(screen.home.notes, note => note.read)))} of ${countOf(screen.home.notes.length)} notes`,
											...pipe(
												[screen.home.reading],
												Array.filter(count => count > 0),
												Array.map(count => `${countOf(count)} reading`)
											)
										],
										' · '
									)
								)
							)
					),
					section(`saved:${screen.home.range}`, `Saved · ${screen.home.range}`, [
						BoardState(h, {
							key: `chart:${screen.home.range}`,
							props: {first: 0},
							view: board =>
								system
									.Column<never>()
									.prop('modifiers', [frame({height: CHART_HEIGHT})])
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
							waitingRow('stale', 'Couldn’t refresh Stash', '', screen.retry(retryButton(), 'buttonPress'))
						),
					// Shares Stash refused were never saved; saved links whose read failed are saved and unread.
					...pipe(
						screen.home.refused,
						Array.map(share =>
							waitingRow(share.id, share.text, share.message, screen.retryShare(retryButton(), 'buttonPress', share.id))
						),
						Array.match({onEmpty: Array.empty, onNonEmpty: waiting => [section('refused', 'Not saved', waiting)]})
					),
					...pipe(
						screen.home.failed,
						Array.map(note =>
							waitingRow(note.id, note.title, note.line, screen.retryNote(retryButton(), 'buttonPress', note.id))
						),
						Array.match({onEmpty: Array.empty, onNonEmpty: waiting => [section('failed', 'Not read', waiting)]})
					),
					...Array.match(screen.home.feed, {
						onEmpty: () => [
							section('quiet', 'Rules', text(`No new rules in the last ${screen.home.range}`, [SECONDARY]).key('quiet'))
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
												select: (el, event) => screen.openTag(el, event, row.tag)
											},
											true
										)
									)
								)
							)
					})
				]
			}),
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
							true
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
				screen.selection,
				(openDirectory: boolean) =>
					withState(
						system,
						pulledList(h, system, {
							children: rows,
							key: 'home',
							modifiers: field.modifiers('Stash', 'Search notes', openDirectory),
							press: screen.pull,
							pulling: screen.pulling,
							search: {field, input: screen.searchInput, value: screen.searchText},
							selection: []
						}),
						state
					),
				// Until the feed or the notes name a tag, the open Duo's second pane waits on them.
				Option.match(Option.fromUndefinedOr(screen.detail), {
					onNone: () => {
						if (screen.failed) return failed(system, 'Couldn’t load rules', screen.retry)
						if (screen.home.feedLoading || screen.home.loading) return loading(system)
						return unavailable(system, 'No rules yet', undefined, undefined, 'text.book.closed')
					},
					onSome: detail
				}),
				{accent: systemColor(scheme, 3), detailTitle: screen.detail?.title, duoArtwork: mark, list: screen.toolbar}
			)
	})
	return h.view
		.style(nativeStyles(scheme).frame)
		.children(pane, accountNotice(h, ui, screen.accountSignOut.problem), updateBar(h, system))
}
