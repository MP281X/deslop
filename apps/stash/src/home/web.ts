import {Array, Function, Option, String} from 'effect'

import {accountNotice, shellProblem} from '@deslop/components/shell'
import {hues} from '@deslop/components/styles'
import {webComponents} from '@deslop/components/web/components'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import {BoardState} from '@deslop/components/web/mirror'
import type {WebHost} from '@deslop/components/web/page'
import {
	chartCell,
	headerActions,
	list,
	rangeControl,
	row,
	rowAction,
	section,
	splitPane
} from '@deslop/components/web/split'
import type {RowMark} from '@deslop/components/web/split'
import {LogoTile} from '@deslop/components/web/tile'
import {compactCountFormat, countFormat} from '@deslop/runtime/shared/format'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {chartOf, organizingOf, tagRows} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import {detail, noteRows} from '#rules/web.ts'

const HUE = 'var(--design-accent-stash)'
const ERROR = 'var(--design-error)'
const QUIET = 'var(--design-secondary)'

const components = webComponents<never>({hue: hues.stash})

// Where a tag's row leads, and whether it is the page the detail shows.
function opening(screen: StashScreen, tag: TagName) {
	const mark: RowMark = Option.isSome(screen.selection.id) ? 'chosen' : 'shown'
	return {
		active: Option.exists(screen.detail, shown => shown.tag === tag) ? mark : undefined,
		link: {
			href: StashRoute.Tag.href({params: {tag}, search: {range: Option.some(screen.home.range)}}),
			open: (link: ReturnType<typeof RowLink<never>>) => screen.openTag(link, ROW_OPEN, tag)
		}
	}
}

// A search shows the tags it names, then the notes it finds, in place of the home.
function found(h: WebHost, screen: StashScreen, results: Option.Option.Value<StashScreen['home']['results']>) {
	const tags = Array.map(results.tags, match =>
		row(h, {
			...opening(screen, match.tag),
			id: `tag:${match.tag}`,
			mark: LogoTile(h, {symbol: 'note.text', tint: QUIET}),
			name: match.tag,
			value: match.line
		})
	)
	const notes = noteRows(h, screen, 'note', results.rows)
	return list(h, {
		key: 'found',
		rows: [
			Array.isReadonlyArrayNonEmpty(tags) && section(h, 'tags', 'Tags', tags),
			Array.isReadonlyArrayNonEmpty(notes) && section(h, 'notes', 'Notes', notes),
			Array.isReadonlyArrayEmpty(tags) &&
				Array.isReadonlyArrayEmpty(notes) &&
				!results.loading &&
				h.p
					.key('none')
					.class('split-state')
					.attr('role', 'status')
					.children(results.failed ? 'Couldn’t search notes' : `No results for “${String.trim(screen.searchText)}”`)
		]
	})
}

// A tag's rules sit beside the list of saves, so the home and a tag's page are one screen.
export function Stash(h: WebHost, screen: StashScreen) {
	return Option.match(shellProblem(h, components, screen, Option.none()), {
		onNone: () => {
			const range = screen.home.range
			const chart = chartOf(screen.home.notes, range, screen.now, Function.constant(HUE), HUE)
			// What needs him: a refused action and the notes whose read failed.
			const answer = [
				...Option.toArray(
					Option.map(screen.actionProblem, problem =>
						row(h, {
							color: ERROR,
							id: 'problem',
							mark: LogoTile(h, {symbol: 'link', tint: ERROR}),
							name: problem,
							wrap: true
						})
					)
				),
				...Array.map(screen.home.failed, note =>
					row(h, {
						action: h.span.class('split-controls').children(
							rowAction(h, {disabled: screen.pending, hue: HUE, label: 'Retry'}, el =>
								screen.retryNote(el, 'click', note.id)
							),
							screen
								.removeNote(
									h.button.class('split-button').attrs({'data-danger': '', type: 'button'}).disabled(screen.pending),
									'click',
									note.id
								)
								.children('Delete')
						),
						color: ERROR,
						id: `failed:${note.id}`,
						link: Option.getOrUndefined(
							Option.map(note.link, href => ({
								href,
								open: (link: ReturnType<typeof RowLink<never>>) => screen.openNote(link, ROW_OPEN, note.id)
							}))
						),
						mark: LogoTile(h, {symbol: 'link', tint: ERROR}),
						name: note.title
					})
				)
			]
			const reading = Array.map(organizingOf(screen.home.notes), note =>
				row(h, {
					color: QUIET,
					id: `reading:${note.id}`,
					mark: LogoTile(h, {symbol: 'link', tint: QUIET}),
					name: note.title
				})
			)
			return h.div.children(
				splitPane(h, {
					back: Option.map(screen.selection.id, () => ({
						href: StashRoute.Home.href({search: {range: Option.some(range)}}),
						press: screen.selection.back
					})),
					detail: detail(h, screen),
					list: {
						content: () => [
							h.div
								.key('search')
								.class('split-add')
								.children(
									screen
										.searchInput(h.input, 'input')
										.attrs({
											'aria-label': 'Search notes',
											autocapitalize: 'none',
											autocomplete: 'off',
											enterkeyhint: 'search',
											name: 'search',
											placeholder: 'Search notes',
											spellcheck: 'false',
											type: 'search'
										})
										.value(screen.searchText)
								),
							Option.match(screen.home.results, {
								onNone: () =>
									BoardState(h, {
										key: 'home',
										props: {first: 0, range},
										view: state => {
											// The slot a tap or the keys chose, else the whole range: every number follows it.
											const slot = Option.fromUndefinedOr(state.slot)
											const at = Option.getOrElse(slot, () => chart.slots - 1)
											const readout = chart.readouts[at] ?? ''
											const tags = Array.map(tagRows(chart.saves, slot), tag =>
												row(h, {
													...opening(screen, tag.tag),
													id: `tag:${tag.tag}`,
													mark: LogoTile(h, {symbol: 'note.text', tint: QUIET}),
													name: tag.tag,
													value: tag.count === 0 ? '—' : countFormat.format(tag.count)
												})
											)
											return list(h, {
												key: 'home',
												rows: [
													Array.isReadonlyArrayNonEmpty(answer) && section(h, 'answer', '', answer),
													chartCell(h, {
														chart: {
															down: [],
															grid: value => compactCountFormat.format(value),
															height: '140px',
															label: `Notes saved, last ${range}`,
															moment: {index: at, text: readout},
															picked: state.slot,
															slots: chart.slots,
															ticks: chart.ticks,
															up: chart.up,
															watch: state.watch
														},
														total: Option.some({
															unit: Option.match(slot, {
																onNone: Function.constant('saved'),
																onSome: () => `saved at ${Array.headNonEmpty(String.split(readout, ' · '))}`
															}),
															value: compactCountFormat.format(
																Option.match(slot, {
																	onNone: () => chart.saved,
																	onSome: picked => chart.totals[picked] ?? 0
																})
															)
														})
													}),
													(Array.isReadonlyArrayNonEmpty(reading) || Array.isReadonlyArrayNonEmpty(tags)) &&
														section(h, 'tags', '', [...reading, ...tags])
												]
											})
										}
									}),
								onSome: results => found(h, screen, results)
							})
						],
						controls: [
							rangeControl(h, {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: range}),
							headerActions(h, screen.toolbar)
						],
						read: screen.notesRead,
						title: 'Stash'
					},
					retry: screen.retry
				}),
				...Option.toArray(accountNotice(h, components, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
