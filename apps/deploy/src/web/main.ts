import {Effect, Function, Layer, Number, Option, Queue, Stream, pipe} from 'effect'

import {Mount, Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import type {PaneLeaf} from '@deslop/components/model'
import {ListFilter} from '@deslop/components/native/list-filter'
import {hues} from '@deslop/components/styles'
import {ListDetail} from '@deslop/components/web'
import {FactStrip, MachineTable, ProcessTable, webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {DeployApp} from '#app'
import {DeployRoute, layerDeploy} from '#reads'
import {Workspace} from '#view'
import type {DeployUi, SiteRow} from '#view'

import {tracesLink} from '#app-detail/view.ts'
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

const drawing: DeployUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.deploy}),
	detailStatus: true,
	factStrip: FactStrip,
	machineTable: MachineTable,
	processHistory: (h, options) => WebProcessHistory(h, options, Pointer({})),
	processTable: ProcessTable,
	site<M>(h: Html.H<M>, site: SiteRow) {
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
						view: filter =>
							ListDetail<never, never>(host, {
								...options,
								detailBarEnd: Option.getOrUndefined(
									Option.flatMap(Option.fromUndefinedOr(screen.detail), app => tracesLink(host, screen, drawing, app))
								),
								headingInBar: true,
								list: {
									...options.list,
									rows: (active, _wide, roomy) =>
										listRows(host, filteredInventory(screen, filter.matches), active, roomy, drawing)
								},
								search: {...filter, label: 'Search inventory'},
								workspaceBar: screen.detail?.charted === true
							})
					})
			}),
			screen.tail !== undefined &&
				h.aside
					.class('design-log-tail')
					.attr('aria-label', screen.tail.label)
					.children(h.h2.children('Logs'), h.pre.children(screen.tail.text))
		)
)

mountPage(DeployRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(DeployRoute), root),
		Layer.provideMerge(layerDeploy, layerWebShell('deploy', {snapshots: ['/']}))
	)
)
