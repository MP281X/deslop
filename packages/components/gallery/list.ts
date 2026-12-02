import {Array, Boolean, Function, Option} from 'effect'

import {detailBody, detailFigure, logLines, mark, now, readings, restarts, rows} from '#gallery/data.ts'
import {closeReader, dismissSheet, serviceItems, togglePending} from '#gallery/selection.ts'
import type {GalleryView} from '#gallery/selection.ts'
import {ruler} from '#src/shared/chart.ts'
import type {Components} from '#src/shared/components.ts'
import type {ListOptions, PaneLeaf, RowActions, Selection} from '#src/shared/model.ts'

export type GalleryDraw<Content> = {
	action: (label: string, message: typeof closeReader | typeof dismissSheet | typeof togglePending) => PaneLeaf<Content>
	reader: (detail: readonly Content[], closer: PaneLeaf<Content>) => Content
	sheetBody: () => PaneLeaf<Content>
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
	// The service whose logs the sheet shows, when a menu's Logs opened it.
	const logged = Option.flatMap(Option.fromUndefinedOr(options.logsFor), id =>
		Array.findFirst(rows, row => row.id === id)
	)

	return ui.listDetail(h, {
		defaultId: options.defaultId,
		detail: Boolean.match(options.listOnly, {
			onFalse: () => ({
				content: [
					ui.history(h, {
						empty: 'No CPU readings in the last hour',
						now,
						pointKey: 'cpu',
						pointLabel: 'CPU',
						readings,
						restarts,
						ruler,
						summary: 'peak 1.4% · mean 0.6%',
						title: 'CPU · last hour',
						unit: '%'
					}),
					ui.caption(
						h,
						Option.match(Option.fromUndefinedOr(options.selected), {
							onNone: Function.constant(`${rows.length} services`),
							onSome: detailFigure
						})
					)
				],
				heading: {
					leading: ui.chip(h, {image: {pixel: true, source: mark}, size: 56}),
					subtitle: Option.match(Option.fromUndefinedOr(options.selected), {
						onNone: Function.constant('Machine overview stays beside the list.'),
						onSome: detailBody
					}),
					title: options.selected?.title ?? 'Worker'
				},
				state: {
					state: Boolean.match(options.loading, {
						onFalse: Function.constant('ready'),
						onTrue: Function.constant('loading')
					})
				},
				toolbar: {actions: options.detailToolbar, choose: options.toolbar.choose}
			}),
			onTrue: Function.constUndefined
		}),
		list: {
			empty: ui.empty(h, {line: 'No matching services', mark, press: options.clear}),
			leading: ui.image(h, {pixel: true, size: 28, source: mark}),
			rows: Boolean.match(Array.isReadonlyArrayEmpty(options.rows), {
				onFalse: () => (activeId: Selection['id'], wide: boolean) =>
					ui.section(
						h,
						'Today',
						ui.view(
							h,
							{},
							Array.map(options.rows, item =>
								ui.row(h, {
									actions: {
										choose: options.toolbar.choose,
										items: serviceItems(item.id),
										swipe: `restart:${item.id}`
									} satisfies RowActions,
									active: activeId === item.id,
									cover: Boolean.match(item.problem !== undefined, {
										onFalse: () => {
											if (item.overline === undefined) return ui.chip(h, {image: {pixel: true, source: mark}})
											return undefined
										},
										onTrue: () => ui.chip(h, {problem: true, symbol: 'exclamationmark.circle'})
									}),
									item,
									mono: item.id === 'api-key',
									muted: item.id === 't3',
									select: options.selection.select,
									trailing: Boolean.match(item.overline !== undefined, {
										onFalse: () => {
											if (wide && item.id === 'duo-preview') {
												return ui.metric(h, {trend: {now, readings}, value: item.trailing ?? '', wide: true})
											}
											return undefined
										},
										onTrue: () => ui.chip(h, {image: {pixel: true, source: mark}, size: 56})
									})
								})
							)
						)
					),
				onTrue: Function.constUndefined
			}),
			state: {
				state: Boolean.match(options.loading, {
					onFalse: Function.constant('ready'),
					onTrue: Function.constant('loading')
				})
			},
			title: 'Deploy',
			toolbar: options.toolbar,
			top: ui.caption(h, 'On this worker')
		},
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
		}
	} satisfies ListOptions<C>)
}
