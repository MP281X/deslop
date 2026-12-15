import {Array, Filter, Function, Number, Option, String, Struct, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'

import {shellProblem} from '@deslop/components/shell'
import '@deslop/components/web/library.css'
import {colors} from '@deslop/components/tokens'
import {ICON_SIZE, Icon} from '@deslop/components/web'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {WatchLayout} from '@deslop/components/web/layout'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {RowLink} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Row} from '@deslop/components/web/row'
import {headerActions, list, searchField, section, sheet, splitPane, viewControl} from '@deslop/components/web/split'
import {breaks, statusMessage} from '@deslop/components/web/styles'
import {LogoTile} from '@deslop/components/web/tile'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {Message, storedSymbolOfTag, tagOfRowId, tagRowId} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import type {libraryRow} from '#notes/screen.ts'
import type {CaptureOffer} from '#notes/shared.ts'
import {image} from '#notes/web.ts'
import {detail} from '#rules/web.ts'
import {article, cell, entry} from '#saved/web.ts'
import {tagMarkOf} from '#tags/screen.ts'

const components = webComponents<never>()

// A tag's row, its mark in its topic's tone, which opens its page beside the list and stands out while the detail shows it.
function tagRow(h: WebHost, screen: StashScreen, tag: TagName, value: string) {
	const mark = tagMarkOf(tag, storedSymbolOfTag(screen.home.tags, tag))
	return Row.Root(h, {key: tagRowId(tag)}).children(
		Row.Content(h, {
			current: Option.isSome(screen.selection.id) && Option.exists(screen.detail, shown => shown.tag === tag),
			target: {
				href: StashRoute.Tag.href({params: {tag}, search: {range: Option.some(screen.home.range)}}),
				open: (link: ReturnType<typeof RowLink<never>>) => screen.openTag(link, ROW_OPEN, tag)
			}
		}).children(
			LogoTile(h, {symbol: mark.web, tint: colors[mark.tone]}),
			Row.Title(h, {text: tag}),
			!String.isEmpty(value) && Row.Value(h, {text: value})
		)
	)
}

function entries(h: WebHost, screen: StashScreen, notes: readonly ReturnType<typeof libraryRow>[]) {
	return Array.map(notes, note => entry(h, screen, note))
}

// Keep saves without pictures accessible as compact rows below the gallery.
function pictures(h: WebHost, screen: StashScreen) {
	const [pictured, without] = pipe(
		screen.home.days,
		Array.flatMap(Struct.get('rows')),
		Array.partition(Filter.fromPredicate(note => Option.isSome(screen.picture(note))))
	)
	return list(h, {
		key: 'gallery',
		rows: [
			Array.isReadonlyArrayNonEmpty(pictured) &&
				h.div
					.key('pictures')
					.class('stash-pictures')
					.attr('role', 'list')
					.children(Array.map(pictured, note => cell(h, screen, note))),
			Array.isReadonlyArrayNonEmpty(without) && section(h, 'without', 'Without pictures', entries(h, screen, without))
		]
	})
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
	})
}

// A tag's rules sit beside the list of saves, so the home and a tag's page are one screen.
export function Stash(h: WebHost, screen: StashScreen, photo: (file: Blob) => CaptureOffer) {
	return Option.match(shellProblem(h, components, screen), {
		onNone: () => {
			const empty = Array.isReadonlyArrayEmpty(screen.home.notes) && Option.isNone(screen.home.results)
			const range = Option.some(screen.home.range)
			const shownTag = Option.flatMap(screen.selection.id, tagOfRowId)
			// Each tag's bar is its share of the busiest tag's saves.
			const busiest = Array.reduce(screen.home.tags, 1, (most, tag) => Number.max(most, tag.count))
			return h.div.children(
				splitPane(h, {
					app: 'stash',
					back: Option.map(screen.selection.id, () => ({
						href: StashRoute.Home.href({search: {range}}),
						press: screen.selection.back
					})),
					detail: screen.articleOpen ? article(h, screen) : detail(h, screen),
					detailKey: screen.selection.id,
					list: {
						content: () => [
							empty &&
								h.p
									.key('empty')
									.class('split-state')
									.style(statusMessage)
									.children('Paste a link or drop a photo to save it.'),
							...Option.toArray(
								Option.map(screen.actionProblem, problem =>
									Row.Root(h, {key: 'problem'})
										.attr('role', 'alert')
										.children(
											Row.Content(h).children(Row.Title(h, {text: problem, tone: 'error', wrap: true})),
											screen.dismissProblem(Row.Action(h), 'click').children('Dismiss')
										)
								)
							),
							Option.match(screen.home.results, {
								onNone: () =>
									screen.view === 'pictures'
										? pictures(h, screen)
										: list(h, {
												key: 'days',
												rows: Array.map(screen.home.days, day =>
													section(h, day.key, day.label, entries(h, screen, day.rows))
												)
											}),
								onSome: results => found(h, screen, results)
							})
						],
						controls: [
							!empty &&
								Option.isNone(screen.home.results) &&
								viewControl(h, {
									choose: screen.viewChoose,
									label: 'Show saves as',
									selected: screen.view,
									views: [
										{id: 'list', label: 'List', symbol: 'list.bullet'},
										{id: 'pictures', label: 'Pictures', symbol: 'square.grid.2x2'}
									]
								}),
							h.div.class('design-toolbar').children(
								h.label
									.class('design-control design-icon-control design-toolbar-symbol stash-photo')
									.attr('title', 'Choose photo')
									.children(
										Icon(h, 'photo', ICON_SIZE),
										screen
											.choosePhoto(h.input, 'change', photo)
											.attrs({accept: 'image/*', 'aria-label': 'Choose photo', type: 'file'})
											.disabled(!screen.canCapture)
											.value('')
									)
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
										placeholder: 'Search Notes',
										spellcheck: 'false',
										type: 'search'
									})
									.value(screen.searchText),
								{shortcut: '/'}
							),
						title: 'Stash'
					},
					notice: screen.saved,
					// Every save, then every tag with all its notes, the busiest first, as the iPhone and a tag's page count them.
					pages: [
						{
							count: Option.none(),
							current: Option.isNone(shownTag) && !screen.articleOpen,
							href: StashRoute.Home.href({search: {range}}),
							label: 'All saves',
							mark: Option.none(),
							press: Option.some(screen.selection.back),
							share: Option.none(),
							symbol: Option.some('list.bullet'),
							tint: Option.none()
						},
						...Array.map(screen.home.tags, tag => {
							const mark = tagMarkOf(tag.name, tag.symbol)
							return {
								count: Option.some(tag.count),
								current: Option.contains(shownTag, tag.name),
								href: StashRoute.Tag.href({params: {tag: tag.name}, search: {range}}),
								label: tag.name,
								mark: Option.none(),
								press: Option.some(<B extends View.PartTarget<string>>(link: B, event: string) =>
									screen.openTag(link, event, tag.name)
								),
								share: Option.some(tag.count / busiest),
								symbol: Option.some(mark.web),
								tint: Option.some(colors[mark.tone])
							}
						})
					],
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
