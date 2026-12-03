import {Array, Effect, Function, Layer, Option, Predicate, Queue, Schema, Stream, pipe} from 'effect'

import {Component, Mount, Router, UiSchema} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import {PERCENT, PointMessage, pointNear, stepPoint} from '@deslop/components/chart'
import type {SamplePoint} from '@deslop/components/chart'
import type {PaneLeaf} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {Icon, ListDetail} from '@deslop/components/web'
import {readLayouts, webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {AuthError} from '@deslop/runtime/shared/auth'
import {leaveForSignIn} from '@deslop/runtime/web/client'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {GatewayApp} from '#app'
import {Copy, GatewayRoute, Open, layerGateway} from '#reads'
import {ADD_LABEL, ADD_PLACEHOLDER, inputValue} from '#view'
import type {GatewayUi} from '#view'

import {costReadout} from '#ai-metering/screen.ts'
import {Directory} from '#gateway/view.ts'
import icon from '#web/icon.svg'
import anthropic from '#web/marks/anthropic.svg'
import openai from '#web/marks/openai.svg'
import opencode from '#web/marks/opencode.svg'

const LOGOS = {anthropic, openai, opencode}

function attributeWhen<A extends string>(condition: boolean, value: A) {
	if (condition) return value
	return undefined
}

type Action = typeof Action.Type
const Action = UiSchema.TaggedEnum({
	Arrow: {forward: Schema.Boolean},
	Clear: {},
	Focus: {},
	Move: {left: Schema.Finite}
})

const ReadCost = Mount.makeStream('ReadGatewayCost', {}, (node: unknown) =>
	Stream.callback<Action>(stream =>
		Effect.acquireRelease(
			Effect.sync(() => {
				if (!(node instanceof HTMLElement)) throw new TypeError('The cost plot needs an HTML element')
				const plot = node
				function clear() {
					if (plot.isConnected) Queue.offerUnsafe(stream, Action.Clear())
				}
				function move(event: PointerEvent) {
					const box = plot.getBoundingClientRect()
					if (event.isPrimary && box.width > 0) {
						Queue.offerUnsafe(stream, Action.Move({left: (PERCENT * (event.clientX - box.left)) / box.width}))
					}
				}
				function release(event: PointerEvent) {
					if (event.pointerType === 'touch') clear()
				}
				function focus() {
					if (plot.matches(':focus-visible')) Queue.offerUnsafe(stream, Action.Focus())
				}
				function keys(event: KeyboardEvent) {
					if (event.key === 'Escape') clear()
					if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
					event.preventDefault()
					Queue.offerUnsafe(stream, Action.Arrow({forward: event.key === 'ArrowRight'}))
				}
				plot.addEventListener('keydown', keys)
				plot.addEventListener('focus', focus)
				plot.addEventListener('blur', clear)
				plot.addEventListener('pointerdown', move)
				plot.addEventListener('pointerup', release)
				plot.addEventListener('pointermove', move)
				plot.addEventListener('pointercancel', clear)
				plot.addEventListener('pointerleave', clear)
				return () => {
					plot.removeEventListener('keydown', keys)
					plot.removeEventListener('focus', focus)
					plot.removeEventListener('blur', clear)
					plot.removeEventListener('pointerdown', move)
					plot.removeEventListener('pointerup', release)
					plot.removeEventListener('pointermove', move)
					plot.removeEventListener('pointercancel', clear)
					plot.removeEventListener('pointerleave', clear)
				}
			}),
			stop => Effect.sync(stop)
		)
	)
)

const Cursor = Component.define({
	message: PointMessage,
	model: Schema.Struct({at: Schema.optional(Schema.Finite)}),
	name: 'GatewayWebCost'
}).make({
	init: () => ({at: undefined}),
	parts: (p, model) => ({
		at: model.at,
		watch: p.part((plot, points: readonly SamplePoint[]) =>
			plot.onMount(
				Mount.map(ReadCost({}), action => {
					const next = pipe(
						Action.match(action, {
							Arrow: arrow => stepPoint(points, model.at, arrow.forward),
							Clear: () => Option.none<SamplePoint>(),
							Focus: () => Array.last(points),
							Move: move => pointNear(points, move.left)
						}),
						Option.map(reading => reading.at),
						Option.getOrUndefined
					)
					if (model.at === next) return Component.noop
					return PointMessage.Point({at: next})
				})
			)
		)
	}),
	update: {Point: ($, action) => $.evolve({at: action.at})}
})

const drawing: GatewayUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.gateway}),
	costTrace: (h, chart, key) => {
		const path = pipe(
			chart.lines,
			Array.map(line => `M${line.from.x} ${line.from.y}L${line.to.x} ${line.to.y}`),
			Array.join('')
		)
		return Cursor(h, {
			key,
			view: cursor => {
				const index = Array.findFirstIndex(chart.points, point => point.at === cursor.at)
				const selected = Option.getOrUndefined(Option.flatMap(index, i => Array.get(chart.points, i)))
				const label = Option.getOrUndefined(
					Option.map(Option.fromUndefinedOr(selected), point => costReadout(point, chart))
				)
				const plot = h.div.class('gateway-cost-plot')
				return cursor
					.watch(plot, chart.points)
					.attrs({
						'aria-label': 'Cost; use Left and Right to read samples, Escape to clear',
						'aria-valuemax': `${chart.points.length}`,
						'aria-valuemin': '0',
						'aria-valuenow': `${Option.getOrElse(index, Function.constant(-1)) + 1}`,
						'aria-valuetext': label ?? 'No sample selected',
						role: 'slider',
						tabindex: '0'
					})
					.children(
						h
							.el('svg')
							.attrs({'aria-hidden': 'true', preserveAspectRatio: 'none', viewBox: '0 0 100 100'})
							.children(
								h.el('path').attrs({class: 'gateway-cost-line', d: path, 'vector-effect': 'non-scaling-stroke'})
							),
						Array.map(chart.dots, point =>
							h.span
								.key(`${point.x}`)
								.class('gateway-cost-dot')
								.attr('aria-hidden', 'true')
								.style({'--gateway-x': `${point.x}%`, '--gateway-y': `${point.y}%`})
						),
						selected !== undefined &&
							h.span
								.class('gateway-cost-cursor')
								.attr('aria-hidden', 'true')
								.style({'--gateway-x': `${selected.left}%`}),
						selected !== undefined &&
							h.span
								.class('gateway-cost-readout')
								.attr('aria-hidden', 'true')
								.style({'--gateway-x': `${selected.left}%`})
								.children(label)
					)
			}
		})
	},
	logos: LOGOS,
	mark: icon,
	pasteField: (h, screen) =>
		screen.directory
			.submit(h.form, 'submit', (payload: unknown) => {
				if (!Predicate.hasProperty(payload, 'fields') || !Predicate.hasProperty(payload.fields, 'entry')) {
					return undefined
				}
				if (Predicate.isString(payload.fields.entry)) return payload.fields.entry
				return undefined
			})
			.children(
				h.label.class('design-key-list-field').children(
					Icon(h, 'link', 17),
					screen.directory
						.edit(h.input, 'input', inputValue)
						.key(screen.fieldVersion)
						.class('design-key-list-paste')
						.attrs({
							'aria-describedby': attributeWhen(screen.fieldError !== undefined, 'gateway-add-error'),
							'aria-invalid': attributeWhen(screen.fieldError !== undefined, 'true'),
							'aria-label': ADD_LABEL,
							autocapitalize: 'none',
							autocomplete: 'off',
							disabled: attributeWhen(screen.busy, ''),
							enterkeyhint: 'go',
							name: 'entry',
							placeholder: ADD_PLACEHOLDER,
							spellcheck: 'false',
							type: 'password'
						})
						.value(screen.directory.draft)
				),
				screen.fieldError !== undefined &&
					h.p.class('design-key-list-alert').id('gateway-add-error').attr('role', 'alert').children(screen.fieldError)
			),
	tokenMark: h =>
		h
			.el('svg')
			.attrs({'aria-hidden': 'true', fill: 'none', height: '15', viewBox: '0 0 16 16', width: '15'})
			.children(
				h
					.el('path')
					.attrs({
						d: 'm1.5 5.2 6.5-3.6 6.5 3.6L8 8.8 1.5 5.2Zm0 3L8 11.8l6.5-3.6m-13 3L8 14.8l6.5-3.6',
						stroke: 'currentColor'
					})
			)
}

