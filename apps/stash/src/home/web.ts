import {Array, Function, Option, String} from 'effect'

import {compactCountFormat, countFormat} from '@deslop/components/format'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {Icon} from '@deslop/components/web'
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
	sheet,
	splitPane
} from '@deslop/components/web/split'
import type {RowMark} from '@deslop/components/web/split'
import {TimeFrame} from '@deslop/runtime/shared/time'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {chartOf, tagRowId} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import type {CaptureOffer} from '#notes/shared.ts'
import {detail, noteMark, noteRows} from '#rules/web.ts'

const HUE = 'var(--design-accent-stash)'
const ERROR = 'var(--design-error)'
const QUIET = 'var(--design-secondary)'

const components = webComponents<never>()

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
		row(h, {...opening(screen, match.tag), id: tagRowId(match.tag), name: match.tag, value: match.line})
	)
	const notes = noteRows(h, screen, 'note', results.rows)
	return list(h, {
		key: 'found',
		rows: [
			Array.isReadonlyArrayNonEmpty(tags) && section(h, 'tags', 'Tags', tags),
			results.failed &&
				section(
					h,
					'search-failed',
					'',
					row(h, {
						action: rowAction(h, {disabled: false, hue: HUE, label: 'Retry'}, screen.retry),
						color: ERROR,
						id: 'search-failed',
						mark: h.span.style({color: ERROR}).children(Icon(h, 'exclamationmark.circle', 14)),
						name: 'Couldn’t search notes'
					})
				).attr('role', 'status'),
			Array.isReadonlyArrayNonEmpty(notes) && section(h, 'notes', 'Notes', notes),
			!results.failed &&
				(results.loading || (Array.isReadonlyArrayEmpty(tags) && Array.isReadonlyArrayEmpty(notes))) &&
				h.p
					.key('state')
					.class('split-state')
					.attr('role', 'status')
					.children(results.loading ? 'Searching notes…' : `No results for “${String.trim(screen.searchText)}”`)
		]
	})
}

// A tag's rules sit beside the list of saves, so the home and a tag's page are one screen.
export function Stash(h: WebHost, screen: StashScreen, photo: (file: Blob) => CaptureOffer) {
	return Option.match(shellProblem(h, components, screen), {
		onNone: () => {
			const empty = Array.isReadonlyArrayEmpty(screen.home.notes) && Option.isNone(screen.home.results)
			const target = Array.findFirst(screen.home.failed, note => Option.contains(screen.deleting, note.id))
			const range = screen.home.range
			const chart = chartOf(screen.home.notes, range, screen.now, HUE)
			const answer = Array.map(screen.home.failed, note => {
				const waiting = Array.contains(screen.waiting, note.id)
				return row(h, {
					action: h.span
						.class('split-controls')
						.style({alignSelf: 'center'})
						.children(
							note.canRetry &&
								rowAction(h, {disabled: waiting, hue: HUE, label: 'Retry'}, el =>
									screen.retryNote(el, 'click', note.id)
								),
							screen
								.askDelete(
									h.button
										.class('split-button')
										.attrs({'aria-label': `Delete ${note.title}`, 'data-danger': '', type: 'button'})
										.disabled(waiting),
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
					mark: noteMark(h, note),
					name: note.title,
					subtitle: note.line,
					wrap: true
				})
			})
			// Notes still being read, each saying so.
			const reading = Array.map(screen.home.reading, note =>
				row(h, {color: QUIET, id: `reading:${note.id}`, mark: noteMark(h, note), name: note.title, value: 'Reading'})
			)
			// Every tag with all its notes, the busiest first, as the iPhone and a tag's page count them.
			const tags = Array.map(screen.home.tags, tag =>
				row(h, {
					...opening(screen, tag.name),
					id: tagRowId(tag.name),
					name: tag.name,
					value: countFormat.format(tag.count)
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
									!empty &&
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
											.value(screen.searchText),
									h.label
										.class('split-button split-file')
										.children(
											'Choose photo',
											screen
												.choosePhoto(h.input, 'change', photo)
												.attrs({accept: 'image/*', 'aria-label': 'Choose photo', type: 'file'})
												.disabled(!screen.canCapture)
												.value('')
										),
									empty && h.span.class('split-row-line').children('or drop a link or photo here')
								),
							...Option.toArray(
								Option.map(screen.actionProblem, problem =>
									row(h, {
										action: screen
											.dismissProblem(h.button.class('split-button').attr('type', 'button'), 'click')
											.children('Dismiss'),
										color: ERROR,
										id: 'problem',
										name: problem,
										wrap: true
									}).attr('role', 'alert')
								)
							),
							Option.match(screen.home.results, {
								onNone: () =>
									BoardState(h, {
										key: 'home',
										props: {first: 0, range},
										view: state => {
											// The slot a tap or the keys chose, else the whole range: the total follows it.
											const slot = Option.fromUndefinedOr(state.slot)
											const at = Option.getOrElse(slot, () => chart.slots - 1)
											const readout = chart.readouts[at] ?? ''
											return list(h, {
												key: 'home',
												rows: [
													Array.isReadonlyArrayNonEmpty(answer) && section(h, 'answer', '', answer),
													!empty &&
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
													Array.isReadonlyArrayNonEmpty(reading) && section(h, 'reading', '', reading),
													Array.isReadonlyArrayNonEmpty(tags) && section(h, 'tags', '', tags)
												]
											})
										}
									}),
								onSome: results => found(h, screen, results)
							})
						],
						controls: [
							!empty && rangeControl(h, {choose: screen.toolbar.choose, ranges: TimeFrame.literals, selected: range}),
							headerActions(h, screen.toolbar)
						],
						read: screen.notesRead,
						subtitle: screen.saved,
						title: 'Stash'
					},
					retry: screen.retry
				}),
				...Option.toArray(
					Option.map(target, note =>
						sheet(h, {
							actions: [
								screen.dismissDelete(h.button.class('split-button').attr('type', 'button'), 'click').children('Cancel'),
								screen
									.confirmDelete(
										h.button.class('split-button').attrs({'data-danger': '', type: 'button'}),
										'click',
										note.id
									)
									.children('Delete')
							],
							body: [
								...Option.toArray(
									Option.map(note.picture, src =>
										h.img.attrs({alt: note.title, src}).style({maxHeight: '40dvh', objectFit: 'contain'})
									)
								),
								h.p.children('This permanently deletes the original from Stash.')
							],
							dismiss: screen.dismissDelete,
							dismissible: true,
							label: `Delete ${note.title}?`,
							open: true
						}).style({overflowWrap: 'anywhere'})
					)
				),
				...Option.toArray(accountNotice(h, components, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
