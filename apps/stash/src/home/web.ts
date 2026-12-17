import {Array, Function, Number, Option, Predicate, String} from 'effect'

import {Mount} from 'effect/ui'

import {shellProblem} from '@deslop/components/shell'
import {accountNotice, webComponents} from '@deslop/components/web/components'
import {Button, Search, Toolbar} from '@deslop/components/web/controls'
import {Dialog, Empty, Notice} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {WatchLayout} from '@deslop/components/web/layout'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {Shell} from '@deslop/components/web/shell'
import type {NavPage} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Cell, Matched, RowTarget, Table, TableGroup, TableRow} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {Message, tagRowId} from './screen.ts'

import type {TagName} from '#notes/contract.ts'
import {COLUMNS, image} from '#notes/web.ts'
import {detail} from '#rules/web.ts'
import {TRACKS, article, entry, saves} from '#saved/web.ts'

const components = webComponents<never>()

type Results = Option.Option.Value<StashScreen['home']['results']>

function tagHref(screen: StashScreen, tag: TagName) {
	return StashRoute.Tag.href({params: {tag}, search: {range: Option.some(screen.home.range)}})
}

// Whether the detail shows `tag`'s rules by choice, which its sidebar page and row mark.
function chosen(screen: StashScreen, tag: TagName) {
	return Option.contains(screen.selection.id, tagRowId(tag))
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
						title: 'Tags'
					}),
				Array.isReadonlyArrayNonEmpty(results.rows) &&
					TableGroup(h, {
						count: results.rows.length,
						key: 'saves',
						rows: Array.map(results.rows, note => entry(h, screen, note)),
						title: 'Saves'
					})
			],
			headless: true,
			key: 'found',
			label: 'Results'
		}),
		!Predicate.isTagged(results.read, 'Failed') &&
			(loading || nothing) &&
			Empty(h, {
				busy: loading,
				symbol: 'magnifyingglass',
				title: loading ? 'Searching notes…' : `No results for “${String.trim(screen.searchText)}”`
			})
	]
}

// The saves beside the open save or a tag's rules, the tags in the sidebar. Saving is a drop anywhere on the page; search is in the list's bar and on `/`.
export function Stash(h: WebHost, screen: StashScreen) {
	return Option.match(shellProblem(h, components, screen), {
		onNone: () => {
			const empty = Array.isReadonlyArrayEmpty(screen.home.notes) && Option.isNone(screen.home.results)
			const busiest = Array.reduce(screen.tagItems, 0, (most, item) => Number.max(most, item.count))
			return h.div.children(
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
							...Option.toArray(
								Option.map(screen.actionProblem, problem =>
									Notice(h, {
										action: screen.dismissProblem(Button(h), 'click').children('Dismiss'),
										text: problem,
										tone: 'error'
									}).key('problem')
								)
							),
							empty && Empty(h, {symbol: 'arrow.down.circle', title: 'Drop a link or photo to save it.'}),
							...Option.match(screen.home.results, {
								onNone: () => [saves(h, screen, 'saves', screen.home.saves())],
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
											screen.closeSearch(screen.leaveSearch(screen.searchField(h.input), 'blur'), 'keydown'),
											'input'
										)
										.attrs({
											'aria-label': 'Search saves',
											autocapitalize: 'none',
											autocomplete: 'off',
											enterkeyhint: 'search',
											name: 'search',
											placeholder: 'Search or #tag',
											spellcheck: 'false',
											type: 'search'
										})
										.value(screen.searchText),
									{shortcut: '/'}
								),
								Mount.map(WatchLayout({}), bounds => Message.ListShown({shown: bounds.width > 0}))
							),
						title: 'Stash'
					},
					name: 'Stash',
					notice: screen.saved,
					// Every tag in the sidebar, busiest first, each with its count of saves and its share of the busiest; one press opens its rules beside the list.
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
								section: Option.liftPredicate('Tags', () => index === 0),
								share: Option.liftPredicate(item.count / busiest, () => busiest > 0),
								symbol: Option.none()
							}) satisfies NavPage
					),
					retry: screen.retry,
					wide: true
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
								pending: false
							}) satisfies DialogOptions<never>,
						onSome: note =>
							({
								actions: [
									screen.dismissDelete(Button(h), 'click').children('Cancel'),
									screen.confirmDelete(Button(h, {variant: 'danger'}), 'click', note.id).children('Delete')
								],
								body: [image(h, screen, note), h.p.children('This permanently deletes the original from Stash.')],
								dismiss: screen.dismissDelete,
								label: `Delete ${note.title}?`,
								open: true,
								pending: false
							}) satisfies DialogOptions<never>
					})
				),
				...Option.toArray(accountNotice(h, screen.accountSignOut.problem))
			)
		},
		onSome: Function.identity
	})
}
