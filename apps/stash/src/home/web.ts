import {Array, Function, Option, Predicate} from 'effect'

import {Mount} from 'effect/ui'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {countFormat, noneFor, noneOf} from '@deslop/components/format'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Button, SearchInput} from '@deslop/components/web/controls'
import {Dialog, Empty, Notice} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {WatchLayout} from '@deslop/components/web/layout'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell, navSections} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Cell, Matched, RowTarget, Table, TableGroup, TableRow} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {Message, tagRowId} from './screen.ts'
import {PAGES, SEARCHING, SECTIONS, TAG_SEARCH_PROMPT} from './shared.ts'

import type {TagName} from '#notes/contract.ts'
import {NOTE_WORDS} from '#notes/screen.ts'
import {COLUMNS, image, tagHref} from '#notes/web.ts'
import {detail} from '#rules/web.ts'
import {TRACKS, article, entry, saves} from '#saved/web.ts'

const TAG_COUNT = {end: true, label: 'Notes', width: 'max-content'} as const

const components = webComponents<never>()

type Results = Option.Option.Value<StashScreen['home']['results']>

// Whether the detail shows `tag`'s rules by choice, which its sidebar page and row mark.
function chosen(screen: StashScreen, tag: TagName) {
	return Option.contains(screen.selection.id, tagRowId(tag))
}

// What the list says with no save to show: how to save the first, or that a search found none.
export function noSaves(h: WebHost, query: Option.Option<string>) {
	return Option.match(query, {
		onNone: () => Empty(h, {symbol: 'arrow.down.circle', title: 'Drop a link or photo to save it.'}),
		onSome: text => Empty(h, {symbol: 'magnifyingglass', title: noneFor('saves', text)})
	})
}

// A search shows the tags it names, then the saves it finds, in place of the list.
function searchResults(h: WebHost, screen: StashScreen, results: Results) {
	const loading = Predicate.isTagged(results.read, 'Loading')
	const nothing = Array.isReadonlyArrayEmpty(results.tags) && Array.isReadonlyArrayEmpty(results.rows)
	return [
		Predicate.isTagged(results.read, 'Failed') && Notice(h, {text: results.read.message, tone: 'error'}).key('failed'),
		Table(h, {
			columns: TRACKS,
			groups: [
				Array.isReadonlyArrayNonEmpty(results.tags) &&
					TableGroup(h, {
						count: results.tags.length,
						key: 'tags',
						// Each tag the search names opens its rules.
						rows: Array.map(results.tags, found =>
							TableRow(h, {key: tagRowId(found.tag)}).children(
								Cell(h, COLUMNS.name, {name: true}).children(
									Mark(h, {symbol: 'tag'}),
									RowTarget(
										h,
										{href: tagHref(screen, found.tag), open: link => screen.openTag(link, ROW_OPEN, found.tag)},
										{current: chosen(screen, found.tag), label: found.tag}
									).children(Matched(h, screen.matchText(found.tag)))
								)
							)
						),
						title: PAGES.tags
					}),
				Array.isReadonlyArrayNonEmpty(results.rows) &&
					TableGroup(h, {
						count: results.rows.length,
						key: 'saves',
						rows: Array.map(results.rows, note => entry(h, note, {screen})),
						title: PAGES.saves
					})
			],
			headless: true,
			key: 'found',
			label: 'Results'
		}),
		!Predicate.isTagged(results.read, 'Failed') &&
			(loading || nothing) &&
			(loading
				? Empty(h, {busy: true, symbol: 'magnifyingglass', title: SEARCHING})
				: noSaves(h, Option.some(screen.searchText)))
	]
}

// The Tags section's list: every tag, busiest first, with its count of notes; one press opens its rules beside the list.
function tagsTable(h: WebHost, screen: StashScreen) {
	if (Array.isReadonlyArrayEmpty(screen.tagItems)) return Empty(h, {symbol: 'tag', title: noneOf('tags')})
	return Table(h, {
		columns: [COLUMNS.name, TAG_COUNT],
		key: 'tags',
		label: PAGES.tags,
		rows: Array.map(screen.tagItems, item =>
			TableRow(h, {key: tagRowId(item.name)}).children(
				Cell(h, COLUMNS.name, {name: true}).children(
					Mark(h, {symbol: 'tag'}),
					RowTarget(
						h,
						{href: tagHref(screen, item.name), open: link => screen.openTag(link, ROW_OPEN, item.name)},
						{current: chosen(screen, item.name), label: item.name}
					).children(item.name)
				),
				Cell(h, TAG_COUNT).children(countFormat.format(item.count))
			)
		)
	})
}

