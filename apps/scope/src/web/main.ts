import {Array, Boolean, Effect, Function, Layer, MutableRef, Option, Schema, Stream} from 'effect'

import {Mount, Router} from 'effect/ui'
import type {View} from 'effect/ui'
import {BrowserHost, Html} from 'effect/ui/html'

import type {PaneLeaf, ToolbarAction} from '@deslop/components/model'
import {hues} from '@deslop/components/styles'
import {Icon, ListDetail, Segmented, webStyle} from '@deslop/components/web'
import {webComponents} from '@deslop/components/web/components'
import {mountPage} from '@deslop/components/web/page'
import {layerWebShell} from '@deslop/runtime/web/shell'

import {scopeApp} from '#app'
import {CopyTrace, ScopeRoute, layerScope} from '#reads'
import {Workspace} from '#view'
import type {ScopeUi} from '#view'

import {sourceFilters, sourceMark} from '#operations/view.ts'
import {SourceBrowser} from '#search/screen.ts'
import {TelemetryError, spanKey} from '#telemetry/contract.ts'
import {SpanDirection, SpanNode, spanInDirection} from '#traces/shared.ts'
import {webTimeline} from '#traces/view.ts'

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
					const remove = Effect.sync(() => node.removeEventListener('keydown', onKeyDown))
					yield* Effect.acquireRelease(
						Effect.sync(() => node.addEventListener('keydown', onKeyDown)),
						Function.constant(remove)
					)
					return Stream.drain(Stream.map(changes, next => MutableRef.set(current, next.spans)))
				})
			)
		)
)

// The app filter scrolls sideways: bring the chosen chip into view, including a deep link's once the apps arrive.
function revealActiveApp(node: HTMLElement) {
	node.querySelector('[aria-pressed="true"]')?.scrollIntoView({block: 'nearest', inline: 'nearest'})
}

const RevealActiveApp = Mount.makeStream(
	'RevealScopeApp',
	{args: {count: Schema.Int, id: Schema.optional(Schema.String)}},
	(node: HTMLElement, _initial, changes) =>
		Stream.drain(
			Stream.concat(
				Stream.fromEffect(Effect.sync(() => revealActiveApp(node))),
				Stream.map(changes, () => revealActiveApp(node))
			)
		)
)

const drawing: ScopeUi<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>> = {
	...webComponents<never>({hue: hues.scope}),
	chart: (h, screen, chart) =>
		h.div
			.onMount(NavigateSpans({spans: chart.spans}))
			.class('design-time-waterfall')
			.attrs({'aria-label': 'Spans', role: 'group'})
			.children(webTimeline(h, screen, chart)),
	chevron: h => h.span.class('design-disclosure').children(Icon(h, 'chevron.down', 14)),
	code: {fontFamily: 'ui-monospace, "SF Mono", "Geist Mono Variable", monospace', overflowWrap: 'anywhere'},
	entry: (h, id, title, row) => h.div.key(id).attr('title', title).children(row),
	flat: true,
	link: (h, _screen, field, style) =>
		h.a.attrs({href: field.url, rel: 'noreferrer', target: '_blank'}).style(webStyle(style)).children(field.value),
	listDetail: (h, options) =>
		h.div.class('design-trace-workspace').children(ListDetail<never, never>(h, {...options, workspaceBar: 'always'})),
	modes: (host, filter) =>
		Segmented(
			host,
			'Scope mode',
			[
				{checked: !filter.logs, id: 'operations', label: 'Operations'},
				{checked: filter.logs, id: 'logs', label: 'Logs'}
			],
			(el, event, idOf) => filter.changeMode(el, event, idOf(undefined) === 'logs')
		),
	resizable: true
}

function keyboardToolbar(actions: readonly ToolbarAction[], menuId: string) {
	return Array.map(actions, action => {
		if (action.id !== menuId || action.menu === undefined) return action
		return {...action, menu: Array.map(action.menu, item => ({...item, palette: true}))}
	})
}

const App = scopeApp(false)(Html.vocabulary, (h, screen) =>
	SourceBrowser(h, {
		key: `source:${screen.directorySource ?? ''}:${screen.range}`,
		props: {app: screen.directorySource, range: screen.range},
		view: filter =>
			Workspace<Html.H<never>, PaneLeaf<View.Input<never>>, View.Content<never>>(
				h,
				{
					...screen,
					detailToolbar: keyboardToolbar(
						Array.filter(screen.detailToolbar, action => action.id !== 'ranges'),
						'traces'
					),
					toolbar: {...screen.toolbar, actions: keyboardToolbar(screen.toolbar.actions, 'ranges')}
				},
				{
					...drawing,
					footer: (host, current) => {
						const filters = sourceFilters(current)
						return host.div
							.attrs({'aria-label': 'Apps', role: 'group'})
							.class('design-app-filter')
							.onMount(RevealActiveApp({count: filters.length, id: current.directorySource}))
							.children(
								Array.map(filters, app => {
									const mark = sourceMark(app.name)
									return app
										.press(host.button, 'click')
										.key(app.id)
										.class('design-control')
										.attrs({
											'aria-label': app.name,
											'aria-pressed': Boolean.match(app.active, {
												onFalse: Function.constant('false' as const),
												onTrue: Function.constant('true' as const)
											}),
											title: app.name,
											type: 'button'
										})
										.children(
											Boolean.match(mark === undefined, {
												onFalse: () => host.img.attrs({alt: '', height: '18', src: mark, width: '18'}),
												onTrue: () => app.name
											})
										)
								})
							)
					}
				},
				filter
			)
	})
)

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
