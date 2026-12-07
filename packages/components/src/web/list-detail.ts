import {Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {detailSection} from './detail-pane.ts'
import {WatchWorkspace, paneGrid, secondaryRegion} from './layout.ts'
import {LIST_PANE, listPane} from './list-pane.ts'
import {paneDivider} from './pane-split.ts'
import {AnnounceLoading, frame, sidebarToggle} from './pane.ts'
import {Search} from './search.ts'
import {Tabs, tabPanel} from './tabs.ts'
import {Sheet} from './toolbar.ts'
import {backButton, canResize, dock, listOffscreen, showsRail, workspaceOf} from './workspace.ts'
import type {TabbedListOptions, Workspace} from './workspace.ts'

import {ListModel} from '#src/shared/panes.ts'

export function ListDetail<M, R>(h: Html.H<M>, options: TabbedListOptions<View.Input<M, R>>) {
	const workspace: Workspace<M, R> = workspaceOf(options)
	return ListModel(h, {
		props: workspace.detailLayout.props,
		view: parts => {
			const footerInDetail = options.keepListFooterVisible === true && listOffscreen(workspace, parts)
			const footer = Option.map(Option.fromUndefinedOr(options.listFooter), content =>
				h.div
					.key('list-footer')
					.class('design-list-footer')
					.style({flexShrink: '0', minInlineSize: '0'})
					.children(content)
			)

			const list = listPane(h, workspace, parts, dock(h, workspace, parts, {bar: false}), footer, {footerInDetail})

			const backInDetail = parts.bounded || !parts.wide
			const detailPane = pipe(
				Option.fromUndefinedOr(options.detail),
				Option.filter(() => parts.bounded || parts.detailVisible),
				Option.map(panel => detailSection(h, workspace, parts, panel, {backInDetail, footer, footerInDetail})),
				Option.getOrUndefined
			)
			const headerToggle =
				options.detail !== undefined && parts.showSidebar ? sidebarToggle(h, parts, {glyph: true}) : undefined
			return parts
				.watch(
					frame(h).class(
						'design-workspace-frame',
						options.region !== undefined && 'design-regions',
						workspace.hard && 'design-hard-frame'
					),
					WatchWorkspace({})
				)
				.children(
					dock(h, workspace, parts, {bar: true}),
					options.header?.({
						search: options.search === undefined ? undefined : Search(h, options.search),
						// A detail that fills the screen is left by Back, else the list's pane is shown or hidden.
						toggle:
							workspace.detailLayout.opened && backInDetail ? backButton(h, workspace, {glyph: true}) : headerToggle,
						toolbar: workspace.shelf.toolbar
					}),
					options.tabs !== undefined && Tabs(h, options.tabs),
					h.div
						.attr('aria-hidden', 'true')
						.style({overflow: 'hidden', position: 'relative'})
						.children(h.span.class('design-seam-measure')),
					paneGrid(h, parts, {
						fullWidth: showsRail(parts, workspace.rail),
						hasRegion: options.region !== undefined,
						item: workspace.detailLayout.props.id
					})
						.attrs(tabPanel(Option.fromUndefinedOr(options.tabs)))
						.children(
							list,
							Option.getOrUndefined(
								Option.map(workspace.split, bounds =>
									paneDivider(h, parts, bounds, {
										active: canResize(workspace, parts),
										controls: LIST_PANE,
										label: bounds.label,
										pane: 'list'
									})
								)
							),
							detailPane,
							options.region !== undefined && Option.isSome(parts.seam) && secondaryRegion(h, options.region)
						),
					options.sheet !== undefined && Sheet<M, R>(h, options.sheet),
					h.span
						.attr('role', 'status')
						.style({clipPath: 'inset(50%)', height: '1px', overflow: 'hidden', position: 'absolute', width: '1px'})
						.onMount(AnnounceLoading({}))
				)
		}
	})
}
