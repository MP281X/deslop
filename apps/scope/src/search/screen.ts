import {Array, Function, Option, Predicate, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'

import {focusTarget, ownKey, pageKeys} from '@deslop/components/keys'
import type {SymbolName} from '@deslop/components/model'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeSearch} from '@deslop/runtime/client/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeReadFailure, ScopeRoute, keptNotice, readProblem, viewOf, viewSearch} from '#reads'

import {AppName, SourceLog, SourceLogQuery} from '#telemetry/contract.ts'

const PLACEHOLDERS = {
	logs: 'Search log text',
	metrics: 'Search metrics',
	operations: 'Search operations'
} satisfies Record<BrowserMode, string>

export type BrowserMode = typeof BrowserMode.Type
export const BrowserMode = Schema.Literals(['operations', 'logs', 'metrics'])

export const MODES = [
	{id: 'operations', label: 'Runs', symbol: 'square.grid.2x2'},
	{id: 'logs', label: 'Logs', symbol: 'doc.text'},
	{id: 'metrics', label: 'Metrics', symbol: 'waveform.path.ecg'}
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
	// The search folded back into the header: its text cleared, back to the operations.
	Closed: {},
	// The logs' page is open, so its field takes focus.
	Logs: {},
	// A scope chosen under the iPhone's field: the same text searched in another view, a page of its own in the history.
	Mode: {mode: BrowserMode},
	// The header's search opened over the list.
	Opened: {},
	// A page chosen from the web's sidebar: another view with its own search, so the text and an opened field stay behind.
	Page: {mode: BrowserMode},
	Read: {key: Schema.String, result: LogRead},
	Resume: SearchDraft.fields,
	// The list is back on the operations after a close, so the header's search button can take focus.
	Returned: {}
})

// The web's field takes focus when it opens, and the header's button takes it back when the search closes.
const SearchField = focusTarget('ScopeSearchField')
const SearchButton = focusTarget('ScopeSearchButton')

// The web draws the field while it is opened, holds text, or searches metrics or logs.
function searchShown(model: {readonly opened: boolean; readonly value: string}, route: ScopeRoute) {
	return model.opened || !String.isEmpty(model.value) || viewOf(route.search) !== 'operations'
}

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
	model: Schema.Struct({
		answers: Schema.String,
		opened: Schema.Boolean,
		result: LogRead,
		returning: Schema.Boolean,
		value: Schema.String
	}),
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
	init: $ => ({
		answers: '',
		opened: false,
		result: AsyncResult.initial(),
		returning: false,
		value: Option.getOrUndefined($.props.draft)?.value ?? ''
	}),
	onPropsChange: (props, previous) => {
		// Native search owns its focus. A DOM focus command needs the web renderer.
		if (!props.web) return undefined
		if (Option.isNone(previous.draft) && Option.isSome(props.draft)) {
			return Option.getOrUndefined(Option.map(props.draft, SearchMessage.Resume))
		}
		if (viewOf(previous.route.search) !== 'operations' && viewOf(props.route.search) === 'operations') {
			return SearchMessage.Returned()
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
			// The search's scope chosen under the iPhone's field: `operations`, `logs` or `metrics`.
			chooseMode: p.part((el, event: string) =>
				el.on(event, payload => {
					if (Schema.is(Schema.Struct({value: BrowserMode}))(payload)) return SearchMessage.Mode({mode: payload.value})
					return undefined
				})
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
			open: p.part((el, event: string) => el.ref(SearchButton.ref).on(event, SearchMessage.Opened())),
			problem:
				current && Option.isNone(AsyncResult.value(model.result)) ? readProblem(model.result, 'logs') : undefined,
			rows: current
				? Option.getOrElse(AsyncResult.value(model.result), Array.empty<SourceLog>)
				: Array.empty<SourceLog>(),
			searching: searchShown(model, p.props.route),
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
				String.isNonEmpty(text) &&
				Subscription.make('Scope/SearchLogs', key, () =>
					observeSearch(
						ScopeReads.useSync(reads =>
							reads.sourceLogs(SourceLogQuery.make({app: $.props.app, range: $.props.range, text}))
						),
						result => SearchMessage.Read({key, result})
					)
				)
		]
	},
	update: {
		Changed: ($, input) => $.evolve({value: input.value}),
		// The button returns once the header draws it again: now on the operations, or after the route has changed back.
		Closed: $ => {
			if (viewOf($.props.route.search) === 'operations') {
				return $.evolve({opened: false, value: ''}).run(SearchButton.focus)
			}
			return $.evolve({opened: false, returning: true, value: ''}).run(changeView($.props.route, 'operations'))
		},
		Logs: $ => $.run(SearchField.focus),
		// The text stays across a change of scope, as the system's scope bar searches the same text.
		Mode: ($, input) =>
			viewOf($.props.route.search) === input.mode
				? $.model
				: $.evolve({returning: false}).run(changeView($.props.route, input.mode)),
		// The home has no search of its own: `/` there opens the logs' search.
		Opened: $ =>
			viewOf($.props.route.search) === 'operations'
				? $.evolve({opened: false, returning: false}).run(changeView($.props.route, 'logs'))
				: $.evolve({opened: true, returning: false}).run(SearchField.focus),
		Page: ($, input) =>
			viewOf($.props.route.search) === input.mode
				? $.model
				: $.evolve({opened: false, returning: false, value: ''}).run(changeView($.props.route, input.mode)),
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
		},
		Returned: $ => ($.model.returning ? $.evolve({returning: false}).run(SearchButton.focus) : $.model)
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
