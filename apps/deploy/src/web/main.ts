import {Array, Effect, Function, Layer, Number, Option, Queue, Stream, pipe} from 'effect'

import {Mount, Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import type {PaletteAction, PaneLeaf, ToolbarOptions} from '@deslop/components/model'
import {ListFilter} from '@deslop/components/native/list-filter'
import {hues} from '@deslop/components/styles'
import {ListDetail} from '@deslop/components/web'
import {FactStrip, MachineTable, ProcessTable, webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {OpenUrl} from '@deslop/runtime/client/shell'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {DeployApp} from '#app'
import {DeployRoute, layerDeploy} from '#reads'
import {Workspace} from '#view'
import type {DeployUi, SiteRow} from '#view'

import {splitAction} from '#app-detail/screen.ts'
import {tracesSite} from '#app-detail/view.ts'
import {filteredInventory, listRows} from '#inventory/view.ts'
import {ProcessPoint, WebProcessHistory} from '#process-history/view.ts'
import {Message} from '#workspace/screen.ts'

const WatchLogPane = Mount.makeStream('DeployLogPane', {args: {}}, () => {
	const wide = matchMedia('(min-width: 3000px)')
	function visibility() {
		return Message.LogPane({visible: wide.matches && !document.hidden})
	}
	return pipe(
		Stream.fromEventListener(wide, 'change'),
		Stream.merge(Stream.fromEventListener(document, 'visibilitychange')),
		Stream.map(visibility),
		changes => Stream.concat(Stream.fromEffect(Effect.sync(visibility)), changes)
	)
})

const Pointer = Mount.makeStream('DeployProcessPointer', {}, (node: unknown) =>
	Stream.callback<typeof ProcessPoint.Type>(out =>
		Effect.acquireRelease(
			Effect.sync(() => {
				if (!(node instanceof HTMLElement)) throw new TypeError('Expected an HTML chart')
				const plot = node
				function move(event: PointerEvent) {
					if (!event.isPrimary) return
					const rect = plot.getBoundingClientRect()
					if (rect.width <= 0) return
					Queue.offerUnsafe(out, ProcessPoint.Point({fraction: (event.clientX - rect.left) / rect.width}))
				}
				function key(event: KeyboardEvent) {
					if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') {
						return
					}
					event.preventDefault()
					const value =
						Option.getOrElse(Number.parse(plot.getAttribute('aria-valuenow') ?? ''), Function.constant(100)) / 100
					if (event.key === 'Home') Queue.offerUnsafe(out, ProcessPoint.Point({fraction: 0}))
					else if (event.key === 'End') Queue.offerUnsafe(out, ProcessPoint.Point({fraction: 1}))
					else if (event.key === 'ArrowLeft') Queue.offerUnsafe(out, ProcessPoint.Point({fraction: value - 0.02}))
					else Queue.offerUnsafe(out, ProcessPoint.Point({fraction: value + 0.02}))
				}
				node.addEventListener('pointermove', move)
				node.addEventListener('pointerdown', move)
				node.addEventListener('keydown', key)
				return () => {
					node.removeEventListener('pointermove', move)
					node.removeEventListener('pointerdown', move)
					node.removeEventListener('keydown', key)
				}
			}),
			close => Effect.sync(close)
		)
	)
)

function Site<M>(h: Html.H<M>, site: SiteRow) {
	return h.div
		.key(site.id)
		.children(
			Option.match(Option.fromUndefinedOr(site.url), {
				onNone: () => h.span.children(site.label),
				onSome: url =>
					h.a
						.class('design-site-link')
						.attrs({href: url, rel: 'noreferrer', target: '_blank', title: url})
						.children(site.label)
			}),
			site.status !== undefined && h.span.class(`design-site-${site.status}`).children(` · ${site.line ?? ''}`)
		)
}

function keyboardToolbar(service: string, toolbar?: ToolbarOptions) {
	if (toolbar === undefined) return undefined
	return {
		...toolbar,
		actions: Array.map(toolbar.actions, action => {
			if (action.id === 'range' && action.menu !== undefined) {
				return {...action, menu: Array.map(action.menu, choice => ({...choice, palette: true}))}
			}
			const target = splitAction(action.id)
			if (target.action !== 'logs' || target.id !== service) return action
			return {...action, palette: true}
		})
	}
}

const drawing: DeployUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.deploy}),
	detailStatus: true,
	factStrip: FactStrip,
	machineTable: MachineTable,
	processHistory: (h, options) => WebProcessHistory(h, options, Pointer({})),
	processTable: ProcessTable,
	site: Site
}

const App = DeployApp(Html.vocabulary, (h, screen) =>
	screen
		.watchLogPane(
			h.div.class('design-log-workspace', screen.detail?.charted === true && 'design-compact-workspace'),
			WatchLogPane({})
		)
		.children(
			Workspace<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>>(h, screen, {
				...drawing,
				listDetail: (host, options) =>
					ListFilter(host, {
						key: 'inventory-filter',
						view: filter => {
							const inventory = filteredInventory(screen, filter)
							const services = Array.filter(inventory.list, app => app.item.kind === 'service' && !app.job)
							const selected = Option.getOrUndefined(Array.findFirst(services, app => app.id === screen.selection.id))
							const traces = Option.flatMap(Option.fromUndefinedOr(screen.detail), app => tracesSite(app, screen.range))
							const detail = Option.getOrUndefined(
								Option.map(Option.fromUndefinedOr(options.detail), panel => {
									if (selected === undefined) return panel
									return {
										...panel,
										commands: Option.toArray(
											Option.map(
												traces,
												site =>
													({
														id: `traces:${selected.id}`,
														label: site.label,
														press: (element, event) => screen.openUrl(element, event, site.url)
													}) satisfies PaletteAction
											)
										),
										toolbar: keyboardToolbar(selected.id, panel.toolbar)
									}
								})
							)
							return ListDetail<never, never>(host, {
								...options,
								detail,
								detailBarEnd: Option.getOrUndefined(Option.map(traces, site => Site(host, site))),
								headingInBar: true,
								keepListBodyVisible: screen.detail === undefined,
								list: {
									...options.list,
									commands: Array.map(
										services,
										app =>
											({
												id: `service:${app.id}`,
												label: app.title,
												press: (element, event) => screen.selection.select(element, event, app.id)
											}) satisfies PaletteAction
									),
									rows: (active, _wide, roomy) => listRows(host, inventory, active, roomy, drawing),
									toolbar: Option.match(Option.fromUndefinedOr(selected), {
										onNone: () => options.list.toolbar,
										onSome: app => keyboardToolbar(app.id, options.list.toolbar)
									})
								},
								search: {...filter, label: 'Search inventory'},
								workspaceBar: screen.detail?.charted === true
							})
						}
					})
			}),
			screen.tail !== undefined &&
				h.aside
					.class('design-log-tail')
					.attr('aria-label', screen.tail.label)
					.children(h.h2.children('Logs'), drawing.logs(h, screen.tail.text))
		)
)

mountPage(DeployRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(DeployRoute), root),
		Layer.provideMerge(
			layerDeploy,
			Layer.merge(
				layerWebShell('deploy', {snapshots: ['/']}),
				OpenUrl.toLayer(request =>
					Effect.sync(() => {
						if (URL.canParse(request.url) && new URL(request.url).origin === 'https://scope.mp281x.xyz') {
							window.open(request.url, '_blank', 'noreferrer')
						}
					})
				)
			)
		)
	)
)
