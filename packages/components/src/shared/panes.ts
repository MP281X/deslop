import {Context, Effect, Option, Predicate, Schema, Stream, SubscriptionRef} from 'effect'

import {Component, Subscription, UiSchema} from 'effect/ui'
import type {Mount} from 'effect/ui'

// How a pane's read stands, on the web and the iPhone alike: waiting for its first answer, failed with nothing to show, or ready.
export type PaneRead = {
	readonly loading: boolean
	readonly problem: Option.Option<string>
	// Whether asking again can help; a refusal cannot.
	readonly retry: boolean
}

export const READY: PaneRead = {loading: false, problem: Option.none(), retry: false}

export type WebFrame = typeof WebFrame.Type
const WebFrame = Schema.Struct({
	seam: Schema.OptionFromOptionalKey(
		Schema.Struct({axis: Schema.Literals(['columns', 'rows']), gap: Schema.Finite, lead: Schema.Finite})
	)
})
const sameWebFrame = Schema.toEquivalence(Schema.OptionFromUndefinedOr(WebFrame))
export type PaneName = typeof PaneName.Type
const PaneName = Schema.Literals(['list', 'rail', 'detail'])
const LayoutMessage = UiSchema.TaggedEnum({
	ListMeasured: {roomy: Schema.Boolean},
	PaneMoved: {pane: PaneName, width: Schema.Finite},
	Resized: {height: Schema.Finite, web: Schema.OptionFromOptionalKey(WebFrame), width: Schema.Finite},
	ToggledList: {}
})
type LayoutMessage = typeof LayoutMessage.Type

type Layout = typeof Layout.Type
// The sidebar toggle takes focus where it lands after it was pressed, which moves it between the list header and the detail's first row.
const Layout = Schema.Struct({
	focusToggle: Schema.Boolean,
	height: Schema.Finite,
	listHidden: Schema.Boolean,
	listRoomy: Schema.OptionFromOptionalKey(Schema.Boolean),
	paneWidths: Schema.Record(PaneName, Schema.OptionFromOptionalKey(Schema.Finite)),
	web: Schema.OptionFromOptionalKey(WebFrame),
	width: Schema.Finite
})

export function isWide(size: {height: number; width: number}) {
	return size.width >= 640 && (size.width >= 800 || size.height >= 600)
}

function splitWidth(layout: Layout) {
	if (layout.width < layout.height) return 270
	if (layout.width < 1000) return 320
	if (Option.isSome(layout.web)) return 384
	return 380
}

export class WorkspaceFrame extends Context.Service<WorkspaceFrame, true>()(
	'@deslop/components/shared/panes/WorkspaceFrame'
) {}

export class DetailPane extends Context.Service<DetailPane, SubscriptionRef.SubscriptionRef<boolean>>()(
	'@deslop/components/shared/panes/DetailPane'
) {}

export function paneState(
	layout: {readonly height: number; readonly web: Option.Option<WebFrame>; readonly width: number},
	props: {readonly hasDetail: boolean; readonly id: Option.Option<string>}
) {
	const wide = Option.isSome(Option.flatMap(layout.web, frame => frame.seam)) || isWide(layout)
	// A wide screen keeps the detail's column only while the app has a detail to draw there, even an empty one.
	const showSidebar = wide && props.hasDetail
	return {detailVisible: showSidebar || (props.hasDetail && Option.isSome(props.id)), showSidebar, wide}
}

// Scope the signal to the split that can draw an implicit detail.
export const reportDetailPane = Stream.unwrap(
	Effect.map(
		Effect.serviceOption(DetailPane),
		Option.match({
			onNone: () => Stream.empty,
			onSome: pane =>
				Stream.scoped(
					Stream.fromEffectDrain(
						Effect.andThen(
							Effect.acquireRelease(SubscriptionRef.set(pane, true), () => SubscriptionRef.set(pane, false)),
							Effect.never
						)
					)
				)
		})
	)
)

