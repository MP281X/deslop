import {Array, Function, Option, Predicate, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'

import {noneFor, noneOf, noneWithin, rangeLabel} from '@deslop/components/format'
import {focusTarget, ownKey, pageKeys} from '@deslop/components/keys'
import type {SymbolName, ToolbarOptions} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeSearch} from '@deslop/runtime/client/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeReadFailure, ScopeRoute, keptNotice, readProblem, viewOf, viewSearch} from '#reads'

import {AppName, SourceLog, SourceLogQuery} from '#telemetry/contract.ts'

export const PLACEHOLDERS = {
	logs: 'Search log text',
	metrics: 'Search metrics',
	operations: 'Search operations'
} satisfies Record<BrowserMode, string>

// What the operation, log and metric searches say in place of rows, the same on the web and the iPhone.
export const SEARCH_WORDS = {
	// With no text the view lists the newest lines, so nothing there means none at all.
	noLogs: (query: string) => (String.isEmpty(query) ? noneOf('logs') : noneFor('logs', query)),
	noMetrics: (range: string) => noneWithin('metrics', rangeLabel(range)),
	noMetricsFor: (query: string) => noneFor('metrics', query),
	noOperationsFor: (query: string) => noneFor('operations', query),
	searching: 'Searching logs…'
} as const

export type BrowserMode = typeof BrowserMode.Type
export const BrowserMode = Schema.Literals(['operations', 'logs', 'metrics'])

// What each view is called wherever it is named: its segment, its title and the Back that returns to it.
export const MODE_LABELS = {logs: 'Logs', metrics: 'Metrics', operations: 'Runs'} as const satisfies Record<
	BrowserMode,
	string
>

export const MODES = [
	{id: 'operations', label: MODE_LABELS.operations, symbol: 'square.grid.2x2'},
	{id: 'logs', label: MODE_LABELS.logs, symbol: 'doc.text'},
	{id: 'metrics', label: MODE_LABELS.metrics, symbol: 'waveform.path.ecg'}
] as const satisfies readonly {id: BrowserMode; label: string; symbol: SymbolName}[]

export type SearchDraft = typeof SearchDraft.Type
// What a reload restores of the search: its text, which never goes into the URL; the URL keeps the view.
// oxlint-disable-next-line @deslop/lint/schema-class -- The fields of a draft the page saves and the Resume message carries.
export const SearchDraft = Schema.Struct({value: Schema.String})

export type LogRead = typeof LogRead.Type
export const LogRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(SourceLog)})
export type SearchMessage = typeof SearchMessage.Type
export const SearchMessage = UiSchema.TaggedEnum({
	Changed: {value: Schema.String},
	// Escape in the field: its text cleared, back to the operations.
	Closed: {},
	// The logs' page is open, so its field takes focus.
	Logs: {},
	// `/` asks for the search: on the operations it opens the logs' page, elsewhere it focuses the field.
	Opened: {},
	// A page chosen from the web's sidebar or the iPhone's tab bar: another view with its own search, so the text stays behind.
	Page: {mode: BrowserMode},
	Read: {key: Schema.String, result: LogRead},
	Resume: SearchDraft.fields
})

// The web's field takes focus when its page opens.
const SearchField = focusTarget('ScopeSearchField')

// What one read asks: the text over the chosen app and range. A result answers it only under this key.
function readKey(props: {readonly app: Option.Option<AppName>; readonly range: TimeFrame}, text: string) {
	return `${props.range}:${Option.getOrElse(props.app, Function.constant(''))}:${String.trim(text)}`
}

// A change of view pushes an entry, so the browser's Back returns to the list it left.
function changeView(route: ScopeRoute, mode: BrowserMode) {
	const next = viewSearch(route.search, mode)
	return Command.asNoop(
		Router.patchSearch(
			ScopeRoute,
			route,
			{
				metric: Option.getOrUndefined(Option.map(next.metric, Option.some)),
				operation: Option.getOrUndefined(Option.map(next.operation, Option.some)),
				pane: Option.getOrUndefined(Option.map(next.pane, Option.some)),
				side: Option.getOrUndefined(Option.map(next.side, Option.some)),
				span: Option.getOrUndefined(Option.map(next.span, Option.some)),
				trace: Option.getOrUndefined(Option.map(next.trace, Option.some)),
				view: Option.getOrUndefined(Option.map(next.view, Option.some))
			},
			{history: 'push'}
		)
	)
}

