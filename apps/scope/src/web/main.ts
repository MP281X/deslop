import './styles.css'

import {Mount, Router} from '@effect/ui'
import type {View} from '@effect/ui'
import {BrowserHost, Html} from '@effect/ui/html'

import {Array, Boolean, Effect, Function, Layer, MutableRef, Option, Schema, Stream} from 'effect'

import type {PaneLeaf} from '@deslop/components/model'
import {colors, hues} from '@deslop/components/styles'
import {Icon, WatchLayout, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {resized, scopeApp} from '#app'
import type {ScopeScreen} from '#app'
import {CopyTrace, ScopeRoute, layerScope} from '#reads'
import {Workspace} from '#view'
import type {ScopeUi} from '#view'

import {TelemetryError, locatorOf, spanKey} from '#telemetry/contract.ts'
import type {Chart} from '#traces/screen.ts'
import {BAR_FILL, LANE} from '#traces/screen.ts'
import {SpanDirection, SpanNode, spanInDirection} from '#traces/shared.ts'

type H<M> = Html.H<M>

const NavigateSpans = Mount.makeStream(
	'NavigateScopeSpans',
	{args: {spans: Schema.Array(SpanNode)}},
	(node: HTMLElement, initial, changes) =>
		Stream.scoped(
			Stream.unwrap(
				Effect.gen(function* () {
					const current = MutableRef.make(initial.spans)
					function onKeyDown(event: KeyboardEvent) {
						if (!Schema.is(SpanDirection)(event.key)) return
						if (!(event.target instanceof HTMLButtonElement) || event.target.dataset['spanKey'] === undefined) return
						event.preventDefault()
						const next = Option.getOrUndefined(
							spanInDirection(MutableRef.get(current), event.target.dataset['spanKey'], event.key)
						)
						if (next !== undefined) node.querySelector<HTMLButtonElement>(`[data-span-key="${spanKey(next)}"]`)?.focus()
					}
					yield* Effect.acquireRelease(
						Effect.sync(() => node.addEventListener('keydown', onKeyDown)),
						() => Effect.sync(() => node.removeEventListener('keydown', onKeyDown))
					)
					return Stream.drain(Stream.tap(changes, next => Effect.sync(() => MutableRef.set(current, next.spans))))
				})
			)
		)
)

function Waterfall<M>(h: H<M>, screen: ScopeScreen, chart: Chart) {
	return h.div
		.class('scope-waterfall')
		.onMount(NavigateSpans({spans: chart.spans}))
		.children(
			h.div
				.class('scope-axis')
				.attr('aria-hidden', 'true')
				.children(
					Array.map(chart.ticks, tick =>
						h.span
							.key(`${tick.ratio}`)
							.style({left: `${tick.ratio * 100}%`})
							.children(tick.label)
					)
				),
			screen
				.watch(
					h.div,
					Mount.map(WatchLayout({}), size => resized(size.width))
				)
				.class('scope-lanes')
				.attrs({'aria-label': 'Spans', role: 'group'})
				.style({height: `${chart.height}px`})
				.children(
					Array.map(chart.bars, bar =>
						screen
							.selectSpan(h.button, 'click', locatorOf(bar.span))
							.key(spanKey(bar.span))
							.class('scope-mark')
							.attrs({
								'aria-current': Boolean.match(bar.selected, {
									onFalse: Function.constUndefined,
									onTrue: Function.constant('true')
								}),
								'aria-label': bar.description,
								'data-span-key': spanKey(bar.span),
								title: bar.description,
								type: 'button'
							})
							.style({left: `${bar.hit.left}px`, top: `${bar.lane * LANE}px`, width: `${bar.hit.width}px`})
							.children(
								h.span
									.class('scope-bar', bar.failed && 'scope-bar-failed')
									.attr('aria-hidden', 'true')
									.style({
										backgroundColor: Boolean.match(bar.failed, {
											onFalse: Function.constant(`light-dark(${colors.accent.scope}, ${BAR_FILL})`),
											onTrue: Function.constant(colors.error)
										}),
										left: `${bar.left - bar.hit.left}px`,
										width: `${bar.bar}px`
									})
									.children(bar.place === 'inside' && h.span.children(bar.label)),
								bar.place !== 'inside' &&
									h.span
										.class('scope-after')
										.attr('aria-hidden', 'true')
										.style(
											Boolean.match(bar.place === 'before', {
												onFalse: () => ({left: `${bar.left - bar.hit.left + bar.bar + 4}px`}),
												onTrue: () => ({right: `${bar.hit.width - (bar.left - bar.hit.left) + 4}px`})
											})
										)
										.children(bar.label)
							)
					)
				)
		)
}

const drawing: ScopeUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.scope}),
	chart: Waterfall,
	chevron: h => h.span.style({color: colors.secondary, display: 'flex'}).children(Icon(h, 'chevron.down', 14)),
	code: {fontFamily: 'ui-monospace, "SF Mono", "Geist Mono Variable", monospace', overflowWrap: 'anywhere'},
	entry: (h, id, title, row) => h.div.key(id).attr('title', title).children(row),
	link: (h, _screen, field, style) =>
		h.a
			.attrs({href: field.url, rel: 'noreferrer', target: '_blank'})
			.style({...webStyle(style), textDecoration: 'underline'})
			.children(field.value),
	resizable: true
}

const App = scopeApp(false)(Html.vocabulary, (h, screen) => Workspace(h, screen, drawing))

const clipboard = CopyTrace.toLayer(request =>
	Effect.tryPromise({
		catch: cause => TelemetryError.make({cause, message: 'Couldn’t copy trace link'}),
		try: () => navigator.clipboard.writeText(new URL(request.path, location.origin).href)
	})
)

// Scope does not trace itself.
mountPage(ScopeRoute, root =>
	Layer.provide(
		BrowserHost.mount(App, Router.props(ScopeRoute), root),
		Layer.provideMerge(layerScope, Layer.merge(clipboard, layerWebShell('scope', {snapshots: ['/'], telemetry: false})))
	)
)
