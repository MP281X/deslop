import {Array, Effect, Number, Option, Queue, Schema, Stream, pipe} from 'effect'

import {Component, Mount, UiSchema} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {WatchLayout} from './layout.ts'

import {PERCENT, pointNear} from '#src/shared/chart.ts'
import type {pointReadout, historyPoints} from '#src/shared/chart.ts'
import {colors} from '#src/shared/styles.ts'

type PlotAction = typeof PlotAction.Type
const PlotAction = UiSchema.TaggedEnum({
	Cleared: {pointerOnly: Schema.Boolean},
	Latest: {},
	Positioned: {left: Schema.Finite}
})

const WatchPoint = Mount.makeStream('WatchDesignChartPoint', {}, (node: unknown) =>
	Stream.callback<PlotAction>(out =>
		Effect.acquireRelease(
			Effect.sync(() => {
				if (!(node instanceof HTMLElement)) throw new TypeError('The chart mount needs an HTML element')
				const plot = node
				function clear() {
					if (plot.isConnected) Queue.offerUnsafe(out, PlotAction.Cleared({pointerOnly: false}))
				}
				function leave() {
					if (plot.isConnected) Queue.offerUnsafe(out, PlotAction.Cleared({pointerOnly: true}))
				}
				function pointer(event: PointerEvent) {
					if (!event.isPrimary) return
					const box = plot.getBoundingClientRect()
					if (box.width <= 0) return
					if (
						!Number.between(event.clientX, {maximum: box.right, minimum: box.left}) ||
						!Number.between(event.clientY, {maximum: box.bottom, minimum: box.top})
					) {
						leave()
						return
					}
					Queue.offerUnsafe(out, PlotAction.Positioned({left: ((event.clientX - box.left) / box.width) * PERCENT}))
				}
				function release(event: PointerEvent) {
					if (event.pointerType === 'touch') leave()
				}
				function focus() {
					if (plot.querySelector(':focus-visible') !== null) Queue.offerUnsafe(out, PlotAction.Latest())
				}
				function escape(event: KeyboardEvent) {
					if (event.key === 'Escape') clear()
				}
				plot.addEventListener('pointermove', pointer)
				plot.addEventListener('pointerdown', pointer)
				plot.addEventListener('pointerleave', leave)
				plot.addEventListener('pointercancel', leave)
				plot.addEventListener('pointerup', release)
				plot.addEventListener('focusout', clear)
				plot.addEventListener('focusin', focus)
				plot.ownerDocument.addEventListener('keydown', escape)
				return () => {
					plot.removeEventListener('pointermove', pointer)
					plot.removeEventListener('pointerdown', pointer)
					plot.removeEventListener('pointerleave', leave)
					plot.removeEventListener('pointercancel', leave)
					plot.removeEventListener('pointerup', release)
					plot.removeEventListener('focusout', clear)
					plot.removeEventListener('focusin', focus)
					plot.ownerDocument.removeEventListener('keydown', escape)
				}
			}),
			cleanup => Effect.sync(cleanup)
		)
	)
)

const PlotMessage = UiSchema.TaggedEnum({
	Point: {at: Schema.OptionFromOptional(Schema.Finite), pointer: Schema.Boolean},
	Resized: {height: Schema.Finite, width: Schema.Finite}
})

export const Plot = Component.define({
	message: PlotMessage,
	model: Schema.Struct({at: Schema.OptionFromOptional(Schema.Finite), height: Schema.Finite, pointer: Schema.Boolean}),
	name: 'DesignPlot'
}).make({
	init: () => ({height: 0, pointer: false}),
	parts: (p, model) => ({
		at: model.at,
		height: model.height,
		// A range the plot carries: its native arrow keys and pointer move the chosen sample.
		scrub: p.part((el, points: ReturnType<typeof historyPoints>) =>
			el.on('input', input =>
				PlotMessage.Point({
					at: pipe(
						Schema.decodeUnknownOption(Schema.Struct({value: Schema.FiniteFromString}))(input),
						Option.map(read => read.value),
						Option.flatMap(index => Array.get(points, index)),
						Option.map(point => point.at),
						Option.getOrUndefined
					),
					pointer: false
				})
			)
		),
		select: p.part((el, points: ReturnType<typeof historyPoints>) =>
			el.onMount(
				Mount.map(WatchPoint({}), action => {
					if (PlotAction.isAnyOf(['Cleared'])(action) && action.pointerOnly && !model.pointer) return Component.noop
					const pointer = PlotAction.isAnyOf(['Positioned'])(action)
					const at = pipe(
						PlotAction.match(action, {
							Cleared: () => Option.none(),
							Latest: () => Array.last(points),
							Positioned: position => pointNear(points, position.left)
						}),
						Option.map(point => point.at),
						Option.getOrUndefined
					)
					if (at === model.at && pointer === model.pointer) return Component.noop
					return PlotMessage.Point({at, pointer})
				})
			)
		),
		watch: p.part((el, mount: ReturnType<typeof WatchLayout>) => el.onMount(mount))
	}),
	update: {
		Point: ($, point) => $.evolve({at: point.at, pointer: point.pointer}),
		Resized: ($, size) => $.evolve({height: size.height})
	}
})

export function PointReadout<M>(h: Html.H<M>, point: ReturnType<typeof pointReadout>) {
	return [
		h.span
			.key('cursor')
			.attr('aria-hidden', 'true')
			.style({
				background: colors.secondary,
				insetBlock: '0',
				left: `${point.left}%`,
				pointerEvents: 'none',
				position: 'absolute',
				width: '1px'
			}),
		...Array.map(point.marks, mark =>
			h.span
				.key(`mark-${mark.label}`)
				.attr('aria-hidden', 'true')
				.class('design-end')
				.style({left: `${point.left}%`, top: `${mark.top}%`})
		),
		h.div
			.key('chart-readout')
			.attr('aria-hidden', 'true')
			.style({
				background: colors.ink,
				borderRadius: '8px',
				boxSizing: 'border-box',
				color: colors.surface,
				display: 'flex',
				flexWrap: 'wrap',
				fontSize: '12px',
				fontVariantNumeric: 'tabular-nums',
				gap: '2px 8px',
				left: `${point.left}%`,
				maxWidth: '100%',
				overflowWrap: 'anywhere',
				padding: '4px 8px',
				pointerEvents: 'none',
				position: 'absolute',
				top: '4px',
				transform: `translateX(-${point.left}%)`,
				width: 'max-content',
				zIndex: '1'
			})
			.children(
				h.span.children(point.time),
				Array.map(point.values, value => h.span.key(value).children(value))
			)
	]
}
