import {Array, Function, Option, Predicate, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {noneFor, noneWithin, rangeLabel} from '@deslop/components/format'
import {ownKey} from '@deslop/components/keys'
import {isDeniedCause} from '@deslop/runtime/client/live-stream'
import {observeSearch} from '@deslop/runtime/client/shell'

import {ScopeReads, ScopeReadFailure, ScopeRoute, keptNotice, rangeOf, readProblem, sectionOf} from '#reads'

import {appTitle, type Section} from '#activity/shared.ts'
import {AppName, SourceLog, SourceLogQuery, appName} from '#telemetry/contract.ts'

// What the bar's search looks through in each section, as its label and the iPhone's prompt say.
export const PLACEHOLDERS = {
	logs: 'Search logs',
	metrics: 'Search metrics',
	overview: 'Search routes and apps'
} satisfies Record<Section, string>

// What the searches say in place of rows, the same on the web and the iPhone.
export const SEARCH_WORDS = {
	// With no text the section lists the newest lines, so nothing there means none at all.
	noLogs: (query: string, range: string) =>
		String.isEmpty(query) ? noneWithin('logs', rangeLabel(range)) : noneFor('logs', query),
	noMetrics: (range: string) => noneWithin('metrics', rangeLabel(range)),
	noMetricsFor: (query: string) => noneFor('metrics', query),
	noRoutesFor: (query: string) => noneFor('routes or apps', query)
} as const

export type SearchDraft = typeof SearchDraft.Type
// What a reload restores of the search: its text, which never goes into the URL; the URL keeps the view.
// oxlint-disable-next-line @deslop/lint/schema-class -- The fields of a draft the page saves and the Resume message carries.
export const SearchDraft = Schema.Struct({value: Schema.String})

export type LogRead = typeof LogRead.Type
export const LogRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(SourceLog)})
export type SearchMessage = typeof SearchMessage.Type
export const SearchMessage = UiSchema.TaggedEnum({
	Changed: {value: Schema.String},
	// Escape in the field: its text cleared.
	Closed: {},
	Read: {key: Schema.String, result: LogRead},
	Resume: SearchDraft.fields
})

// What one read asks: the text over the chosen app. A result answers it only under this key.
function readKey(props: {readonly app: Option.Option<AppName>; readonly route: ScopeRoute}, text: string) {
	return `${Option.getOrElse(props.app, Function.constant(''))}:${rangeOf(props.route.search)}:${String.trim(text)}`
}

// The bar's one search: its text stays across sections, finding routes and apps on the Overview, log lines on Logs and metrics on Metrics.
export const SourceBrowser = Component.define({
	message: SearchMessage,
	// `answers` is the key of the read `result` holds, so a result of another text or app is never shown as this one's.
	model: Schema.Struct({answers: Schema.String, result: LogRead, value: Schema.String}),
	name: 'ScopeSourceBrowser',
	props: Schema.Struct({
		app: Schema.OptionFromUndefinedOr(AppName),
		draft: Schema.OptionFromUndefinedOr(SearchDraft),
		route: ScopeRoute,
		web: Schema.Boolean
	}),
	restore: false
}).make({
	init: $ => ({answers: '', result: AsyncResult.initial(), value: Option.getOrUndefined($.props.draft)?.value ?? ''}),
	onPropsChange: (props, previous) => {
		if (!props.web) return undefined
		if (Option.isNone(previous.draft) && Option.isSome(props.draft)) {
			return Option.getOrUndefined(Option.map(props.draft, SearchMessage.Resume))
		}
		return undefined
	},
	parts: (p, model) => {
		// A result held for another text or app is a read still on its way: its rows stay until the answer lands, so typing never blanks the list.
		const current = model.answers === readKey(p.props, model.value)
		const section = sectionOf(p.props.route.search)
		return {
			close: p.part((el, event: string) => el.on(event, SearchMessage.Closed())),
			// The search form's keydown: Escape clears it from the field or its buttons.
			closeKeys: p.part((el, event: string) =>
				el.on(event, ownKey('Escape', SearchMessage.Closed()), {preventDefault: true})
			),
			input: p.part((el, event: string) =>
				el.on(event, value => {
					if (Predicate.hasProperty(value, 'value') && Predicate.isString(value.value)) {
						return SearchMessage.Changed({value: value.value})
					}
					return undefined
				})
			),
			label: PLACEHOLDERS[section],
			loading: !current || AsyncResult.isInitial(model.result),
			notice: current && section === 'logs' ? keptNotice(model.result) : undefined,
			prefix: (log: SourceLog) => (Option.isSome(p.props.app) ? '' : `${appTitle(appName(log.service))} · `),
			problem: current && Option.isNone(AsyncResult.value(model.result)) ? readProblem(model.result) : undefined,
			rows: Option.getOrElse(AsyncResult.value(model.result), Array.empty<SourceLog>),
			section,
			value: model.value
		}
	},
	subscriptions: $ => {
		const text = String.trim($.model.value)
		const key = readKey($.props, text)
		return [
			// Another text or app reads again; the rows of the last answer stay meanwhile.
			sectionOf($.props.route.search) === 'logs' &&
				Subscription.make('Scope/SearchLogs', key, () =>
					observeSearch(
						ScopeReads.useSync(reads =>
							reads.sourceLogs(
								SourceLogQuery.make({
									app: $.props.app,
									range: rangeOf($.props.route.search),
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
		Closed: $ => $.evolve({value: ''}),
		Read: ($, input) => {
			if (sectionOf($.props.route.search) !== 'logs' || input.key !== readKey($.props, $.model.value)) return $.model
			// A repeated search keeps its matching rows during an outage, never across a refusal.
			if ($.model.answers === input.key && Option.isSome(AsyncResult.value($.model.result))) {
				if (AsyncResult.isInitial(input.result)) return $.model
				if (AsyncResult.isFailure(input.result) && !isDeniedCause(input.result.cause)) {
					return $.evolve({
						result: AsyncResult.failureWithPrevious(input.result.cause, {previous: Option.some($.model.result)})
					})
				}
			}
			// A new answer lands over the last one's rows, which waited in its place.
			if (AsyncResult.isInitial(input.result)) return $.model
			return $.evolve({answers: input.key, result: input.result})
		},
		Resume: ($, input) => {
			if (!String.isEmpty($.model.value)) return $.model
			return $.evolve({value: input.value})
		}
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
