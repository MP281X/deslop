import {Array, Function, Option, Predicate, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Command, Component, Router, Subscription, UiSchema} from 'effect/ui'

import {observeSearch} from '@deslop/runtime/client/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeReadFailure, ScopeRoute, viewOf, viewSearch} from '#reads'

import {AppName, SourceLog} from '#telemetry/contract.ts'

const PLACEHOLDERS = {
	logs: 'Search log text',
	metrics: 'Search metrics',
	operations: 'Search operations'
} satisfies Record<BrowserMode, string>

type BrowserMode = typeof BrowserMode.Type
const BrowserMode = Schema.Literals(['operations', 'logs', 'metrics'])

type ModeChoice = typeof ModeChoice.Type
const ModeChoice = Schema.Struct({value: BrowserMode})

// What a reload restores of the search: its text, which never goes into the URL; the URL keeps the view.
export type SearchDraft = typeof SearchDraft.Type
export const SearchDraft = Schema.Struct({value: Schema.String})

const LogRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(SourceLog)})
const Message = UiSchema.TaggedEnum({
	Changed: {value: Schema.String},
	// The search folded back into the header: its text cleared, back to the operations.
	Closed: {},
	// A view chosen from the web's menu or the iPhone's scopes: a page of its own in the history.
	Mode: {mode: BrowserMode},
	// The header's search opened over the list.
	Opened: {},
	Read: {key: Schema.String, result: LogRead},
	Resume: SearchDraft.fields
})

// What one read asks: the text over the chosen app and range. A result answers it only under this key.
function readKey(props: {readonly app: Option.Option<AppName>; readonly range: TimeFrame}, text: string) {
	return `${props.range}:${Option.getOrElse(props.app, Function.constant(''))}:${String.trim(text)}`
}

// A change of view pushes an entry, so the browser's Back returns to the list it left; the log text stays in the field.
function changeView(route: ScopeRoute, mode: BrowserMode) {
	const next = viewSearch(route.search, mode)
	return Command.asNoop(
		Router.patchSearch(
			ScopeRoute,
			route,
			{
				metric: Option.getOrUndefined(Option.map(next.metric, Option.some)),
				pane: Option.getOrUndefined(Option.map(next.pane, Option.some)),
				view: Option.getOrUndefined(Option.map(next.view, Option.some))
			},
			{history: 'push'}
		)
	)
}

export const SourceBrowser = Component.define({
	message: Message,
	// `answers` is the key of the read `result` holds, so a result of another text, app or range is never shown as this one's.
	model: Schema.Struct({answers: Schema.String, opened: Schema.Boolean, result: LogRead, value: Schema.String}),
	name: 'ScopeSourceBrowser',
	props: Schema.Struct({
		app: Schema.OptionFromUndefinedOr(AppName),
		draft: Schema.OptionFromUndefinedOr(SearchDraft),
		range: TimeFrame,
		route: ScopeRoute
	}),
	restore: false
}).make({
	init: $ => ({
		answers: '',
		opened: false,
		result: AsyncResult.initial(),
		value: Option.getOrUndefined($.props.draft)?.value ?? ''
	}),
	onPropsChange: (props, previous) => {
		if (Option.isNone(previous.draft)) return Option.getOrUndefined(Option.map(props.draft, Message.Resume))
		return undefined
	},
	parts: (p, model) => {
		// A result held for another text, app or range is a read still on its way.
		const current = model.answers === readKey(p.props, model.value)
		const view = viewOf(p.props.route.search)
		return {
			changeMode: p.part((el, event: string, mode: BrowserMode) => el.on(event, Message.Mode({mode}))),
			// The search's scope chosen under the iPhone's field: `operations`, `logs` or `metrics`.
			chooseMode: p.part((el, event: string) =>
				el.on(event, payload => {
					if (Schema.is(ModeChoice)(payload)) return Message.Mode({mode: payload.value})
					return undefined
				})
			),
			// The web header's View menu: the item it names is the mode, `operations`, `metrics` or `logs`.
			chooseView: p.part((el, event: string, idOf: (payload: unknown) => Option.Option<string>) =>
				el.on(event, payload =>
					Option.getOrUndefined(
						pipe(
							idOf(payload),
							Option.filter(Schema.is(BrowserMode)),
							Option.map(mode => Message.Mode({mode}))
						)
					)
				)
			),
			close: p.part((el, event: string) => el.on(event, Message.Closed())),
			failed: current && AsyncResult.isFailure(model.result),
			focusOnOpen: model.opened,
			input: p.part((el, event: string) =>
				el.on(event, value => {
					if (Predicate.hasProperty(value, 'value') && Predicate.isString(value.value)) {
						return Message.Changed({value: value.value})
					}
					return undefined
				})
			),
			label: PLACEHOLDERS[view],
			loading: !current || AsyncResult.isInitial(model.result),
			mode: view,
			open: p.part((el, event: string) => el.on(event, Message.Opened())),
			rows: current
				? Option.getOrElse(AsyncResult.value(model.result), Array.empty<SourceLog>)
				: Array.empty<SourceLog>(),
			// The web draws the field while it is opened, holds text, or searches metrics or logs.
			searching: model.opened || model.value !== '' || view !== 'operations',
			value: model.value
		}
	},
	subscriptions: $ => {
		const text = String.trim($.model.value)
		if (viewOf($.props.route.search) !== 'logs' || !String.isNonEmpty(text)) return []
		const key = readKey($.props, text)
		return [
			// A new app or time frame reads again, and what was read for another one is not shown meanwhile.
			Subscription.make('Scope/SearchLogs', key, () =>
				observeSearch(
					ScopeReads.useSync(reads => reads.sourceLogs({app: $.props.app, range: $.props.range, text})),
					result => Message.Read({key, result})
				)
			)
		]
	},
	update: {
		Changed: ($, input) => $.evolve({value: input.value}),
		Closed: $ => {
			const closed = $.evolve({opened: false, value: ''})
			return viewOf($.props.route.search) === 'operations'
				? closed
				: closed.run(changeView($.props.route, 'operations'))
		},
		// The text stays across a change of mode, as Mail keeps it across mailboxes.
		Mode: ($, input) =>
			viewOf($.props.route.search) === input.mode ? $.model : $.run(changeView($.props.route, input.mode)),
		Opened: $ => $.evolve({opened: true}),
		Read: ($, input) => {
			if (viewOf($.props.route.search) !== 'logs' || input.key !== readKey($.props, $.model.value)) return $.model
			// A read asked again for the same text keeps its answer until the new one lands.
			if (
				AsyncResult.isInitial(input.result) &&
				$.model.answers === input.key &&
				Option.isSome(AsyncResult.value($.model.result))
			) {
				return $.model
			}
			return $.evolve({answers: input.key, result: input.result})
		},
		Resume: ($, input) => {
			if ($.model.value !== '') return $.model
			return $.evolve({value: input.value})
		}
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
