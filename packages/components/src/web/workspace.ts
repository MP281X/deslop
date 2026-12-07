import {Option} from 'effect'
import type {Schema, Array} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'
import {Button} from 'effect/ui/kit'

import {Notice} from './controls.ts'
import {paneTitle, sidebarToggle} from './pane.ts'
import {Search} from './search.ts'
import {ICON_SIZE, Icon} from './style.ts'
import {toolbarView} from './toolbar.ts'

import {detailState, readChildren} from '#src/shared/model.ts'
import type {
	ListOptions,
	PaneContent,
	PaneLeaf,
	PaneRailOptions,
	PaneTitleOptions,
	Selection,
	ToolbarOptions
} from '#src/shared/model.ts'
import type {ListParts} from '#src/shared/panes.ts'
import type {SearchableListOptions} from '#src/shared/search.ts'

export type TabsOptions = {
	id: string
	items: Array.NonEmptyReadonlyArray<{active: boolean; id: string; label: string}>
	label: string
	select: Selection['select']
}

export type TabbedListOptions<C> = SearchableListOptions<C> & {
	backInWorkspaceBar?: Schema.Literals<['always', 'compact']>['Type']
	detailBarEnd?: PaneLeaf<C>
	detailBarStart?: PaneLeaf<C>
	detailFooter?: PaneLeaf<C>
	// The app's hard header, which holds the list's sidebar toggle (its back button once a detail fills the screen), search and actions as cells, so the list below holds only rows.
	header?: (cells: HeaderCellsOptions<C>) => PaneLeaf<C>
	headingInBar?: boolean
	// A hidden list keeps its top and rows above the detail, for a page whose overview lives in the list.
	keepListBodyVisible?: boolean
	keepListFooterVisible?: boolean
	listActionIcons?: boolean
	listFooter?: PaneLeaf<C>
	stale?: boolean
	tabs?: TabsOptions | undefined
	workspaceBar?: Schema.Union<[Schema.Boolean, Schema.Literal<'always'>]>['Type']
}

export type HeaderCellsOptions<C> = {
	search?: C | undefined
	toggle?: C | undefined
	toolbar?: ToolbarOptions | undefined
}

// What every part of a list and detail reads from its options: the hard header, the persistent bar, the list's resize bounds and whether anything shown is stale.
export function workspaceOf<C>(options: TabbedListOptions<C>) {
	const persistentBar = options.workspaceBar === 'always'
	return {
		backLabel: persistentBar ? 'Back' : options.list.title,
		detailLayout: detailState(options),
		hard: options.header !== undefined,
		listEmpty: options.list.state.state === 'ready' && options.list.rows === undefined,
		options,
		persistentBar,
		rail: Option.fromUndefinedOr(options.list.rail),
		shelf: options.list,
		split: Option.map(Option.fromUndefinedOr(options.resizeList), resize => ({
			label: resize.label,
			minimum: resize.minimum,
			remainder: resize.detailMinimum
		})),
		stale: options.stale === true || options.list.state.state === 'stale' || options.detail?.state.state === 'stale'
	}
}

export type Workspace<M, R> = ReturnType<typeof workspaceOf<View.Input<M, R>>>

export function showsRail<C>(parts: ListParts, side: Option.Option<PaneRailOptions<C>>) {
	return Option.exists(side, rail => Option.isNone(parts.seam) && parts.width >= rail.at)
}

export function canResize<M, R>(workspace: Workspace<M, R>, parts: ListParts) {
	return (
		Option.isSome(workspace.split) &&
		parts.showSidebar &&
		!parts.listHidden &&
		Option.isNone(parts.seam) &&
		(Option.isNone(workspace.rail) || showsRail(parts, workspace.rail))
	)
}

export function listOffscreen<M, R>(workspace: Workspace<M, R>, parts: ListParts) {
	return parts.listHidden || (!parts.wide && workspace.detailLayout.opened)
}