const App = GatewayApp(Html.vocabulary, (h, screen) => {
	const stale = Array.some(
		[screen.servers, screen.keys, screen.mcpUsage, screen.aiUsage, screen.directory.key],
		read => read.value !== undefined && read.problem !== undefined
	)
	const ui: GatewayUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
		...drawing,
		...readLayouts<never>(stale),
		listDetail: (host, options) =>
			ListDetail(host, {
				...options,
				keepListFooterVisible: true,
				list: {...options.list, bottom: undefined},
				...(options.list.bottom !== undefined && {listFooter: options.list.bottom}),
				stale,
				workspaceBar: 'always'
			})
	}
	return Directory(h, screen, ui)
})

// The page leaves for the gateway's own address and copies the MCP URL to the clipboard.
const layerActions = Layer.mergeAll(
	Open.toLayer(request =>
		Effect.as(
			leaveForSignIn(() => location.assign(request.path)),
			undefined
		)
	),
	Copy.toLayer(() =>
		Effect.tryPromise({
			catch: cause => AuthError.make({cause, message: 'Couldn’t copy MCP URL'}),
			try: () => navigator.clipboard.writeText(`${location.origin}/mcp`)
		})
	)
)

mountPage(GatewayRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(GatewayRoute), root),
		Layer.provideMerge(layerGateway, Layer.merge(layerActions, layerWebShell('gateway', {snapshots: ['/']})))
	)
)
