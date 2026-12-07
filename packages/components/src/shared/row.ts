import {Array, Number, Option, Predicate, Schema} from 'effect'

import {Component, UiSchema} from 'effect/ui'

const PLACEHOLDER_BARS = [
	{line: 70, title: 52},
	{line: 30, title: 34},
	{line: 36, title: 46},
	{line: 28, title: 40},
	{line: 40, title: 56},
	{line: 26, title: 38},
	{line: 34, title: 44},
	{line: 30, title: 50}
]

export type RowData = typeof RowData.Type
const RowData = Schema.Struct({
	id: Schema.String,
	line: Schema.String,
	overline: Schema.OptionFromOptional(
		Schema.Struct({text: Schema.String, time: Schema.OptionFromOptional(Schema.String)})
	),
	problem: Schema.OptionFromOptional(
		Schema.Struct({reason: Schema.String, status: Schema.Literals(['error', 'warning'])})
	),
	summary: Schema.OptionFromOptional(Schema.String),
	title: Schema.String,
	trailing: Schema.OptionFromOptional(Schema.String)
})

const RowMessage = UiSchema.TaggedEnum({
	BeganDrag: {},
	ClosedMenu: {},
	ClosedSwipe: {},
	Dragged: {width: Schema.Finite, x: Schema.Finite},
	Measured: {width: Schema.Finite},
	OpenedMenu: {x: Schema.OptionFromUndefinedOr(Schema.Finite), y: Schema.OptionFromUndefinedOr(Schema.Finite)},
	SettledSwipe: {}
})

// An open menu sits at the pointer, or beside its row when a key opened it; each step of a swipe's generation scrolls its row closed, and a drag past half the row's width marks it to close once it settles.
type RowState = typeof RowState.Type
const RowState = Schema.Struct({
	crossed: Schema.Boolean,
	generation: Schema.Finite,
	menuX: Schema.OptionFromUndefinedOr(Schema.Finite),
	menuY: Schema.OptionFromUndefinedOr(Schema.Finite),
	open: Schema.Boolean,
	width: Schema.Finite
})

function finite(value: unknown, key: string) {
	if (!Predicate.hasProperty(value, key)) return Option.none<number>()
	return Option.liftPredicate(value[key], Predicate.isNumber)
}

// The keys that open a context menu from the keyboard.
export const RowModel = Component.define({
	message: RowMessage,
	model: RowState,
	name: 'DesignRow',
	props: RowData
}).make({
	init: () => ({crossed: false, generation: 0, menuX: Option.none(), menuY: Option.none(), open: false, width: 0}),
	parts: (p, model) => ({
		// The iPhone's swipe: a new drag starts unmarked.
		beginDrag: p.part((el, event: string) => el.on(event, () => RowMessage.BeganDrag())),
		// The iPhone's swipe button, once pressed.
		closeSwipe: p.part((el, event: string) => el.on(event, () => RowMessage.ClosedSwipe())),
		// The web's Menu key and Shift+F10.
		contextKey: p.part((el, event: string) =>
			el.on(
				event,
				value =>
					Predicate.hasProperty(value, 'key') &&
					(value.key === 'ContextMenu' ||
						(value.key === 'F10' && Predicate.hasProperty(value, 'shift') && value.shift === true))
						? RowMessage.OpenedMenu({x: Option.none(), y: Option.none()})
						: undefined,
				{preventDefault: true}
			)
		),
		// The web's right click, which the browser's own menu never follows.
		contextMenu: p.part((el, event: string) =>
			el.on(event, value => RowMessage.OpenedMenu({x: finite(value, 'x'), y: finite(value, 'y')}), {
				preventDefault: 'always'
			})
		),
		// The iPhone's swipe, as the scroll view moves: the row's width and the drag's offset.
		drag: p.part((el, event: string) =>
			el.on(event, value =>
				Option.getOrUndefined(
					Option.map(Option.all({width: finite(value, 'width'), x: finite(value, 'x')}), RowMessage.Dragged)
				)
			)
		),
		generation: model.generation,
		line: Option.match(p.props.problem, {onNone: () => p.props.line, onSome: problem => problem.reason}),
		// The iPhone's swipe: the row's width, and the point a drag was let go.
		measure: p.part((el, event: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'layout')) return undefined
				return Option.getOrUndefined(Option.map(finite(value.layout, 'width'), width => RowMessage.Measured({width})))
			})
		),
		menuOpen: model.open,
		menuX: model.menuX,
		menuY: model.menuY,
		openMenu: p.part((el, event: string) =>
			el.on(event, () => RowMessage.OpenedMenu({x: Option.none(), y: Option.none()}))
		),
		overline: p.props.overline,
		// The iPhone's swipe, once the scroll view stops moving, however it was let go.
		settle: p.part((el, event: string) => el.on(event, () => RowMessage.SettledSwipe())),
		status: Option.map(p.props.problem, problem => problem.status),
		summary: p.props.summary,
		title: p.props.title,
		toggleMenu: p.part((el, event: string) =>
			el.on(event, value => {
				if (!Predicate.hasProperty(value, 'open') || value.open !== false) return undefined
				return RowMessage.ClosedMenu()
			})
		),
		trailing: p.props.trailing,
		width: model.width
	}),
	update: {
		BeganDrag: $ => $.evolve({crossed: false}),
		ClosedMenu: $ => $.evolve({menuX: Option.none(), menuY: Option.none(), open: false}),
		ClosedSwipe: $ => $.evolve({generation: count => count + 1}),
		Dragged: ($, message) => {
			if (message.x <= message.width / 2) return $.model
			return $.evolve({crossed: true})
		},
		Measured: ($, message) => $.evolve({width: message.width}),
		OpenedMenu: ($, message) => $.evolve({menuX: message.x, menuY: message.y, open: true}),
		SettledSwipe: $ => {
			if (!$.model.crossed) return $.model
			return $.evolve({crossed: false, generation: count => count + 1})
		}
	}
})

export type SkeletonBar = typeof SkeletonBar.Type
const SkeletonBar = Schema.Struct({line: Schema.Finite, opacity: Schema.Finite, title: Schema.Finite})

// The loading list's rows: each bar's width in percent, fading from 1 to about .15 down the list.
export const skeletonRows: readonly SkeletonBar[] = Array.map(PLACEHOLDER_BARS, (bars, index) => ({
	...bars,
	opacity: Number.max(0.15, 1 - index * 0.12)
}))
