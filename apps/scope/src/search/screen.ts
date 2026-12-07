import {Array, Function, Option, Predicate, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {observeRead} from '@deslop/runtime/client/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeReadFailure} from '#reads'

import {AppName, SourceLog} from '#telemetry/contract.ts'

type ModeChoice = typeof ModeChoice.Type
const ModeChoice = Schema.Struct({value: Schema.Literals(['operations', 'logs'])})

const LogRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(SourceLog)})
const Message = UiSchema.TaggedEnum({
	Changed: {value: Schema.String},
	Inspect: {item: Schema.OptionFromUndefinedOr(SourceLog)},
	Mode: {logs: Schema.Boolean},
	Read: {result: LogRead, text: Schema.String}
})

export const SourceBrowser = Component.define({
	message: Message,
	model: Schema.Struct({
		inspected: Schema.OptionFromUndefinedOr(SourceLog),
		logs: Schema.Boolean,
		result: LogRead,
		value: Schema.String
	}),
	name: 'ScopeSourceBrowser',
	props: Schema.Struct({app: Schema.OptionFromUndefinedOr(AppName), range: TimeFrame}),
	restore: false
}).make({
	init: () => ({inspected: Option.none(), logs: false, result: AsyncResult.initial(), value: ''}),
	parts: (p, model) => ({
		changeMode: p.part((el, event: string, logs: boolean) => el.on(event, Message.Mode({logs}))),
		// The search's scope chosen under the iPhone's field: `operations` or `logs`.
		chooseMode: p.part((el, event: string) =>
			el.on(event, payload => {
				if (Schema.is(ModeChoice)(payload)) return Message.Mode({logs: payload.value === 'logs'})
				return undefined
			})
		),
		clear: p.part((el, event: string) => el.on(event, Message.Changed({value: ''}))),
		failed: AsyncResult.isFailure(model.result),
		input: p.part((el, event: string) =>
			el.on(event, value => {
				if (Predicate.hasProperty(value, 'value') && Predicate.isString(value.value)) {
					return Message.Changed({value: value.value})
				}
				return undefined
			})
		),
		inspect: p.part((el, event: string, item: Option.Option<SourceLog>) => el.on(event, Message.Inspect({item}))),
		inspected: model.inspected,
		label: model.logs ? 'Search log text' : 'Search operations',
		loading: AsyncResult.isInitial(model.result),
		logs: model.logs,
		rows: Option.getOrElse(AsyncResult.value(model.result), Array.empty<SourceLog>),
		value: model.value
	}),
	subscriptions: $ => {
		const text = String.trim($.model.value)
		if (!$.model.logs || !String.isNonEmpty(text)) return []
		return [
			// A new app or time frame reads again, the text and the results kept until it answers.
			Subscription.make(
				'Scope/SearchLogs',
				`${$.props.range}:${Option.getOrElse($.props.app, Function.constant(''))}:${text}`,
				() =>
					observeRead(
						ScopeReads.useSync(reads => reads.sourceLogs({app: $.props.app, range: $.props.range, text})),
						result => Message.Read({result, text})
					)
			)
		]
	},
	update: {
		Changed: ($, input) => $.evolve({result: AsyncResult.initial(), value: input.value}),
		Inspect: ($, input) => $.evolve({inspected: input.item}),
		// The text stays across a change of mode, as Mail keeps it across mailboxes.
		Mode: ($, input) => $.evolve({logs: input.logs, result: AsyncResult.initial()}),
		Read: ($, input) => {
			if (!$.model.logs || String.trim($.model.value) !== input.text) return $.model
			return $.evolve({result: input.result})
		}
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
