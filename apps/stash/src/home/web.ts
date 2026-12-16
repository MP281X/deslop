import {Array, Function, Option, String} from 'effect'

import {Mount} from 'effect/ui'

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
import {headerActions, list, searchField, section, sheet, splitPane} from '@deslop/components/web/split'
import {breaks, statusMessage} from '@deslop/components/web/styles'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {Message, tagRowId} from './screen.ts'

import type {libraryRow} from '#notes/screen.ts'
import type {CaptureOffer} from '#notes/shared.ts'
import {image, pile} from '#notes/web.ts'
import {detail} from '#rules/web.ts'
import {article, entry} from '#saved/web.ts'

const components = webComponents<never>()

type Tagged = StashScreen['home']['tags'][number]

// A tag's row: its newest pictures stacked before its name, which opens its page beside the list and stands out while the detail shows it.
function tagRow(h: WebHost, screen: StashScreen, found: Tagged) {
	return Row.Root(h, {key: tagRowId(found.tag)})
		.class('stash-tag-row')
		.children(
			Row.Content(h, {
				current: Option.isSome(screen.selection.id) && Option.exists(screen.detail, shown => shown.tag === found.tag),
				target: {
					href: StashRoute.Tag.href({params: {tag: found.tag}, search: {range: Option.some(screen.home.range)}}),
					open: (link: ReturnType<typeof RowLink<never>>) => screen.openTag(link, ROW_OPEN, found.tag)
				}
			}).children(pile(h, screen, found.previews), Row.Title(h, {text: found.tag}))
		)
}

function entries(h: WebHost, screen: StashScreen, notes: readonly ReturnType<typeof libraryRow>[]) {
	return Array.map(notes, note => entry(h, screen, note))
}

// Every tag over its newest pictures; with saves but none tagged yet, why the list is empty.
function tagList(h: WebHost, screen: StashScreen) {
	if (Array.isReadonlyArrayNonEmpty(screen.home.tags)) {
		return list(h, {
			key: 'tags',
			rows: section(
				h,
				'tags',
				'',
				Array.map(screen.home.tags, found => tagRow(h, screen, found))
			)
		})
	}
	return (
		Array.isReadonlyArrayNonEmpty(screen.home.notes) &&
		h.p.key('no-tags').class('split-state').style(statusMessage).children('Tags appear once Stash reads a save.')
	)
}

// A search shows the tags it names, then the notes it finds, in place of the home.
function searchResults(h: WebHost, screen: StashScreen, results: Option.Option.Value<StashScreen['home']['results']>) {
	const tags = Array.map(results.tags, tag => tagRow(h, screen, tag))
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

// A tag's rules sit beside the list, so the home and a tag's page are one screen. The list holds every save, or every tag when the toolbar switches to them; its search shows only once `/` opens it.
export function Stash(h: WebHost, screen: StashScreen, photo: (file: Blob) => CaptureOffer) {
	return Option.match(shellProblem(h, components, screen), {
		onNone: () => {
			const empty = Array.isReadonlyArrayEmpty(screen.home.notes) && Option.isNone(screen.home.results)
			return h.div.children(
				splitPane(h, {
					app: 'stash',
					back: Option.map(screen.selection.id, () => ({
						href: screen.parent.href,
						label: Option.getOrElse(screen.parent.tag, () => (screen.view === 'tags' ? 'Tags' : 'Stash')),
						press: screen.selection.back,
						symbol: Option.isSome(screen.parent.tag) || screen.view === 'tags' ? 'tag' : 'list.bullet'
					})),
					beside: Option.isSome(screen.article) || Option.isSome(screen.detail),
					detail: screen.articleOpen || Option.isSome(screen.article) ? article(h, screen) : detail(h, screen),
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
									screen.view === 'tags'
										? tagList(h, screen)
										: list(h, {key: 'saves', rows: section(h, 'saves', '', entries(h, screen, screen.home.rows))}),
								onSome: results => searchResults(h, screen, results)
							})
						],
						controls: [
							screen
								.watchList(
									h.div.class('design-toolbar'),
									Mount.map(WatchLayout({}), bounds => Message.ListShown({shown: bounds.width > 0}))
								)
								.children(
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
							screen.searchOpen &&
							searchField(
								h,
								screen
									.searchInput(
										screen.closeSearch(screen.leaveSearch(screen.searchField(h.input), 'blur'), 'keydown'),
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
									.value(screen.searchText)
							),
						title: screen.view === 'tags' ? 'Tags' : 'Stash'
					},
					notice: screen.saved,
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
