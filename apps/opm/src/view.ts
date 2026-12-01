import {Array, Boolean, Equal} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneLeaf, Stale, ToolbarOptions} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'
import {styles} from '@deslop/components/styles'

import type {OpmScreen} from '#app'

import {SERIES_NAMES} from '#chapters/contract.ts'
import type {ChapterRow} from '#chapters/shared.ts'
import {chapterEmpty, chapterGrid, chapterRows, chapterSearch, toolbarOf} from '#chapters/view.ts'

// The pieces the hosts draw differently: the covers and their grid, the reader's pages, the notices and how the library, the reader and the list beside it sit in the page.
export type ChapterDrawing<H, C, S> = Components<H, C, S> & {
	chapterSwipe?: true
	cover: (host: H, screen: OpmScreen, row: ChapterRow) => PaneLeaf<C>
	grid: (host: H, screen: OpmScreen, tiles: readonly PaneLeaf<C>[]) => PaneLeaf<C>
	tile: (host: H, screen: OpmScreen, row: ChapterRow) => PaneLeaf<C>
}

export type OpmUi<H, C, S> = ChapterDrawing<H, C, S> &
	Components<H, C, S> & {
		// A list that keeps its scroll position while a chapter is read.
		chapters: (host: H, pane: ChapterPane) => PaneLeaf<C>
		// OPM's pixel-art mark, for the web's list header and the empty view.
		mark: string
		reader: (host: H, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) => PaneLeaf<C>
		stage: (
			host: H,
			screen: OpmScreen,
			parts: {
				// The chapters' page, drawn where it fits: alone, or under the reader pushed over it.
				library: SearchableLibrary<C>
				// The chapters beside the reader, while the page is wide and the list shown.
				list: PaneLeaf<C> | Absent
				notice: PaneLeaf<C> | Absent
				readingNotice: {catalogue?: Stale; save?: string}
				reader: PaneLeaf<C> | Absent
				toolbar: ToolbarOptions
			}
		) => S
	}

export type SearchableLibrary<C> = ListOptions<C> & {search: ReturnType<typeof chapterSearch>}

export type ChapterPane = {
	readonly active: boolean
	readonly grid: boolean
	readonly id: string
	readonly screen: OpmScreen
}
const cachedPanes = new WeakMap<OpmScreen['chapters']['rows'], ChapterPane>()

function chapterPane(screen: OpmScreen, options: Omit<ChapterPane, 'screen'>) {
	const previous = cachedPanes.get(screen.chapters.rows)
	if (
		previous !== undefined &&
		previous.id === options.id &&
		previous.active === options.active &&
		previous.grid === options.grid &&
		(!options.grid || previous.screen.width === screen.width) &&
		previous.screen.accountGeneration === screen.accountGeneration &&
		Equal.equals(previous.screen.loadCovers, screen.loadCovers)
	) {
		return previous
	}
	const pane = {...options, screen}
	cachedPanes.set(screen.chapters.rows, pane)
	return pane
}

export function chapterContents<H, C, S>(host: H, ui: ChapterDrawing<H, C, S>, pane: ChapterPane) {
	if (pane.grid) return chapterGrid(host, pane.screen, ui)
	return chapterRows(host, pane.screen, ui)
}

// The problem that takes the page's place: a sign-in or refusal the shell found, a route that is not one, or chapters that did not load.
function problemOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (!screen.failed) return undefined
	return problemScreen(host, ui, {retry: screen.retry, text: 'Couldn’t load chapters'})
}

function readerOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	if (screen.reader === undefined) return undefined
	return ui.reader(host, screen, screen.reader)
}

// The chapters: a grid of covers where the page is wide, else the rows of one section; the shared loading and empty views stand in while they are not known.
function libraryOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	return {
		list: {
			empty: chapterEmpty(host, screen, ui),
			leading: ui.image(host, {pixel: true, size: 22, source: ui.mark}),
			rows: Boolean.match(screen.chapters.empty, {
				onFalse: () => (_active: unknown, wide: boolean) =>
					ui.chapters(
						host,
						chapterPane(screen, {
							active: !screen.waiting && screen.reader === undefined,
							grid: wide,
							id: `${screen.series}:library`
						})
					),
				onTrue: () => {
					if (screen.chapters.query === '') return undefined
					return () => chapterEmpty(host, screen, ui)
				}
			}),
			state: Boolean.match(screen.waiting, {
				onFalse: () =>
					Boolean.match(screen.stale, {
						onFalse: () => ({state: 'ready'}),
						onTrue: () => ({retry: screen.retryCatalogue, state: 'stale', text: 'Chapters may be out of date'})
					}),
				onTrue: () => ({state: 'loading'})
			}),
			title: 'OPM',
			toolbar: {actions: Array.filter(toolbarOf(screen), action => action.repeatsList === true), choose: screen.choose},
			top: ui.view(host, {style: {paddingBottom: 8}}, [ui.text(host, styles.heading, SERIES_NAMES[screen.series])])
		},
		search: chapterSearch(screen),
		selection: screen.selection
	} satisfies SearchableLibrary<C>
}

function besideOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	if (screen.reader === undefined || !screen.wide || screen.listHidden) return undefined
	if (screen.waiting) return ui.skeleton(host)
	if (screen.chapters.empty) return chapterEmpty(host, screen, ui)
	return ui.chapters(host, chapterPane(screen, {active: true, grid: false, id: `${screen.series}:beside`}))
}

export function Workspace<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	const problem = problemOf(host, screen, ui)
	if (problem !== undefined) return problem
	return ui.stage(host, screen, {
		library: libraryOf(host, screen, ui),
		list: besideOf(host, screen, ui),
		notice: accountNotice(host, ui, screen.accountSignOut.problem),
		reader: readerOf(host, screen, ui),
		readingNotice: {
			...(screen.stale && {catalogue: {retry: screen.retryCatalogue, text: 'Chapters may be out of date'}}),
			...(screen.saveProblem !== undefined && {save: screen.saveProblem})
		},
		toolbar: {actions: toolbarOf(screen), choose: screen.choose}
	})
}
