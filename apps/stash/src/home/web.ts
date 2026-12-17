import {Array, Function, Number, Option, Predicate} from 'effect'

import {Mount} from 'effect/ui'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {noneFor} from '@deslop/components/format'
import {shellProblem} from '@deslop/components/shell'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Button, Search, SearchInput, Toolbar} from '@deslop/components/web/controls'
import {Dialog, Empty, Notice} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {WatchLayout} from '@deslop/components/web/layout'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Screen, Shell} from '@deslop/components/web/shell'
import type {NavPage} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Cell, Matched, RowTarget, Table, TableGroup, TableRow} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {Message, tagRowId} from './screen.ts'
import {PAGES, SEARCHING, SEARCH_PROMPT} from './shared.ts'

import type {TagName} from '#notes/contract.ts'
import {NOTE_WORDS} from '#notes/screen.ts'
import {COLUMNS, image, tagHref} from '#notes/web.ts'
import {detail} from '#rules/web.ts'
import {TRACKS, article, entry, saves} from '#saved/web.ts'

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

// The saves beside the open save or a tag's rules, the tags in the sidebar. Saving is a drop anywhere on the page; search is in the list's bar and on `/`.
export function Stash(h: WebHost, screen: StashScreen) {
	return Option.match(shellProblem(h, components, screen), {
		onNone: () => {
			const empty = Array.isReadonlyArrayEmpty(screen.home.notes) && Option.isNone(screen.home.results)
			const busiest = Array.reduce(screen.tagItems, 0, (most, item) => Number.max(most, item.count))
			return Screen(h).children(
				Shell(h, {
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
							empty && noSaves(h, Option.none()),
							...Option.match(screen.home.results, {
								onNone: () => [saves(h, screen.home.saves(), {key: 'saves', screen})],
								onSome: results => searchResults(h, screen, results)
							})
						],
						controls: Toolbar(h, screen.account),
						read: screen.notesRead,
						search:
							!empty &&
							screen.watchList(
								Search(
									h,
									screen
										.searchInput(
											screen.closeSearch(
												screen.leaveSearch(
													screen.searchField(SearchInput(h, {label: 'Search saves', placeholder: SEARCH_PROMPT})),
													'blur'
												),
												'keydown'
											),
											'input'
										)
										.attr('name', 'search')
										.value(screen.searchText),
									{shortcut: '/'}
								),
								Mount.map(WatchLayout({}), bounds => Message.ListShown({shown: bounds.width > 0}))
							),
						title: 'Stash'
					},
					name: 'Stash',
					notice: screen.saved,
					retry: screen.retry,
					// Every tag in the sidebar under the app's mark, which opens the saves; busiest first, each with its count of saves and its share of the busiest; one press opens its rules beside the list.
					sidebar: {
						home: {
							current: !Array.some(screen.tagItems, item => chosen(screen, item.name)),
							href: StashRoute.print(
								StashRoute.Home({search: {q: Option.none(), range: Option.none(), view: Option.none()}})
							),
							press: screen.openHome
						},
						pages: Array.map(
							screen.tagItems,
							(item, index) =>
								({
									count: Option.some(item.count),
									current: chosen(screen, item.name),
									href: tagHref(screen, item.name),
									label: item.name,
									mark: Option.none(),
									press: Option.some((el, event) => screen.openTag(el, event, item.name)),
									section: Option.liftPredicate(PAGES.tags, () => index === 0),
									share: Option.liftPredicate(item.count / busiest, () => busiest > 0),
									symbol: Option.none()
								}) satisfies NavPage
						)
					}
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
