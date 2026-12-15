import {Array, Function, Option, String, pipe} from 'effect'

import {Mount} from 'effect/ui'

import {countFormat} from '@deslop/components/format'
import {shellProblem} from '@deslop/components/shell'
import '@deslop/components/web/library.css'
import {colors} from '@deslop/components/tokens'
import {Icon} from '@deslop/components/web'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {WatchLayout} from '@deslop/components/web/layout'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {headerActions, list, section, searchField, sheet, splitPane} from '@deslop/components/web/split'
import {breaks, grid, muted, statusMessage} from '@deslop/components/web/styles'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {Message, tagRowId} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import type {libraryRow} from '#notes/screen.ts'
import type {CaptureOffer} from '#notes/shared.ts'
import {image} from '#notes/web.ts'
import {detail} from '#rules/web.ts'
import {article, entry} from '#saved/web.ts'

const components = webComponents<never>()

// A tag's row, which opens its page beside the list and stands out while the detail shows it.
function tagRow(h: WebHost, screen: StashScreen, tag: TagName, value: string) {
	return Row.Root(h, {key: tagRowId(tag)}).children(
		Row.Content(h, {
			current: Option.isSome(screen.selection.id) && Option.exists(screen.detail, shown => shown.tag === tag),
			target: {
				href: StashRoute.Tag.href({params: {tag}, search: {range: Option.some(screen.home.range)}}),
				open: (link: ReturnType<typeof RowLink<never>>) => screen.openTag(link, ROW_OPEN, tag)
			}
		}).children(Row.Title(h, {text: tag}), !String.isEmpty(value) && Row.Value(h, {text: value}))
	)
}

function entries(h: WebHost, screen: StashScreen, notes: readonly ReturnType<typeof libraryRow>[]) {
	return Array.map(notes, note => entry(h, screen, note))
}

// A search shows the tags it names, then the notes it finds, in place of the home.
function found(h: WebHost, screen: StashScreen, results: Option.Option.Value<StashScreen['home']['results']>) {
	const tags = Array.map(results.tags, match => tagRow(h, screen, match.tag, match.line))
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
					Row.Root(h, {key: 'search-failed'}).children(
						Row.Content(h).children(
							h.span.style({color: colors.error}).children(Icon(h, 'exclamationmark.circle', 14)),
							Row.Title(h, {text: 'Couldn’t search notes', tone: 'error'})
						),
						screen.retry(Row.Action(h, {prominent: true}), 'click').children('Retry')
					)
				).attr('role', 'status'),
			Array.isReadonlyArrayNonEmpty(notes) && section(h, 'notes', 'Notes', notes),
			!results.failed &&
				(results.loading || (Array.isReadonlyArrayEmpty(tags) && Array.isReadonlyArrayEmpty(notes))) &&
				h.p
					.key('state')
					.class('split-state')
					.style(statusMessage)
					.attr('role', 'status')
					.children(results.loading ? 'Searching notes…' : `No results for “${String.trim(screen.searchText)}”`)
		]
	}).class('stash-results')
}

// A tag's rules sit beside the list of saves, so the home and a tag's page are one screen.
export function Stash(h: WebHost, screen: StashScreen, photo: (file: Blob) => CaptureOffer) {
	return Option.match(shellProblem(h, components, screen), {
		onNone: () => {
			const empty = Array.isReadonlyArrayEmpty(screen.home.notes) && Option.isNone(screen.home.results)
			// Every tag with all its notes, the busiest first, as the iPhone and a tag's page count them.
			const tags = Array.map(screen.home.tags, tag => tagRow(h, screen, tag.name, countFormat.format(tag.count)))
			return h.div.children(
				splitPane(h, {
					app: 'stash',
					back: Option.map(screen.selection.id, () => ({
						href: StashRoute.Home.href({search: {range: Option.some(screen.home.range)}}),
						press: screen.selection.back
					})),
					detail: screen.articleOpen ? article(h, screen) : detail(h, screen),
					detailKey: screen.selection.id,
					list: {
						content: () => [
							empty &&
								h.p
									.style({
										...muted,
										font: '400 16px/1.4 var(--font-sans)',
										margin: '24px auto',
										maxWidth: 'var(--stash-measure)',
										textAlign: 'center'
									})
									.children('Paste a link or drop a photo to save it.'),
							...Option.toArray(
								Option.map(screen.actionProblem, problem =>
									Row.Root(h, {key: 'problem'})
										.class('stash-problem')
										.attr('role', 'alert')
										.children(
											Row.Content(h).children(Row.Title(h, {text: problem, tone: 'error', wrap: true})),
											screen.dismissProblem(Row.Action(h), 'click').children('Dismiss')
										)
								)
							),
							Option.match(screen.home.results, {
								onNone: () =>
									// The days in one reading column, and the topics in a rail beside them once the list is wide.
									h.div
										.class('stash-library')
										.style({...grid, fontFamily: 'var(--font-sans)', justifyContent: 'center', paddingBottom: '24px'})
										.children(
											h.div.key('days').children(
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
												)
											),
											Array.isReadonlyArrayNonEmpty(tags) &&
												h.aside
													.key('topics')
													.class('stash-topics')
													.attr('aria-label', 'Tags')
													.children(section(h, 'tags', 'Tags', tags))
										),
								onSome: results => found(h, screen, results)
							})
						],
						controls: [
							h.label
								.class('split-file stash-photo')
								.style({borderRadius: '6px', color: colors.ink, justifyContent: 'center', width: '44px'})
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
						search:
							!empty &&
							searchField(
								h,
								screen
									.searchInput(
										screen.searchField(
											h.input,
											Mount.map(WatchLayout({}), bounds => Message.SearchVisible({visible: bounds.width > 0}))
										),
										'input'
									)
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
									.value(screen.searchText)
							),
						subtitle: screen.saved,
						title: 'Stash'
					},
					retry: screen.retry
				}).attr('data-stash', ''),
				...Option.toArray(
					Option.map(screen.home.deleting, note =>
						sheet(
							h,
							{
								actions: [
									screen
										.dismissDelete(h.button.class('split-button').attr('type', 'button'), 'click')
										.children('Cancel'),
									screen
										.confirmDelete(
											h.button.class('split-button').attrs({'data-danger': '', type: 'button'}),
											'click',
											note.id
										)
										.children('Delete')
								],
								body: [
									image(h, screen, note, note.title)?.class('stash-preview'),
									h.p.children('This permanently deletes the original from Stash.')
								],
								dismiss: screen.dismissDelete,
								label: `Delete ${note.title}?`,
								open: true,
								pending: false
							},
							{...breaks}
						)
					)
				),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
