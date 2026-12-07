import {Array, Option, pipe} from 'effect'

import {Mount} from 'effect/ui'
import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {WatchLayout, paneScroll, primaryRows} from './layout.ts'
import {panePair, splitBasis} from './pane-split.ts'
import {Bone, Card, pendingContent, railChildren} from './pane.ts'
import {webStyle} from './style.ts'
import {canResize, listOffscreen, read, search, showsRail} from './workspace.ts'
import type {Workspace, dock} from './workspace.ts'

import type {PaneLeaf} from '#src/shared/model.ts'
import {WatchSelectionMotion} from '#src/shared/navigation.ts'
import {listMeasured} from '#src/shared/panes.ts'
import type {ListParts} from '#src/shared/panes.ts'
import {skeletonRows} from '#src/shared/row.ts'
import {colors, workbenchStyles} from '#src/shared/styles.ts'

export const LIST_PANE = 'design-list-pane'

// The list's pane: its dock, its rows beside the rail where there is room for both, and its footer unless the detail holds it.
export function listPane<M, R>(
	h: Html.H<M>,
	workspace: Workspace<M, R>,
	parts: ListParts,
	paneDock: ReturnType<typeof dock<M, R>>,
	footer: Option.Option<PaneLeaf<View.Input<M, R>>>,
	place: {footerInDetail: boolean}
) {
	const withRail = showsRail(parts, workspace.rail)
	const contents = [
		h.div
			.class('design-list-body')
			.style({
				display: workspace.listEmpty && 'flex',
				flex: workspace.listEmpty && '1',
				flexDirection: 'column',
				paddingBlockEnd:
					parts.wide && !withRail && Option.exists(workspace.rail, rail => rail.content !== undefined) && '0'
			})
			.children(
				search(h, workspace, parts, {bar: false}),
				workspace.shelf.top,
				...read(
					h,
					workspace.shelf.state,
					() => primaryRows(parts, workspace.options),
					() =>
						pendingContent(
							h,
							h.div
								.class('design-delayed')
								.attr('aria-hidden', 'true')
								.style({paddingBlock: '10px'})
								.children(
									Card(
										h,
										// Eight neutral rows shaped like real ones; they appear after 300 ms of loading.
										Array.map(skeletonRows, (bar, index) =>
											h.div
												.key(`${index}`)
												.style({...webStyle(workbenchStyles.row), opacity: `${bar.opacity}`})
												.children(
													h.span.style({
														...webStyle(workbenchStyles.bone),
														borderRadius: '0',
														flexShrink: '0',
														height: '36px',
														width: '36px'
													}),
													h.span
														.style({...webStyle(workbenchStyles.rowBody), borderTop: `1px solid ${colors.rule}`})
														.children(
															h.span
																.style({...webStyle(workbenchStyles.lead), gap: '6px'})
																.children(Bone(h, `${bar.title}%`, '13px'), Bone(h, `${bar.line}%`, '10px')),
															Bone(h, '52px', '12px')
														)
												)
										)
									)
								)
						),
					Option.fromUndefinedOr(workspace.shelf.empty)
				),
				workspace.shelf.bottom
			)
	]
	const scroll = paneScroll(h, {item: Option.none(), retain: parts.bounded}).children(
		Option.match(workspace.rail, {
			onNone: () => contents,
			onSome: side =>
				panePair(h, parts, {
					active: withRail,
					id: 'design-list-primary',
					initial: `${parts.splitWidth}px`,
					label: side.label,
					pane: 'rail',
					primary: contents,
					primaryLabel: side.primaryLabel,
					rail: h.div
						.class('design-list-body')
						.style({paddingBlockStart: !withRail && '0'})
						.children(railChildren(side, {active: withRail})),
					split: {minimum: 272, remainder: 264},
					visible: parts.wide && (withRail || side.content !== undefined)
				})
		})
	)
	const initial = `var(--design-initial-list, ${parts.splitWidth + (withRail ? 328 : 0)}px)`
	const basis = pipe(
		workspace.split,
		Option.filter(() => canResize(workspace, parts)),
		Option.match({onNone: () => `0 0 ${initial}`, onSome: bounds => splitBasis(bounds, initial, parts.paneWidths.list)})
	)
	return h.section
		.class('design-dock-pane design-list-pane')
		.onMount(WatchSelectionMotion({id: workspace.detailLayout.props.id}))
		.attrs({
			'aria-label': 'List',
			hidden: listOffscreen(workspace, parts) ? '' : undefined,
			id: Option.getOrUndefined(Option.as(workspace.split, LIST_PANE))
		})
		.style({
			...webStyle(workbenchStyles.pane),
			borderInlineEnd: canResize(workspace, parts) && 'none',
			...(parts.showSidebar && {flex: basis})
		})
		.children(
			workspace.options.resizeList !== undefined &&
				Option.isNone(workspace.rail) &&
				parts.watch(
					h.span
						.key('measure')
						.attr('aria-hidden', 'true')
						.style({inset: '0', pointerEvents: 'none', position: 'absolute', visibility: 'hidden'}),
					Mount.map(WatchLayout({}), size => listMeasured({roomy: size.width >= 360}))
				),
			...(parts.showSidebar || (parts.bounded && workspace.options.region === undefined)
				? [paneDock, scroll]
				: [scroll, paneDock]),
			!place.footerInDetail && Option.getOrUndefined(footer)
		)
}
