import {Array, Function, Option, Predicate, Schema, String} from 'effect'

import {AsyncResult} from 'effect/reactivity'
import {Component, Subscription, UiSchema} from 'effect/ui'

import {observeRead} from '@deslop/runtime/client/shell'
import {TimeFrame} from '@deslop/runtime/shared/time'

import {ScopeReads, ScopeReadFailure} from '#reads'

import {AppName, SourceLog} from '#telemetry/contract.ts'

const PLACEHOLDERS = {
	logs: 'Search log text',
	metrics: 'Search metrics',
	operations: 'Search operations'
} satisfies Record<BrowserMode, string>

type ModeChoice = typeof ModeChoice.Type
const ModeChoice = Schema.Struct({value: Schema.Literals(['operations', 'logs', 'metrics'])})

type BrowserMode = typeof BrowserMode.Type
const BrowserMode = Schema.Literals(['operations', 'logs', 'metrics'])

const LogRead = AsyncResult.Schema({error: ScopeReadFailure, success: Schema.Array(SourceLog)})
const Message = UiSchema.TaggedEnum({
	Changed: {value: Schema.String},
	Mode: {mode: BrowserMode},
	Read: {result: LogRead, text: Schema.String}
})

export const SourceBrowser = Component.define({
	message: Message,
	model: Schema.Struct({mode: BrowserMode, result: LogRead, value: Schema.String}),
	name: 'ScopeSourceBrowser',
	props: Schema.Struct({app: Schema.OptionFromUndefinedOr(AppName), range: TimeFrame}),
	restore: false
}).make({
	init: () => ({mode: 'operations' as const, result: AsyncResult.initial(), value: ''}),
	parts: (p, model) => ({
		changeMode: p.part((el, event: string, mode: BrowserMode) => el.on(event, Message.Mode({mode}))),
		// The search's scope chosen under the iPhone's field: `operations`, `logs` or `metrics`.
		chooseMode: p.part((el, event: string) =>
			el.on(event, payload => {
				if (Schema.is(ModeChoice)(payload)) return Message.Mode({mode: payload.value})
				return undefined
			})
		),
		failed: AsyncResult.isFailure(model.result),
		input: p.part((el, event: string) =>
			el.on(event, value => {
				if (Predicate.hasProperty(value, 'value') && Predicate.isString(value.value)) {
					return Message.Changed({value: value.value})
				}
				return undefined
			})
		),
		label: PLACEHOLDERS[model.mode],
		loading: AsyncResult.isInitial(model.result),
		logs: model.mode === 'logs',
		metrics: model.mode === 'metrics',
		mode: model.mode,
		rows: Option.getOrElse(AsyncResult.value(model.result), Array.empty<SourceLog>),
		value: model.value
	}),
	subscriptions: $ => {
		const text = String.trim($.model.value)
		if ($.model.mode !== 'logs' || !String.isNonEmpty(text)) return []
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
		// The text stays across a change of mode, as Mail keeps it across mailboxes.
		Mode: ($, input) => $.evolve({mode: input.mode, result: AsyncResult.initial()}),
		Read: ($, input) => {
			if ($.model.mode !== 'logs' || String.trim($.model.value) !== input.text) return $.model
			return $.evolve({result: input.result})
		}
	}
})

export type BrowserParts = Component.Headless.Parts<typeof SourceBrowser>
