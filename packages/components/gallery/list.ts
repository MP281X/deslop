import {Array, Boolean, Function, Option} from 'effect'

import {detailBody, detailFigure, mark, now, readings, restarts} from '#gallery/data.ts'
import {closeReader, dismissSheet, togglePending} from '#gallery/selection.ts'
import type {GalleryView} from '#gallery/selection.ts'
import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf, RowActions, Selection} from '#src/shared/model.ts'

export type GalleryDraw<Content> = {
	action: (label: string, message: typeof closeReader | typeof dismissSheet | typeof togglePending) => PaneLeaf<Content>
	reader: (detail: readonly Content[], closer: PaneLeaf<Content>) => Content
	sheetBody: () => PaneLeaf<Content>
}

// What a service's menu and swipe offer, each item naming its row.
function serviceActions(id: string, choose: RowActions['choose']) {
	return {
		choose,
		items: [
			{id: `restart:${id}`, label: 'Restart', symbol: 'arrow.clockwise'},
			{id: `logs:${id}`, label: 'Logs', symbol: 'doc.text'},
			{destructive: true, id: `stop:${id}`, label: 'Stop', symbol: 'stop.fill'}
		],
		swipe: `restart:${id}`
	} satisfies RowActions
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
			cover: Boolean.match(item.problem === undefined, {
				onFalse: () => ui.chip(h, {problem: true, symbol: 'exclamationmark.circle'}),
				onTrue: () => ui.chip(h, {image: {pixel: true, source: mark}})
			}),
			item,
			muted: item.id === 't3',
			select: options.selection.select,
			trailing: Boolean.match(wide && item.id === 'duo-preview', {
				onFalse: Function.constUndefined,
				onTrue: () => ui.metric(h, {leading: ui.sparkline(h, readings, now), value: item.trailing ?? '', wide: true})
			})
		})
	)
}

function galleryList<H, C, S>(h: H, options: GalleryView, ui: Components<H, C, S>, render: GalleryDraw<C>) {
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
				summary: 'peak 1.4% · mean 0.6%',
				title: 'CPU · last hour',
				unit: '%'
			}),
			ui.caption(h, Option.match(row, {onNone: Function.constant('13 services'), onSome: detailFigure}))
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
			body: render.sheetBody(),
			dismiss: options.dismiss,
			height: 0.42,
			label: 'Paste a link',
			open: options.sheetOpen,
			pending: options.pending,
			toolbar: options.sheetToolbar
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
