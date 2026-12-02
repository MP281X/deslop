import {Mount, Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import {Effect, Layer, Option, Stream, pipe} from 'effect'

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

const drawing: DeployUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.deploy}),
	detailStatus: true,
	factStrip: FactStrip,
	machineTable: MachineTable,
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
		.watchLogPane(h.div.class('design-log-workspace'), WatchLogPane({}))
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
								search: {...filter, label: 'Search inventory'}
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