// A narrow detail is explicit; its visibility must not authorize the default on Back.
export function detailPaneReport(
	layout: Parameters<typeof paneState>[0],
	props: {readonly hasDetail: boolean; readonly id: Option.Option<string>}
) {
	return paneState(layout, props).showSidebar && Subscription.make('detail-pane', reportDetailPane)
}

export const ListModel = Component.define({
	message: LayoutMessage,
	model: Layout,
	name: 'DesignListDetail',
	props: Schema.Struct({
		defaultId: Schema.OptionFromOptional(Schema.String),
		hasDetail: Schema.Boolean,
		id: Schema.OptionFromUndefinedOr(Schema.String)
	})
}).make({
	init: () => ({
		focusToggle: false,
		height: 0,
		listHidden: false,
		listRoomy: Option.none(),
		paneWidths: {detail: Option.none(), list: Option.none(), rail: Option.none()},
		web: Option.none(),
		width: 0
	}),
	parts: (p, model) => {
		const panes = paneState(model, p.props)
		const listHidden = panes.showSidebar && model.listHidden
		const seam = Option.flatMap(model.web, web => web.seam)
		const sidebarWidth = Option.match(seam, {
			onNone: () => splitWidth(model),
			onSome: found => (found.axis === 'rows' ? model.width : found.lead)
		})
		const listWidth = panes.showSidebar ? sidebarWidth : model.width
		return {
			...panes,
			activeId: panes.showSidebar && !listHidden ? Option.orElse(p.props.id, () => p.props.defaultId) : Option.none(),
			bounded: Option.isSome(model.web),
			focusToggle: model.focusToggle,
			layout: p.part((el, event: string) =>
				el.on(event, value => {
					if (!Predicate.hasProperty(value, 'layout')) return undefined
					if (!Predicate.hasProperty(value.layout, 'width') || !Predicate.hasProperty(value.layout, 'height')) {
						return undefined
					}
					if (!Predicate.isNumber(value.layout.width) || !Predicate.isNumber(value.layout.height)) return undefined
					return LayoutMessage.Resized({height: value.layout.height, web: Option.none(), width: value.layout.width})
				})
			),
			listAction: listHidden ? 'Show list' : 'Hide list',
			listHidden,
			// Whether the list column itself has room for a trend beside a row's figures.
			listRoomy: Option.getOrElse(model.listRoomy, () => listWidth >= 360),
			paneWidths: model.paneWidths,
			seam,
			splitWidth: splitWidth(model),
			toggleList: p.part((el, event: string) => el.on(event, LayoutMessage.ToggledList())),
			watch: p.part((el, mount: Mount.Issued<LayoutMessage, never, unknown, never>) => el.onMount(mount)),
			width: model.width
		}
	},
	subscriptions: $ => [detailPaneReport($.model, $.props)],
	update: {
		ListMeasured: ($, message) => {
			if (Option.contains($.model.listRoomy, message.roomy)) return $.model
			return $.evolve({listRoomy: Option.some(message.roomy)})
		},
		PaneMoved: ($, message) => {
			if (Option.contains($.model.paneWidths[message.pane], message.width)) return $.model
			return $.evolve({paneWidths: {...$.model.paneWidths, [message.pane]: Option.some(message.width)}})
		},
		Resized: ($, size) => {
			if (sameWebFrame($.model.web, size.web) && $.model.width === size.width && $.model.height === size.height) {
				return $.model
			}
			const next = $.evolve({...size, focusToggle: false})
			if (Option.isSome(size.web) || isWide($.model) === isWide(size)) return next
			return next.viewTransition(['design-layout'])
		},
		ToggledList: $ => $.evolve({focusToggle: true, listHidden: !$.model.listHidden}).viewTransition(['design-layout'])
	}
})

export type ListParts = Component.Headless.Parts<typeof ListModel>
export const resized = LayoutMessage.Resized
export const listMeasured = LayoutMessage.ListMeasured
export const paneMoved = LayoutMessage.PaneMoved
