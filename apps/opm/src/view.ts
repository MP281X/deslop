import {Array, Boolean, Function} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, ListOptions, PaneLeaf, Press, ToolbarOptions} from '@deslop/components/model'

import type {OpmScreen} from '#app'

import type {ChapterRow} from '#chapters/screen.ts'
import {chapterGrid, chapterRows, toolbarOf} from '#chapters/view.ts'

// The pieces the hosts draw differently: the covers and their grid, the reader's pages, the notices and how the library, the reader and the list beside it sit in the page.
export type OpmUi<H, C, S> = Components<H, C, S> & {
	// A list that keeps its scroll position while a chapter is read.
	chapters: (host: H, screen: OpmScreen, options: {active: boolean; id: string}, content: PaneLeaf<C>) => PaneLeaf<C>
	cover: (host: H, screen: OpmScreen, row: ChapterRow) => PaneLeaf<C>
	grid: (host: H, screen: OpmScreen, tiles: readonly PaneLeaf<C>[]) => PaneLeaf<C>
	// The actions of a problem: the way back, and the retry and sign-in the page draws as its own control and link.
	leave: (host: H, label: string, press: Press) => PaneLeaf<C>
	// OPM's pixel-art mark, for the web's list header and the empty view.
	mark: string
	native: boolean
	problem: (host: H, text: string, actions: readonly PaneLeaf<C>[]) => PaneLeaf<C>
	retry: (host: H, label: string, press: Press) => PaneLeaf<C>
	reader: (host: H, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) => PaneLeaf<C>
	signIn: (host: H, label: string, press: Press) => PaneLeaf<C>
	stage: (
		host: H,
		screen: OpmScreen,
		parts: {
			// The chapters' page, drawn where it fits: alone, or under the reader pushed over it.
			library: ListOptions<C>
			// The chapters beside the reader, while the page is wide and the list shown.
			list: PaneLeaf<C> | Absent
			problem: PaneLeaf<C> | Absent
			reader: PaneLeaf<C> | Absent
			toolbar: ToolbarOptions
		}
	) => S
	tile: (host: H, screen: OpmScreen, row: ChapterRow) => PaneLeaf<C>
}

// The problem that takes the page's place: a sign-in or refusal the shell found, a route that is not one, or chapters that did not load.
function problemOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	if (screen.problem === undefined) {
		if (!screen.failed) return undefined
		return ui.problem(host, 'Couldn’t load chapters', [ui.retry(host, 'Retry', screen.retry)])
	}
	if (screen.problem.back) {
		return ui.problem(host, screen.problem.text, [ui.leave(host, 'Back to chapters', screen.selection.back)])
	}
	if (!screen.problem.signIn) return ui.problem(host, screen.problem.text, [])
	function text() {
		if (screen.problem?.signInFailed === true) return screen.problem.text
		if (screen.signOutProblem !== undefined) return screen.signOutProblem
		if (screen.signingIn) return 'Signing in…'
		return 'Sign in to read chapters'
	}
	return ui.problem(
		host,
		text(),
		Boolean.match(screen.signingIn, {
			onFalse: () => [ui.signIn(host, 'Sign in', screen.authenticate)],
			onTrue: () => Array.empty<PaneLeaf<C>>()
		})
	)
}

function readerOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	if (screen.reader === undefined) return undefined
	return ui.reader(host, screen, screen.reader)
}

// The chapters: a grid of covers where the page is wide, else the rows of one section; the shared loading and empty views stand in while they are not known.
function libraryOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	return {
		empty: ui.empty(host, {line: 'No chapters', mark: ui.mark}),
		list: Boolean.match(screen.chapters.empty, {
			onFalse: () => (_active: unknown, wide: boolean) =>
				ui.chapters(
					host,
					screen,
					{active: !screen.waiting, id: `${screen.series}:library`},
					Boolean.match(wide, {
						onFalse: () => chapterRows(host, screen, ui),
						onTrue: () => chapterGrid(host, screen, ui)
					})
				),
			onTrue: Function.constUndefined
		}),
		loading: screen.waiting,
		mark: ui.mark,
		name: 'OPM',
		selection: screen.selection,
		toolbar: {
			actions: Array.filter(
				toolbarOf(screen, ui.native),
				action => action.id === 'series' || action.id === 'retry' || action.id === 'sign-out'
			),
			choose: screen.choose
		}
	} satisfies ListOptions<C>
}

function besideOf<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	if (screen.reader === undefined || !screen.wide || screen.listHidden) return undefined
	if (screen.waiting) return ui.skeleton(host)
	if (screen.chapters.empty) return ui.empty(host, {line: 'No chapters', mark: ui.mark})
	return ui.chapters(host, screen, {active: true, id: `${screen.series}:beside`}, chapterRows(host, screen, ui))
}

export function Workspace<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	const problem = problemOf(host, screen, ui)
	const shown = problem === undefined
	return ui.stage(host, screen, {
		library: libraryOf(host, screen, ui),
		list: Boolean.match(shown, {onFalse: Function.constUndefined, onTrue: () => besideOf(host, screen, ui)}),
		problem,
		reader: Boolean.match(shown, {onFalse: Function.constUndefined, onTrue: () => readerOf(host, screen, ui)}),
		toolbar: {actions: toolbarOf(screen, ui.native), choose: screen.choose}
	})
}
