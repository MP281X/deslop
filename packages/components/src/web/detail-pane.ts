import {Array, Function, Option, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Notice} from './controls.ts'
import {paneScroll, primaryRows} from './layout.ts'
import {panePair} from './pane-split.ts'
import {DetailSkeleton, paneTitle, railChildren, sidebarToggle} from './pane.ts'
import {ReadStatus} from './status.ts'
import {webStyle} from './style.ts'
import {toolbarView} from './toolbar.ts'
import {backButton, backInBar, heading, listOffscreen, read, showsRail} from './workspace.ts'
import type {TabbedListOptions, Workspace} from './workspace.ts'

import {paneChildren} from '#src/shared/model.ts'
import type {PaneLeaf} from '#src/shared/model.ts'
import type {ListParts} from '#src/shared/panes.ts'
import {workbenchStyles} from '#src/shared/styles.ts'

// The dock survives the detail body. Its actions must not outlive the item they act on.
function detailDock<M, R>(
	h: Html.H<M>,
	workspace: Workspace<M, R>,
	parts: ListParts,
	panel: NonNullable<TabbedListOptions<View.Input<M, R>>['detail']>
) {
	const toolbarOptions = Option.map(Option.fromUndefinedOr(panel.toolbar), toolbar => ({
		...toolbar,
		actions: Array.filter(
			toolbar.actions,
			action =>
				!(
					(workspace.persistentBar || parts.showSidebar) &&
					action.repeatsList === true &&
					Array.some(workspace.shelf.toolbar?.actions ?? [], item => item.id === action.id)
				)
		)
	}))
	const toolbarKey = pipe(
		workspace.detailLayout.props.id,
		Option.orElse(() => workspace.detailLayout.props.defaultId),
		Option.match({onNone: Function.constant('detail'), onSome: id => `detail:${id}`})
	)
	const detailToolbar = toolbarView(h, toolbarOptions, 'detail', 'Detail actions')?.key(toolbarKey)
	const shelfAtDetail = parts.listHidden && !workspace.persistentBar && !workspace.hard
	const listActions =
		shelfAtDetail &&
		toolbarView(
			h,
			Option.fromUndefinedOr(workspace.shelf.toolbar),
			'hidden-list',
			`${workspace.shelf.title} list actions`
		)
	return h.div
		.key('dock')
		.class('design-dock')
		.children(
			shelfAtDetail &&
				h.div
					.class('design-toolbar')
					.children(
						paneTitle(h, workspace.shelf, {list: true, stale: workspace.stale}),
						sidebarToggle(h, parts, {glyph: false})
					),
			heading(h, workspace, parts, Option.fromUndefinedOr(panel.heading), {bar: true}),
			workspace.options.detailBarStart,
			listActions,
			detailToolbar,
			workspace.options.detailBarEnd
		)
}

// An opened detail with no heading or actions still needs a way out, even beside the list.
function bareDetail<M, R>(
	workspace: Workspace<M, R>,
	panel: NonNullable<TabbedListOptions<View.Input<M, R>>['detail']>
) {
	return (
		panel.heading === undefined &&
		panel.toolbar === undefined &&
		workspace.options.detailBarEnd === undefined &&
		workspace.options.detailFooter === undefined &&
		panel.state.state !== 'loading'
	)
}

// The detail's contents, under the list's rows where it keeps them, beside its fields where there is room for both.
function detailBody<M, R>(
	h: Html.H<M>,
	workspace: Workspace<M, R>,
	parts: ListParts,
	panel: NonNullable<TabbedListOptions<View.Input<M, R>>['detail']>
) {
	const keptRows =
		workspace.options.keepListBodyVisible === true && listOffscreen(workspace, parts)
			? paneChildren(primaryRows(parts, workspace.options))
			: []
	const contents = [
		Array.isReadonlyArrayNonEmpty(keptRows) &&
			h.div.class('design-list-body').children(workspace.shelf.top, ...keptRows),
		heading(h, workspace, parts, Option.fromUndefinedOr(panel.heading), {bar: false}),
		listOffscreen(workspace, parts) &&
			workspace.shelf.state.state === 'stale' &&
			Notice(h, workspace.shelf.state.text, Option.some(workspace.shelf.state.retry)),
		...read(
			h,
			panel.state,
			() => Option.fromUndefinedOr(panel.content),
			() => DetailSkeleton(h),
			Option.none()
		),
		workspace.options.detailFooter
	]
	const withFields = showsRail(parts, Option.fromUndefinedOr(panel.rail))
	return paneScroll(h, {item: workspace.detailLayout.props.id, retain: parts.bounded}).children(
		h.div
			.key(Option.getOrElse(workspace.detailLayout.props.id, Function.constant('board')))
			.class('design-detail-body')
			.style(withFields ? {...webStyle(workbenchStyles.pane), maxWidth: 'none', padding: '0'} : {})
			.children(
				Option.match(Option.fromUndefinedOr(panel.rail), {
					onNone: () => contents,
					onSome: fields =>
						panePair(h, parts, {
							active: withFields,
							id: 'design-detail-primary',
							initial: 'calc(100% - 408px)',
							label: fields.label,
							pane: 'detail',
							primary: h.div
								.style({display: 'flex', flexDirection: 'column', gap: '12px', padding: withFields && '8px 16px 16px'})
								.children(contents),
							primaryLabel: fields.primaryLabel,
							rail: h.div
								.style({
									display: 'flex',
									flexDirection: 'column',
									gap: '12px',
									padding: withFields && '8px 16px 16px',
									paddingBlockStart: !withFields && fields.content !== undefined && '12px'
								})
								.children(railChildren(fields, {active: withFields})),
							split: {minimum: 340, remainder: 320},
							visible: true
						})
				})
			)
	)
}

// The detail's pane: Back where it fills the screen or has no other way out, its body, its dock, and the list's footer when the list is hidden.
export function detailSection<M, R>(
	h: Html.H<M>,
	workspace: Workspace<M, R>,
	parts: ListParts,
	panel: NonNullable<TabbedListOptions<View.Input<M, R>>['detail']>,
	place: {backInDetail: boolean; footer: Option.Option<PaneLeaf<View.Input<M, R>>>; footerInDetail: boolean}
) {
	const bare = bareDetail(workspace, panel)
	// The header holds Back wherever the detail fills the screen.
	const backBar = workspace.hard ? bare && !place.backInDetail : place.backInDetail || bare
	return h.section
		.class('design-detail design-dock-pane', workspace.detailLayout.opened && 'design-explicit-detail')
		.attrs({'aria-label': 'Detail', hidden: parts.detailVisible ? undefined : ''})
		.style(webStyle(workbenchStyles.pane))
		.children(
			workspace.detailLayout.opened &&
				!backInBar(workspace, parts) &&
				backBar &&
				h.div
					.key('back')
					.class('design-back-bar', parts.wide && !bare && 'design-back-folded')
					.children(
						backButton(h, workspace, {glyph: false}),
						!parts.wide && ReadStatus(h, {props: {stale: workspace.stale}})
					),
			detailBody(h, workspace, parts, panel),
			detailDock(h, workspace, parts, panel),
			place.footerInDetail && Option.getOrUndefined(place.footer)
		)
}
