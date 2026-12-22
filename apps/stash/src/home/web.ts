import {Array, Option, Predicate, pipe} from 'effect'

import {ACTION_FAILED, failureAlert} from '@deslop/components/components'
import {NEEDS_LOOK, RESULTS, countFormat, listTitle, noneFor, noneYetOf} from '@deslop/components/format'
import type {MenuItem} from '@deslop/components/model'
import {paneProblem} from '@deslop/components/panes'
import {STATE_SYMBOLS} from '@deslop/components/sections'
import {shellProblem} from '@deslop/components/shell'
import {TagLink, TagRail} from '@deslop/components/web/article'
import {accountNotice, failureToast, webComponents} from '@deslop/components/web/components'
import {SearchInput} from '@deslop/components/web/controls'
import {Empty, Notice, UndoToast} from '@deslop/components/web/feedback'
import {List} from '@deslop/components/web/list'
import {ROW_OPEN} from '@deslop/components/web/menu'
import type {WebHost} from '@deslop/components/web/page'
import {SEARCH_OR_JUMP, Screen, Shell, navSections} from '@deslop/components/web/shell'
import {Mark} from '@deslop/components/web/status'
import {Cell, Matched, Meta, RowTarget, Table, TableRow, VerdictRow} from '@deslop/components/web/table'

import type {StashScreen} from '#app'
import {StashRoute} from '#reads'

import {SEARCHING, SEARCH_LABEL, SECTIONS} from './shared.ts'

import {ALL, NOTES, TAGS, filterBy} from '#notes/screen.ts'
import {COLUMNS, ROW_HEIGHT, TRACKS, filterHref, tagHref} from '#notes/web.ts'
import {article, entry, noteActions, notesList} from '#saved/web.ts'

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
	const problem = paneProblem(results.read)
	const nothing = Array.isReadonlyArrayEmpty(results.tags) && Array.isReadonlyArrayEmpty(results.rows)
	// Each a press from filtering by it.
	const tags = Array.map(results.tags, tag => ({
		draw: () =>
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
			),
		id: `tag:${tag}`,
		items: Array.empty<MenuItem>,
		label: filterBy(tag)
	}))
	const notes = Array.map(results.rows, note => ({
		draw: () => entry(h, note, {screen}),
		id: note.id,
		items: () => noteActions(screen, note),
		label: note.title
	}))
	return [
		...Option.match(problem, {
			onNone: Array.empty,
			onSome: found => [Notice(h, {text: `${found.title}: ${found.cause}`, tone: 'error'}).key('failed')]
		}),
		!nothing &&
			List(h, {
				columns: TRACKS,
				current: Option.map(screen.article, shown => shown.note.id),
				groups: [
					{count: results.tags.length, key: 'tags', rows: tags, title: TAGS},
					{count: results.rows.length, key: 'notes', rows: notes, title: NOTES}
				],
				key: 'found',
				label: RESULTS,
				menu: found => ({choose: screen.rowChoice, items: found.items(), label: found.label}),
				row: found => found.draw(),
				rowHeight: ROW_HEIGHT
			}),
		Option.isNone(problem) &&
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
								// Its rows share the table's columns, whose gaps come out of a fixed width.
								columns: [
									COLUMNS.name,
									{...COLUMNS.picture, width: 'max-content'},
									{...COLUMNS.figure, width: 'max-content'}
								],
								groups: [
									VerdictRow(h, {
										expanded: screen.home.lookOpen,
										rows:
											screen.home.lookOpen &&
											Array.map(screen.home.look.notes, note => entry(h, note, {look: true, screen})),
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
									: [notesList(h, screen.home.rows, {screen})],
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
			Option.getOrUndefined(
				pipe(
					// Undo first, since only it runs out; a failure waits its few seconds.
					Option.map(screen.undo, offer => UndoToast(h, offer)),
					Option.orElse(() =>
						Option.map(screen.actionProblem, cause =>
							failureToast(h, failureAlert({cause, dismiss: screen.dismissProblem, title: ACTION_FAILED}))
						)
					),
					Option.orElse(() => accountNotice(h, screen.accountSignOut))
				)
			)
		)
	)
}