// The saves beside the open save or a tag's rules, the tags in the sidebar. Saving is a drop anywhere on the page; search is in the list's bar and on `/`.
export function Stash(h: WebHost, screen: StashScreen) {
	return Option.match(shellProblem(h, components, screen), {
		onNone: () => {
			const empty = Array.isReadonlyArrayEmpty(screen.home.notes) && Option.isNone(screen.home.results)
			return Screen(h).children(
				Shell(h, {
					account: {
						...screen.accountSignOut,
						pending: screen.pending || screen.accountSignOut.pending,
						signIn: screen.authenticate
					},
					app: 'stash',
					back: Option.map(screen.selection.id, () => ({
						href: screen.parent.href,
						label: Option.getOrElse(screen.parent.tag, Function.constant('Stash')),
						press: screen.selection.back,
						symbol: Option.isSome(screen.parent.tag) ? 'tag' : 'list.bullet'
					})),
					beside:
						Predicate.isTagged(screen.notesRead, 'Loading') ||
						Option.isSome(screen.article) ||
						Option.isSome(screen.detail),
					detail: screen.articleOpen || Option.isSome(screen.article) ? article(h, screen) : detail(h, screen),
					detailKey: screen.selection.id,
					list: {
						content: () => [
							screen.view === 'tags' && tagsTable(h, screen),
							screen.view !== 'tags' && empty && noSaves(h, Option.none()),
							...(screen.view === 'tags'
								? []
								: Option.match(screen.home.results, {
										onNone: () => [saves(h, screen.home.saves(), {key: 'saves', screen})],
										onSome: results => searchResults(h, screen, results)
									}))
						],
						read: screen.notesRead,
						title: PAGES[screen.view]
					},
					name: 'Stash',
					notice: screen.saved,
					retry: screen.retry,
					// The bar's search finds notes by their words and tags by #name.
					search: screen.watchList(
						screen
							.searchInput(
								screen.closeSearch(
									screen.leaveSearch(
										screen.searchField(
											SearchInput(h, {
												label: screen.view === 'tags' ? TAG_SEARCH_PROMPT : 'Search notes',
												placeholder: SEARCH_OR_JUMP
											})
										),
										'blur'
									),
									'keydown'
								),
								'input'
							)
							.attr('name', 'search')
							.value(screen.searchText),
						Mount.map(WatchLayout({}), bounds => Message.ListShown({shown: bounds.width > 0}))
					),
					sections: navSections(SECTIONS, {
						current: screen.view,
						href: view =>
							StashRoute.print(
								StashRoute.Home({
									search: {
										q: Option.none(),
										range: Option.none(),
										view: Option.liftPredicate(view, found => found === 'tags')
									}
								})
							),
						line: view => ({
							figure: Option.some(
								countFormat.format(view === 'tags' ? screen.tagItems.length : screen.home.notes.length)
							),
							summary: Option.none()
						}),
						press: view => (el, event) => screen.choosePage(el, event, () => Option.some(view))
					})
				}),
				// Delete's question over the page, over the save's picture so the right one goes; closed, it stays drawn so it can fade out.
				Dialog(
					h,
					Option.match(screen.home.deleting, {
						onNone: () =>
							({
								actions: [],
								body: [],
								dismiss: screen.dismissDelete,
								label: 'Delete',
								open: false,
								pending: false,
								text: 'This permanently deletes the original from Stash.'
							}) satisfies DialogOptions<never>,
						onSome: note =>
							({
								actions: [
									screen.dismissDelete(Button(h), 'click').children('Cancel'),
									screen.confirmDelete(Button(h, {variant: 'danger'}), 'click', note.id).children('Delete')
								],
								body: image(h, screen, note),
								dismiss: screen.dismissDelete,
								label: NOTE_WORDS.delete(note.title),
								open: true,
								pending: false,
								text: 'This permanently deletes the original from Stash.'
							}) satisfies DialogOptions<never>
					})
				),
				...Option.toArray(
					Option.match(screen.actionProblem, {
						onNone: () => accountNotice(h, screen.accountSignOut),
						onSome: cause =>
							Option.some(failureToast(h, failureAlert({cause, dismiss: screen.dismissProblem, title: ACTION_FAILED})))
					})
				)
			)
		},
		onSome: Function.identity
	})
}
