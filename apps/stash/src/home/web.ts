import './library.css'

import {Array, Function, Option, String, pipe} from 'effect'

import {countFormat} from '@deslop/components/format'
import {accountNotice, shellProblem} from '@deslop/components/shell'
import {Icon} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {headerActions, list, row, rowAction, section, sheet, splitPane} from '@deslop/components/web/split'
import type {RowMark} from '@deslop/components/web/split'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {article, entries} from './library.ts'
import {tagRowId} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import type {CaptureOffer} from '#notes/shared.ts'
import {detail, noteMark} from '#rules/web.ts'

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
	const notes = entries(h, screen, results.rows)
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
						href: StashRoute.Home.href({search: {range: Option.some(screen.home.range)}}),
						press: screen.selection.back
					})),
					detail: screen.articleOpen ? article(h, screen) : detail(h, screen),
					list: {
						content: () => [
							empty && h.p.class('stash-empty').children('Paste a link or drop a photo to save it.'),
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
									h.div.class('stash-library').children(
										Array.isReadonlyArrayNonEmpty(answer) && section(h, 'answer', '', answer),
										Array.isReadonlyArrayNonEmpty(reading) && section(h, 'reading', '', reading),
										Array.map(screen.home.days, day =>
											h.section
												.key(day.key)
												.class('stash-day')
												.children(
													h.h2.children(
														pipe(
															day.label,
															String.split(' '),
															Array.map(part => h.span.children(part))
														)
													),
													h.div.attr('role', 'list').children(entries(h, screen, day.rows))
												)
										),
										Array.isReadonlyArrayNonEmpty(tags) && section(h, 'tags', 'Tags', tags)
									),
								onSome: results => found(h, screen, results)
							})
						],
						controls: [
							!empty &&
								screen
									.searchInput(h.input.class('stash-search'), 'input')
									.attrs({
										'aria-label': 'Search saves',
										autocapitalize: 'none',
										autocomplete: 'off',
										enterkeyhint: 'search',
										name: 'search',
										placeholder: 'Search',
										spellcheck: 'false',
										type: 'search'
									})
									.value(screen.searchText),
							h.label
								.class('split-file stash-photo')
								.attr('title', 'Choose photo')
								.children(
									Icon(h, 'photo', 19),
									screen
										.choosePhoto(h.input, 'change', photo)
										.attrs({accept: 'image/*', 'aria-label': 'Choose photo', type: 'file'})
										.disabled(!screen.canCapture)
										.value('')
								),
							headerActions(h, screen.toolbar)
						],
						read: screen.notesRead,
						subtitle: screen.saved,
						title: 'Stash'
					},
					retry: screen.retry
				}).attr('data-stash', ''),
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