export function read<M, R>(
	h: Html.H<M>,
	state: ListOptions<View.Input<M, R>>['list']['state'],
	content: () => Option.Option<PaneContent<PaneLeaf<View.Input<M, R>>>>,
	skeleton: () => PaneLeaf<View.Input<M, R>>,
	empty: Option.Option<PaneContent<PaneLeaf<View.Input<M, R>>>>
) {
	return readChildren(
		state,
		content,
		{notice: value => Notice(h, value.text, Option.some(value.retry)), skeleton},
		empty
	)
}

function fullBar<M, R>(workspace: Workspace<M, R>, parts: ListParts) {
	return (
		workspace.persistentBar ||
		(workspace.options.workspaceBar === true &&
			parts.showSidebar &&
			!parts.listHidden &&
			Option.isNone(parts.seam) &&
			parts.width >= 1024)
	)
}

export function search<M, R>(h: Html.H<M>, workspace: Workspace<M, R>, parts: ListParts, place: {bar: boolean}) {
	if (workspace.hard) return undefined
	// A narrow persistent bar has no room for it beside the title and actions.
	if (
		place.bar !== (fullBar(workspace, parts) && (parts.wide || !workspace.persistentBar)) ||
		(workspace.persistentBar && listOffscreen(workspace, parts))
	) {
		return undefined
	}
	return workspace.options.search !== undefined && Search(h, workspace.options.search)
}

export function heading<M, R>(
	h: Html.H<M>,
	workspace: Workspace<M, R>,
	parts: ListParts,
	value: Option.Option<PaneTitleOptions<View.Input<M, R>>>,
	place: {bar: boolean}
) {
	if (
		(workspace.options.headingInBar === true &&
			parts.showSidebar &&
			Option.isNone(parts.seam) &&
			parts.width >= 1024) !== place.bar
	) {
		return undefined
	}
	return Option.getOrUndefined(Option.map(value, title => paneTitle(h, title, {list: false})))
}

export function backInBar<M, R>(workspace: Workspace<M, R>, parts: ListParts) {
	return (
		!workspace.hard &&
		workspace.detailLayout.opened &&
		parts.detailVisible &&
		(workspace.options.backInWorkspaceBar === 'always' ||
			(workspace.options.backInWorkspaceBar === 'compact' && !parts.wide))
	)
}

export function backButton<M, R>(h: Html.H<M>, workspace: Workspace<M, R>, look: {glyph: boolean}) {
	return workspace.options.selection
		.back(Button(h), 'click')
		.class('design-control design-back')
		.attr('aria-label', 'Back')
		.children(Icon(h, 'chevron.left', ICON_SIZE), look.glyph ? undefined : workspace.backLabel)
}

export function dock<M, R>(h: Html.H<M>, workspace: Workspace<M, R>, parts: ListParts, place: {bar: boolean}) {
	if (workspace.hard || fullBar(workspace, parts) !== place.bar) return undefined
	const toolbar = toolbarView(
		h,
		Option.fromUndefinedOr(workspace.shelf.toolbar),
		'list',
		`${workspace.shelf.title} list actions`,
		{icons: workspace.options.listActionIcons}
	)
	// A wide screen keeps the detail's column even with no detail to draw; the toggle can wait for one.
	const toggle =
		workspace.options.detail !== undefined &&
		parts.showSidebar &&
		(workspace.persistentBar || !parts.listHidden) &&
		sidebarToggle(h, parts, {glyph: false})
	return h.div
		.key('dock')
		.class('design-dock design-list-dock', fullBar(workspace, parts) && 'design-workspace-bar')
		.children(
			backInBar(workspace, parts) && backButton(h, workspace, {glyph: false}),
			paneTitle(h, workspace.shelf, {list: true, stale: workspace.stale}),
			toggle !== false && h.div.class('design-toolbar').children(toggle),
			search(h, workspace, parts, {bar: true}),
			toolbar
		)
}
