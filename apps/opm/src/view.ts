import {Boolean, Equal, Function, Option} from 'effect'

import type {Components} from '@deslop/components/components'
import type {Absent, PaneLeaf, Stale, ToolbarOptions} from '@deslop/components/model'
import {accountNotice, problemScreen, shellProblem} from '@deslop/components/shell'

import type {OpmScreen} from '#app'

import {chapterEmpty, chapterSearch, toolbarOf} from '#chapters/view.ts'
import type {ChapterRow} from '#library/screen.ts'

// The index and reader keep their own native and web drawings.
export type ChapterDrawing<H, C, S> = Components<H, C, S> & {
	cover: (host: H, screen: OpmScreen, row: ChapterRow) => PaneLeaf<C>
}

export type OpmUi<H, C, S> = Components<H, C, S> & {
	// A list that keeps its scroll position while a chapter is read.
	chapters: (host: H, pane: ChapterPane) => PaneLeaf<C>
	// OPM's pixel-art mark, for the web's list header and the empty view.
	mark: string
	reader: (host: H, screen: OpmScreen, reader: NonNullable<OpmScreen['reader']>) => PaneLeaf<C>
	stage: (
		host: H,
		screen: OpmScreen,
		parts: {
			// The web index, alone when narrow or beside the reader when there is room.
			list: PaneLeaf<C> | Absent
			notice: PaneLeaf<C> | Absent
			readingNotice: {catalogue?: Stale; save?: string}
			reader: PaneLeaf<C> | Absent
			search: ReturnType<typeof chapterSearch>
			toolbar: ToolbarOptions
		}
	) => S
}

export type ChapterPane = {readonly id: string; readonly screen: OpmScreen}
const cachedPanes = new WeakMap<OpmScreen['chapters']['rows'], ChapterPane>()

export function Workspace<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	const problem = shellProblem(host, ui, screen)
	if (problem !== undefined) return problem
	if (screen.failed) return problemScreen(host, ui, {retry: screen.retry, text: 'Couldn’t load chapters'})
	return ui.stage(host, screen, {
		list: Boolean.match(!screen.native && (screen.wide || screen.reader === undefined), {
			onFalse: Function.constUndefined,
			onTrue: () => {
				if (screen.waiting) return ui.skeleton(host)
				if (screen.chapters.empty) return chapterEmpty(host, screen, ui)
				const id = `${screen.series}:library`
				const previous = cachedPanes.get(screen.chapters.rows)
				if (
					previous?.id === id &&
					previous.screen.accountGeneration === screen.accountGeneration &&
					Equal.equals(previous.screen.loadCovers, screen.loadCovers)
				) {
					return ui.chapters(host, previous)
				}
				const pane = {id, screen}
				cachedPanes.set(screen.chapters.rows, pane)
				return ui.chapters(host, pane)
			}
		}),
		notice: accountNotice(host, ui, screen.accountSignOut.problem),
		reader: Option.getOrUndefined(
			Option.map(Option.fromUndefinedOr(screen.reader), reader => ui.reader(host, screen, reader))
		),
		readingNotice: {
			...(screen.stale && {catalogue: {retry: screen.retryCatalogue, text: 'Chapters may be out of date'}}),
			...(screen.saveProblem !== undefined && {save: screen.saveProblem})
		},
		search: chapterSearch(screen),
		toolbar: {actions: toolbarOf(screen), choose: screen.choose}
	})
}
