import {Array, Function, Option, Predicate, Schema, String, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {observeSearch} from '@deslop/runtime/client/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeReadFailure} from '#reads'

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

export type SearchDraft = typeof SearchDraft.Type
export const SearchDraft = Schema.Struct({mode: BrowserMode, value: Schema.String})

const LogRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(SourceLog)})
const Message = UiSchema.TaggedEnum({
	Changed: {value: Schema.String},
	// The search folded back into the header: its text cleared, back to the operations.
	Closed: {},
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

export const SourceBrowser = Component.define({
	message: Message,
	// `answers` is the key of the read `result` holds, so a result of another text, app or range is never shown as this one's.
	model: Schema.Struct({
		answers: Schema.String,
		mode: BrowserMode,
		opened: Schema.Boolean,
		result: LogRead,
		value: Schema.String
	}),
	name: 'ScopeSourceBrowser',
	props: Schema.Struct({
		app: Schema.OptionFromUndefinedOr(AppName),
		draft: Schema.OptionFromUndefinedOr(SearchDraft),
		metric: Schema.Boolean,
		range: TimeFrame
	}),
	restore: false
}).make({
	init: $ => ({
		answers: '',
		mode: $.props.metric
			? ('metrics' as const)
			: (Option.getOrUndefined($.props.draft)?.mode ?? ('operations' as const)),
		opened: false,
		result: AsyncResult.initial(),
		value: Option.getOrUndefined($.props.draft)?.value ?? ''
	}),
	onPropsChange: (props, previous) => {
		if (props.metric && !previous.metric) return Message.Mode({mode: 'metrics'})
		if (Option.isNone(previous.draft)) return Option.getOrUndefined(Option.map(props.draft, Message.Resume))
		return undefined
	},
	parts: (p, model) => {
		// A result held for another text, app or range is a read still on its way.
		const current = model.answers === readKey(p.props, model.value)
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
			input: p.part((el, event: string) =>
				el.on(event, value => {
					if (Predicate.hasProperty(value, 'value') && Predicate.isString(value.value)) {
						return Message.Changed({value: value.value})
					}
					return undefined
				})
			),
			label: PLACEHOLDERS[model.mode],
			loading: !current || AsyncResult.isInitial(model.result),
			mode: model.mode,
			open: p.part((el, event: string) => el.on(event, Message.Opened())),
			rows: current
				? Option.getOrElse(AsyncResult.value(model.result), Array.empty<SourceLog>)
				: Array.empty<SourceLog>(),
			// The web draws the field while it is opened, holds text, or searches metrics or logs.
			searching: model.opened || model.value !== '' || model.mode !== 'operations',
			value: model.value
		}
	},
	subscriptions: $ => {
		const text = String.trim($.model.value)
		if ($.model.mode !== 'logs' || !String.isNonEmpty(text)) return []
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
		Closed: $ => $.evolve({mode: 'operations', opened: false, value: ''}),
		// The text stays across a change of mode, as Mail keeps it across mailboxes.
		Mode: ($, input) => $.evolve({mode: input.mode}),
		Opened: $ => $.evolve({opened: true}),
		Read: ($, input) => {
			if ($.model.mode !== 'logs' || input.key !== readKey($.props, $.model.value)) return $.model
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
			if ($.model.value !== '' || $.model.mode !== 'operations') return $.model
			return $.evolve({mode: input.mode, value: input.value})
		}
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
