import {Array, Boolean, Function, Number} from 'effect'

import type {ToolbarAction} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'

import type {OpmScreen} from '#app'
import type {OpmUi} from '#view'

import type {ChapterRow} from './screen.ts'

// The toolbar: the reader's page turns and list, the series menu, and what the iPhone draws beside it.
export function toolbarOf(screen: OpmScreen, native: boolean): readonly ToolbarAction[] {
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
			{
				id: 'series',
				label: 'Series',
				menu: Boolean.match(!native && screen.signOut, {
					onFalse: () => menu,
					onTrue: () => [...menu, {disabled: screen.busy, id: 'sign-out', label: 'Sign out'}]
				}),
				symbol: 'books.vertical'
			},
			screen.stale && {id: 'retry', label: 'Out of date. Retry', symbol: 'exclamationmark.circle'},
			native &&
				screen.signOut && {
					disabled: screen.busy,
					id: 'sign-out',
					label: 'Sign out',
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

function trailingOf<H, C, S>(host: H, ui: OpmUi<H, C, S>, progress: ChapterRow['progress']) {
	if (progress === undefined) return undefined
	return ui.text(host, {color: hues.opm, fontSize: 15, lineHeight: 20}, progress.text)
}

// The chapters as the rows of one section; the progress of a chapter in hand reads in the hue.
export function chapterRows<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	return ui.section(
		host,
		'',
		ui.view(
			host,
			{},
			Array.map(screen.chapters.rows, row =>
				ui.row(host, {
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
export function chapterGrid<H, C, S>(host: H, screen: OpmScreen, ui: OpmUi<H, C, S>) {
	return ui.grid(
		host,
		screen,
		Array.map(screen.chapters.rows, row => ui.tile(host, screen, row))
	)
}
