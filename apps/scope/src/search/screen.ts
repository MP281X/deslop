import {Array, Boolean, Function, Option, Predicate, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {observeRead} from '@deslop/runtime/client/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeReadFailure} from '#reads'

import {AppName, SourceLog} from '#telemetry/contract.ts'

const LogRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(SourceLog)})
const Message = UiSchema.TaggedEnum({
	Changed: {value: Schema.String},
	Inspect: {item: Schema.UndefinedOr(SourceLog)},
	Mode: {logs: Schema.Boolean},
	Read: {result: LogRead, text: Schema.String}
})

export const SourceBrowser = Component.define({
	message: Message,
	model: Schema.Struct({
		inspected: Schema.UndefinedOr(SourceLog),
		logs: Schema.Boolean,
		result: LogRead,
		value: Schema.String
	}),
	name: 'ScopeSourceBrowser',
	props: Schema.Struct({app: Schema.UndefinedOr(AppName), range: TimeFrame}),
	restore: false
}).make({
	init: () => ({inspected: undefined, logs: false, result: AsyncResult.initial(), value: ''}),
	parts: (p, model) => ({
		changeMode: p.part((el, event: string, logs: boolean) => el.on(event, Message.Mode({logs}))),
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
		inspect: p.part((el, event: string, item?: SourceLog) => el.on(event, Message.Inspect({item}))),
		inspected: model.inspected,
		label: Boolean.match(model.logs, {
			onFalse: Function.constant('Search operations'),
			onTrue: Function.constant('Search log text')
		}),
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
			Subscription.make('Scope/SearchLogs', `${$.props.range}:${$.props.app ?? ''}:${text}`, () =>
				observeRead(
					ScopeReads.useSync(reads =>
						reads.sourceLogs({app: Option.fromUndefinedOr($.props.app), range: $.props.range, text})
					),
					result => Message.Read({result, text})
				)
			)
		]
	},
	update: {
		Changed: ($, input) => $.evolve({result: AsyncResult.initial(), value: input.value}),
		Inspect: ($, input) => $.evolve({inspected: input.item}),
		Mode: ($, input) => $.evolve({logs: input.logs, result: AsyncResult.initial(), value: ''}),
		Read: ($, input) => {
			if (!$.model.logs || String.trim($.model.value) !== input.text) return $.model
			return $.evolve({result: input.result})
		}
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
