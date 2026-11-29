import {Array, Boolean, Function, Option} from 'effect'

import {detailBody, detailFigure, logLines, mark, now, readings, restarts, rows} from '#gallery/data.ts'
import {closeReader, dismissSheet, serviceItems, togglePending} from '#gallery/selection.ts'
import type {GalleryView} from '#gallery/selection.ts'
import {ruler} from '#src/shared/chart.ts'
import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf, RowActions, RowData, Selection} from '#src/shared/model.ts'

export type GalleryDraw<Content> = {
	action: (label: string, message: typeof closeReader | typeof dismissSheet | typeof togglePending) => PaneLeaf<Content>
	reader: (detail: readonly Content[], closer: PaneLeaf<Content>) => Content
	sheetBody: () => PaneLeaf<Content>
}

// What a service's menu and swipe offer, each item naming its row.
function serviceActions(id: string, choose: RowActions['choose']) {
	return {choose, items: serviceItems(id), swipe: `restart:${id}`} satisfies RowActions
}

// A Mail-style row carries its picture at the trailing edge, any other row its chip at the leading edge.
function galleryCover<H, C, S>(h: H, item: RowData, ui: Components<H, C, S>) {
	if (item.problem !== undefined) return ui.chip(h, {problem: true, symbol: 'exclamationmark.circle'})
	if (item.overline !== undefined) return undefined
	return ui.chip(h, {image: {pixel: true, source: mark}})
}

function galleryTrailing<H, C, S>(h: H, item: RowData, ui: Components<H, C, S>, wide: boolean) {
	if (item.overline !== undefined) return ui.chip(h, {image: {pixel: true, source: mark}, size: 56})
	if (wide && item.id === 'duo-preview') {
		return ui.metric(h, {leading: ui.sparkline(h, readings, now), value: item.trailing ?? '', wide: true})
	}
	return undefined
}

function galleryRows<H, C, S>(
	h: H,
	options: GalleryView,
	ui: Components<H, C, S>,
	activeId: Selection['id'],
	wide: boolean
) {
	return Array.map(options.rows, item =>
		ui.row(h, {
			actions: serviceActions(item.id, options.toolbar.choose),
			active: activeId === item.id,
			cover: galleryCover(h, item, ui),
			item,
			mono: item.id === 'api-key',
			muted: item.id === 't3',
			select: options.selection.select,
			trailing: galleryTrailing(h, item, ui, wide)
		})
	)
}

function galleryList<H, C, S>(h: H, options: GalleryView, ui: Components<H, C, S>, render: GalleryDraw<C>) {
	// The service whose logs the sheet shows, when a menu's Logs opened it.
	const logged = Option.flatMap(Option.fromUndefinedOr(options.logsFor), id =>
		Array.findFirst(rows, row => row.id === id)
	)

	function detail() {
		if (options.loading || options.listOnly) return undefined
		const row = Option.fromUndefinedOr(options.selected)
		return [
			ui.headline(h, {
				dot: Option.getOrUndefined(Option.map(row, item => item.problem?.status)),
				lead: ui.chip(h, {image: {pixel: true, source: mark}, size: 56}),
				line: Option.match(row, {
					onNone: Function.constant('Machine overview stays beside the list.'),
					onSome: detailBody
				}),
				title: Option.match(row, {onNone: Function.constant('Worker'), onSome: item => item.title})
			}),
			ui.history(h, {
				empty: 'No CPU readings in the last hour',
				now,
				readings,
				restarts,
				ruler,
				summary: 'peak 1.4% · mean 0.6%',
				title: 'CPU · last hour',
				unit: '%'
			}),
			ui.caption(h, Option.match(row, {onNone: Function.constant(`${rows.length} services`), onSome: detailFigure}))
		]
	}

	return {
		defaultId: options.defaultId,
		detail: detail(),
		detailToolbar: options.detailToolbar,
		empty: ui.empty(h, {line: 'No matching services', mark, press: options.clear}),
		header: ui.caption(h, 'On this worker'),
		list: Boolean.match(Array.isReadonlyArrayEmpty(options.rows), {
			onFalse: () => (activeId: Selection['id'], wide: boolean) =>
				ui.section(h, 'Today', ui.view(h, {}, galleryRows(h, options, ui, activeId, wide))),
			onTrue: Function.constUndefined
		}),
		loading: options.loading,
		mark,
		name: 'Deploy',
		selection: options.selection,
		sheet: {
			actions: Boolean.match(options.pending, {
				onFalse: () => [render.action('Hold open', togglePending), render.action('Done', dismissSheet)],
				onTrue: () => render.action('Allow dismissal', togglePending)
			}),
			body: Option.match(logged, {onNone: () => render.sheetBody(), onSome: row => ui.logs(h, logLines(row))}),
			dismiss: options.dismiss,
			height: 0.42,
			label: Option.match(logged, {onNone: Function.constant('Paste a link'), onSome: row => `Logs · ${row.title}`}),
			open: options.sheetOpen,
			pending: options.pending,
			toolbar: Option.match(logged, {onNone: () => options.sheetToolbar, onSome: Function.constUndefined})
		},
		toolbar: options.toolbar
	}
}

export function renderGallery<H, C, S>(h: H, options: GalleryView, ui: Components<H, C, S>, render: GalleryDraw<C>) {
	if (options.reader) {
		return ui.layout(h, {
			content: render.reader(
				[ui.headline(h, {line: 'The app draws this edge-to-edge screen.', title: 'Reader'}), ui.caption(h, '1 / 1')],
				render.action('Close reader', closeReader)
			)
		})
	}
	return ui.listDetail(h, galleryList(h, options, ui, render))
}
