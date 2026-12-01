import {Array, Boolean, Function, Number} from 'effect'

import type {ToolbarAction} from '@deslop/components/model'
import {colors} from '@deslop/components/styles'

import type {OpmScreen} from '#app'
import type {ChapterDrawing, OpmUi} from '#view'

import type {ChapterRow} from './shared.ts'

export function chapterSearch(screen: OpmScreen) {
	return {clear: screen.clearSearch, input: screen.searchInput, label: 'Search', value: screen.searchText}
}

export function chapterEmpty<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	const line = Boolean.match(screen.chapters.query === '', {
		onFalse: Function.constant('No chapters match'),
		onTrue: Function.constant('No chapters')
	})
	return ui.empty(host, {line, mark: ui.mark})
}

// The toolbar: the reader's page turns and list, the series menu, and the way out.
export function toolbarOf(screen: OpmScreen): readonly ToolbarAction[] {
	const menu = Array.map(screen.seriesChoices, choice => ({
		checked: choice.checked,
		id: choice.series,
		label: choice.title
	}))
	return Array.filter(
		[
			screen.reader !== undefined && {id: 'back', label: 'Back', symbol: 'chevron.left'},
			screen.reader !== undefined &&
				screen.wide && {
					id: 'sidebar',
					label: Boolean.match(screen.listHidden, {
						onFalse: Function.constant('Hide list'),
						onTrue: Function.constant('Show list')
					}),
					symbol: 'sidebar.left'
				},
			screen.next && {id: 'next-page', label: 'Next page', symbol: 'chevron.left'},
			screen.previous && {id: 'previous-page', label: 'Previous page', symbol: 'chevron.right'},
			{id: 'series', label: 'Series', menu, repeatsList: true, symbol: 'books.vertical'},
			screen.signOut && {
				disabled: screen.busy,
				id: 'sign-out',
				label: 'Sign out',
				repeatsList: true,
				symbol: 'rectangle.portrait.and.arrow.right'
			}
		] satisfies readonly (ToolbarAction | boolean)[],
		action => action !== false
	)
}

// The grid of covers: as many columns as fit the width at 180 pt or more, and each tile's width.
export function gridOf(width: number) {
	const columns = Number.max(2, Math.floor((width - 32 + 14) / (180 + 14)))
	return {columns, tile: Number.max(0, Math.floor((width - 32 - 14 * (columns - 1)) / columns))}
}

function trailingOf<H, C, S>(host: H, ui: ChapterDrawing<H, C, S>, progress: ChapterRow['progress']) {
	if (progress === undefined) return undefined
	return ui.text(host, {color: colors.accent.opm, fontSize: 15, lineHeight: 20}, progress.text)
}

// The chapters as the rows of one section; the progress of a chapter in hand reads in the hue.
export function chapterRows<H, C, S>(host: H, screen: OpmScreen, ui: ChapterDrawing<H, C, S>) {
	return ui.section(
		host,
		'',
		ui.view(
			host,
			{},
			Array.map(screen.chapters.rows, row =>
				ui.row(host, {
					...(ui.chapterSwipe === true &&
						row.mark !== undefined && {actions: {choose: screen.choose, items: [row.mark], swipe: row.mark.id}}),
					active: row.active,
					cover: ui.cover(host, screen, row),
					item: row.data,
					muted: row.muted,
					select: screen.selection.select,
					trailing: trailingOf(host, ui, row.progress)
				})
			)
		)
	)
}

// The chapters as a grid of covers.
export function chapterGrid<H, C, S>(host: H, screen: OpmScreen, ui: ChapterDrawing<H, C, S>) {
	return ui.grid(
		host,
		screen,
		Array.map(screen.chapters.rows, row => ui.tile(host, screen, row))
	)
}