export const SourceBrowser = Component.define({
	message: SearchMessage,
	// `answers` is the key of the read `result` holds, so a result of another text, app or range is never shown as this one's.
	model: Schema.Struct({answers: Schema.String, result: LogRead, value: Schema.String}),
	name: 'ScopeSourceBrowser',
	props: Schema.Struct({
		app: Schema.OptionFromUndefinedOr(AppName),
		draft: Schema.OptionFromUndefinedOr(SearchDraft),
		range: TimeFrame,
		route: ScopeRoute,
		web: Schema.Boolean
	}),
	restore: false
}).make({
	init: $ => ({answers: '', result: AsyncResult.initial(), value: Option.getOrUndefined($.props.draft)?.value ?? ''}),
	onPropsChange: (props, previous) => {
		// Native search owns its focus. A DOM focus command needs the web renderer.
		if (!props.web) return undefined
		if (Option.isNone(previous.draft) && Option.isSome(props.draft)) {
			return Option.getOrUndefined(Option.map(props.draft, SearchMessage.Resume))
		}
		if (viewOf(previous.route.search) !== 'logs' && viewOf(props.route.search) === 'logs') return SearchMessage.Logs()
		return undefined
	},
	parts: (p, model) => {
		// A result held for another text, app or range is a read still on its way.
		const current = model.answers === readKey(p.props, model.value)
		const view = viewOf(p.props.route.search)
		return {
			changeMode: p.part((el, event: string, mode: BrowserMode) => el.on(event, SearchMessage.Page({mode}))),
			// A page chosen in the iPhone's tab bar, by the id its tab names: `operations`, `logs` or `metrics`.
			choosePage: p.part((el, event: string, identify: Parameters<ToolbarOptions['choose']>[2]) =>
				el.on(event, payload =>
					pipe(
						identify(payload),
						Option.flatMap(Schema.decodeUnknownOption(BrowserMode)),
						Option.map(mode => SearchMessage.Page({mode})),
						Option.getOrUndefined
					)
				)
			),
			close: p.part((el, event: string) => el.on(event, SearchMessage.Closed())),
			// The search form's keydown: Escape closes it from the field or its buttons.
			closeKeys: p.part((el, event: string) =>
				el.on(event, ownKey('Escape', SearchMessage.Closed()), {preventDefault: true})
			),
			input: p.part((el, event: string) =>
				el.ref(SearchField.ref).on(event, value => {
					if (Predicate.hasProperty(value, 'value') && Predicate.isString(value.value)) {
						return SearchMessage.Changed({value: value.value})
					}
					return undefined
				})
			),
			label: PLACEHOLDERS[view],
			loading: !current || AsyncResult.isInitial(model.result),
			mode: view,
			notice: current && view === 'logs' ? keptNotice(model.result, 'logs') : undefined,
			problem:
				current && Option.isNone(AsyncResult.value(model.result)) ? readProblem(model.result, 'logs') : undefined,
			rows: current
				? Option.getOrElse(AsyncResult.value(model.result), Array.empty<SourceLog>)
				: Array.empty<SourceLog>(),
			value: model.value
		}
	},
	subscriptions: $ => {
		const text = String.trim($.model.value)
		const key = readKey($.props, text)
		return [
			// `/` opens the search wherever the web draws no field, the operations, even with text kept from an earlier search; where the field shows, the shared keys focus it.
			$.props.web &&
				pageKeys<SearchMessage>({
					'/': viewOf($.props.route.search) === 'operations' ? Option.some(SearchMessage.Opened()) : Option.none()
				}),
			// A new app or time frame reads again, and what was read for another one is not shown meanwhile.
			viewOf($.props.route.search) === 'logs' &&
				Subscription.make('Scope/SearchLogs', key, () =>
					observeSearch(
						ScopeReads.useSync(reads =>
							reads.sourceLogs(
								SourceLogQuery.make({
									app: $.props.app,
									range: $.props.range,
									text: Option.liftPredicate(text, String.isNonEmpty)
								})
							)
						),
						result => SearchMessage.Read({key, result})
					)
				)
		]
	},
	update: {
		Changed: ($, input) => $.evolve({value: input.value}),
		Closed: $ =>
			viewOf($.props.route.search) === 'operations'
				? $.evolve({value: ''})
				: $.evolve({value: ''}).run(changeView($.props.route, 'operations')),
		Logs: $ => $.run(SearchField.focus),
		// The home has no search of its own: `/`, heard only there, opens the logs' search.
		Opened: $ => $.run(changeView($.props.route, 'logs')),
		Page: ($, input) =>
			viewOf($.props.route.search) === input.mode
				? $.model
				: $.evolve({value: ''}).run(changeView($.props.route, input.mode)),
		Read: ($, input) => {
			if (viewOf($.props.route.search) !== 'logs' || input.key !== readKey($.props, $.model.value)) return $.model
			// A repeated search keeps its matching rows during an outage, never across a refusal.
			if ($.model.answers === input.key && Option.isSome(AsyncResult.value($.model.result))) {
				if (AsyncResult.isInitial(input.result)) return $.model
				if (AsyncResult.isFailure(input.result) && !isDeniedCause(input.result.cause)) {
					return $.evolve({
						result: AsyncResult.failureWithPrevious(input.result.cause, {previous: Option.some($.model.result)})
					})
				}
			}
			return $.evolve({answers: input.key, result: input.result})
		},
		Resume: ($, input) => {
			if (!String.isEmpty($.model.value)) return $.model
			return $.evolve({value: input.value})
		}
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
