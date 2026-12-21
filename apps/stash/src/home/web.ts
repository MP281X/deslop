import {Array, Option, Predicate} from 'effect'

import {ACTION_FAILED, failureAlert, DELETE} from '@deslop/components/components'
import {NEEDS_LOOK, RESULTS, couldNotLoad, countFormat, listTitle, noneFor, noneYetOf} from '@deslop/components/format'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {TagLink, TagRail} from '@deslop/components/web/article'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {Button, SearchInput} from '@deslop/components/web/controls'
import {Dialog, Empty, Notice} from '@deslop/components/web/feedback'
import type {DialogOptions} from '@deslop/components/web/feedback'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell, navSections} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Cell, Matched, Meta, RowTarget, Table, TableGroup, TableRow, VerdictRow} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {SEARCHING, SEARCH_LABEL, SECTIONS} from './shared.ts'

import {ALL, DELETE_IMPACT, NOTES, NOTE_WORDS, TAGS, filterBy} from '#notes/screen.ts'
import {COLUMNS, TRACKS, filterHref, image, tagHref} from '#notes/web.ts'
import {article, entry, notesTable} from '#saved/web.ts'

// What a drop on the page does, said where the list would be while it holds no note.
const DROP_CAUSE = 'Drop a link or photo anywhere on this page, or share one to Stash from your iPhone.'

const NOTES_SECTION = SECTIONS[0]

const components = webComponents<never>()

type Results = Option.Option.Value<StashScreen['home']['results']>

// What the list says with no note to show: that none is kept yet and how to keep one, or that a search found none.
export function noNotes(h: WebHost, query: Option.Option<string>) {
	return Option.match(query, {
		onNone: () => Empty(h, {cause: DROP_CAUSE, symbol: NOTES_SECTION.symbol, title: noneYetOf('notes')}),
		onSome: text => Empty(h, {symbol: STATE_SYMBOLS.search, title: noneFor('notes', text)})
	})
}

// A search lists the tags the word being typed names, each one press from filtering by it, then the notes it finds.
function searchResults(h: WebHost, screen: StashScreen, results: Results) {
	const loading = Predicate.isTagged(results.read, 'Loading')
	const nothing = Array.isReadonlyArrayEmpty(results.tags) && Array.isReadonlyArrayEmpty(results.rows)
	return [
		Predicate.isTagged(results.read, 'Failed') &&
			Notice(h, {text: `${couldNotLoad(results.read.noun)}: ${results.read.cause}`, tone: 'error'}).key('failed'),
		!nothing &&
			Table(h, {
				columns: TRACKS,
				groups: [
					Array.isReadonlyArrayNonEmpty(results.tags) &&
						TableGroup(h, {
							count: results.tags.length,
							key: 'tags',
							rows: Array.map(results.tags, tag =>
								TableRow(h, {key: `tag:${tag}`}).children(
									Cell(h, COLUMNS.name, {name: true}).children(
										Mark(h, {symbol: 'tag'}),
										RowTarget(
											h,
											{href: tagHref(screen, tag), open: link => screen.applyTag(link, ROW_OPEN, tag)},
											{label: filterBy(tag)}
										).children(Matched(h, screen.matchText(`#${tag}`))),
										Meta(h, filterBy(tag))
									),
									Cell(h, COLUMNS.picture),
									Cell(h, COLUMNS.figure)
								)
							),
							title: TAGS
						}),
					Array.isReadonlyArrayNonEmpty(results.rows) &&
						TableGroup(h, {
							count: results.rows.length,
							key: 'notes',
							rows: Array.map(results.rows, note => entry(h, note, {screen})),
							title: NOTES
						})
				],
				headless: true,
				key: 'found',
				label: RESULTS
			}),
		!Predicate.isTagged(results.read, 'Failed') &&
			nothing &&
			(loading
				? Empty(h, {busy: true, symbol: NOTES_SECTION.symbol, title: SEARCHING})
				: noNotes(h, Option.some(screen.searchText)))
	]
}

