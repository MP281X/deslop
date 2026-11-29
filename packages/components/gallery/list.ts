import {Array, Boolean, Function, Option} from 'effect'

import {detailBody, jobs, mark, now, readings, restarts} from '#gallery/data.ts'
import {closeReader, dismissSheet, togglePending} from '#gallery/selection.ts'
import type {GalleryView} from '#gallery/selection.ts'
import type {Components} from '#src/shared/components.ts'
import type {PaneLeaf, RowData, Selection} from '#src/shared/model.ts'

export type GalleryDraw<Content> = {
	action: (label: string, message: typeof closeReader | typeof dismissSheet | typeof togglePending) => PaneLeaf<Content>
	reader: (detail: readonly Content[], closer: PaneLeaf<Content>) => Content
	sheetBody: () => PaneLeaf<Content>
}

function isJob(item: RowData) {
	return Array.some(jobs, job => job.id === item.id)
}

function galleryRows<H, C, S>(
	h: H,
	options: GalleryView,
	ui: Components<H, C, S>,
	activeId: Selection['id'],
	wide: boolean,
	items: readonly RowData[]
) {
	return Array.map(items, item =>
		ui.row(h, {
			active: activeId === item.id,
			cover: Boolean.match(isJob(item), {
				onFalse: () => ui.chip(h, {image: {pixel: true, source: mark}}),
				onTrue: () => ui.chip(h, {problem: item.problem !== undefined, symbol: 'clock'})
			}),
			item,
			muted: item.id === 't3',
			select: options.selection.select,
			trailing: Boolean.match(wide && item.id === 'minecraft', {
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
				line: Option.match(row, {onNone: Function.constant('13 services'), onSome: detailBody}),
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
			ui.section(
				h,
				'Details',
				ui.view(
					h,
					{},
					Array.map(
						[
							{
								id: 'memory',
								title: 'Memory',
								trailing: Option.match(row, {
									onNone: Function.constant('18.2 GiB'),
									onSome: item => item.trailing ?? '—'
								})
							},
							{id: 'load', title: 'Load', trailing: '0.46 · 0.41 · 0.38'},
							{id: 'reach', title: 'Reach', trailing: 'Tailnet'}
						],
						fact => ui.row(h, {active: false, item: {...fact, line: ''}})
					)
				)
			)
		]
	}

	return {
		defaultId: options.defaultId,
		detail: detail(),
		detailToolbar: options.detailToolbar,
		empty: ui.empty(h, {line: 'No matching services', mark, press: options.selection.back}),
		list: Boolean.match(Array.isReadonlyArrayEmpty(options.rows), {
			onFalse: () => (activeId: Selection['id'], wide: boolean) => [
				ui.section(
					h,
					'Jobs',
					ui.view(h, {}, galleryRows(h, options, ui, activeId, wide, Array.filter(options.rows, isJob)))
				),
				ui.section(
					h,
					'Services',
					ui.view(
						h,
						{},
						galleryRows(
							h,
							options,
							ui,
							activeId,
							wide,
							Array.filter(options.rows, item => !isJob(item))
						)
					)
				)
			],
			onTrue: Function.constUndefined
		}),
		loading: options.loading,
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
				[ui.headline(h, {line: 'The app draws this edge-to-edge screen.', title: 'Reader'})],
				render.action('Close reader', closeReader)
			)
		})
	}
	return ui.listDetail(h, galleryList(h, options, ui, render))
}