// The tags over the notes, the most used first: `All`, then each a tap from narrowing the notes to it, the one shown in the app's tint.
function tagRail(h: WebHost, screen: StashScreen) {
	const rail = screen.home.rail
	if (Array.isReadonlyArrayEmpty(rail.tags)) return undefined
	return TagRail(h, TAGS)
		.key('rail')
		.children(
			screen
				.filter(
					TagLink(h, {current: Option.isNone(rail.chosen), href: filterHref(Option.none()), label: ALL}),
					ROW_OPEN,
					Option.none()
				)
				.key('all'),
			...Array.map(rail.tags, choice =>
				screen
					.filter(
						TagLink(h, {
							current: Option.contains(rail.chosen, choice.tag),
							href: filterHref(Option.some(choice.tag)),
							label: `#${choice.tag}`,
							spoken: filterBy(choice.tag)
						}),
						ROW_OPEN,
						Option.some(choice.tag)
					)
					.key(`tag:${choice.tag}`)
			)
		)
}

// The notes beside the open note, which is the newest while none is chosen. Keeping one is a drop anywhere on the page; the bar's search finds notes by any word, `#tag` or `from:site`.
export function Stash(h: WebHost, screen: StashScreen) {
	return Option.getOrElse(shellProblem(h, components, screen), () =>
		Screen(h).children(
			Shell(h, {
				account: {
					...screen.accountSignOut,
					pending: screen.pending || screen.accountSignOut.pending,
					signIn: screen.authenticate
				},
				app: 'stash',
				back: Option.map(screen.selection.id, () => ({
					href: screen.parent,
					label: NOTES_SECTION.label,
					press: screen.selection.back,
					symbol: NOTES_SECTION.symbol
				})),
				// The note stands beside the list from the first frame: while the notes load, and whenever one is shown; a search that finds none shows none.
				beside: Predicate.isTagged(screen.notesRead, 'Loading') || Option.isSome(screen.article),
				detail: article(h, screen),
				detailKey: screen.selection.id,
				list: {
					// Its first read waits as the tag rail over rows led by their marks.
					bones: {mark: true, slots: ['rail']},
					content: () => [
						tagRail(h, screen),
						// How many notes need a look, which it opens under it with Read again in each row; nothing while none does.
						!screen.home.verdict.ok &&
							Table(h, {
								columns: TRACKS,
								groups: [
									VerdictRow(h, {
										expanded: screen.home.lookOpen,
										rows: Array.map(screen.home.look.notes, note => entry(h, note, {look: true, screen})),
										toggle: button => screen.toggleLook(button, 'click'),
										verdict: screen.home.verdict
									})
								],
								headless: true,
								key: 'verdict',
								label: NEEDS_LOOK
							}),
						...Option.match(screen.home.results, {
							onNone: () =>
								Array.isReadonlyArrayEmpty(screen.home.notes)
									? [noNotes(h, Option.none())]
									: [notesTable(h, screen.home.rows, {screen})],
							onSome: results => searchResults(h, screen, results)
						})
					],
					read: screen.notesRead,
					subtitle: screen.home.headLine,
					title: listTitle(NOTES_SECTION.label, screen.searchText)
				},
				name: 'Stash',
				notice: screen.saved,
				retry: screen.retry,
				// The bar's search finds notes by their words, their tags by #name and their sources by from:name.
				search: screen
					.searchInput(
						screen.closeSearch(
							screen.leaveSearch(
								screen.searchField(SearchInput(h, {label: SEARCH_LABEL, placeholder: SEARCH_OR_JUMP})),
								'blur'
							),
							'keydown'
						),
						'input'
					)
					.attr('name', 'search')
					.value(screen.searchText),
				sections: navSections(SECTIONS, {
					current: NOTES_SECTION.id,
					href: () => StashRoute.print(StashRoute.Home({search: {q: Option.none(), tag: Option.none()}})),
					line: () => ({figure: Option.some(countFormat.format(screen.home.notes.length)), summary: Option.none()}),
					press: () => screen.openHome
				})
			}),
			// Delete's question over the page, over the note's picture so the right one goes; closed, it stays drawn so it can fade out.
			Dialog(
				h,
				Option.match(screen.deletingRow, {
					onNone: () =>
						({
							actions: [],
							body: [],
							dismiss: screen.dismissDelete,
							label: DELETE.label,
							open: false,
							pending: false,
							text: DELETE_IMPACT
						}) satisfies DialogOptions<never>,
					onSome: note =>
						({
							actions: [
								screen.dismissDelete(Button(h), 'click').children('Cancel'),
								screen.confirmDelete(Button(h, {variant: 'danger'}), 'click', note.id).children(DELETE.label)
							],
							body: image(h, screen, note),
							dismiss: screen.dismissDelete,
							label: NOTE_WORDS.delete(note.title),
							open: true,
							pending: false,
							text: DELETE_IMPACT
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
	)
}
