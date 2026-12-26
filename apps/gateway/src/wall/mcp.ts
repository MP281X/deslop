import {Array, DateTime, Duration, Effect, Number, Option, Schema, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {RANGE_DURATIONS} from '@deslop/components/range'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'
import {AuthError, CurrentUser} from '@deslop/runtime/shared/auth'
import {answered} from '@deslop/runtime/shared/spans'

import {AppSpend, Costs, UseRange} from './contract.ts'
import {GatewayWall} from './server.ts'
import {byApp, byModel, costsOver} from './shared.ts'
import {keysView, useView} from './web.ts'

import {AiMetering} from '#ai-metering/server.ts'
import {AiProvider, KeyState, providerKeys} from '#ai-proxy/contract.ts'
import {AiProxy} from '#ai-proxy/server.ts'

const listAiKeys = Tool.make('list_ai_keys', {
	dependencies: [CurrentUser],
	description:
		'Use when the user asks which AI provider keys they saved in Gateway or why their AI calls are refused; lists Anthropic and OpenCode, each Not set, Untested until a call uses it, Accepted, Refused, or Used up when its credit or spending limit is.',
	failure: AuthError,
	parameters: Tool.EmptyParams,
	success: Schema.Struct({
		keys: Schema.Array(Schema.Struct({name: Schema.String, provider: AiProvider, state: KeyState}))
	})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

const Bound = Schema.OptionFromOptionalKey(Schema.DateTimeUtcFromString)
const windowFields = {range: UseRange, since: Bound, until: Bound}

const readAiUse = Tool.make('read_ai_use', {
	dependencies: [CurrentUser],
	description:
		'Metered AI calls, USD and tokens by app and model, highest spend first. Within the last 24h/7d/30d, pass since (inclusive) and optionally until (exclusive) as UTC timestamps for calendar periods. costsUsd runs oldest first in 1/6/24-hour steps respectively, back from until or now; first step may be partial. Null means price unknown, not free. costUncertain marks estimates or missing prices, tokensUncertain missing tokens; omitted flags are false.',
	failure: AuthError,
	parameters: Schema.Struct(windowFields),
	success: Schema.Struct({...windowFields, apps: Schema.Array(AppSpend), costsUsd: Costs})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const gatewayTools = Toolkit.merge(
	viewed(listAiKeys, {dependencies: [CurrentUser], title: 'AI keys'}),
	viewed(readAiUse, {title: 'AI use'})
)

function countCalls(group: ReturnType<typeof byModel>[number]) {
	return {...group, calls: Number.sumAll(Array.map(group.calls, Struct.get('calls')))}
}

export const gatewayToolHandlers = gatewayTools.toLayer(
	Effect.gen(function* () {
		const ai = yield* AiProxy
		const metering = yield* AiMetering
		const wall = yield* GatewayWall
		return gatewayTools.of({
			list_ai_keys: Effect.fnUntraced(function* () {
				return {
					keys: Array.map(providerKeys(yield* ai.keys((yield* CurrentUser).id)), row =>
						Struct.pick(row, ['name', 'provider', 'state'])
					)
				}
			}),
			list_ai_keys_view: Effect.fnUntraced(function* () {
				const tiles = yield* wall.keys((yield* CurrentUser).id)
				return yield* renderMcp(h => keysView(h, tiles))
			}),
			read_ai_use: Effect.fnUntraced(function* (input) {
				const now = yield* DateTime.now
				const earliest = DateTime.subtractDuration(now, RANGE_DURATIONS[input.range])
				const start = Option.getOrElse(input.since, () => earliest)
				const until = Option.getOrElse(input.until, () => now)
				if (
					DateTime.isLessThan(start, earliest) ||
					DateTime.isGreaterThan(until, now) ||
					DateTime.isGreaterThanOrEqualTo(start, until)
				) {
					return yield* answered(
						AuthError.make({message: `Choose an interval within the last ${input.range}.`, reason: 'Invalid'})
					)
				}
				const span = DateTime.distance(start, until)
				const calls = yield* metering.hours((yield* CurrentUser).id, {
					elapsed: {end: Option.isSome(input.until) ? DateTime.subtractDuration(until, '1 millis') : now, start},
					hours: Math.ceil(Duration.toHours(span))
				})
				return {
					...input,
					apps: Array.map(byApp(calls), app =>
						AppSpend.make({
							...countCalls(app),
							app: app.name,
							costsUsd: costsOver(app.calls, input.range, span),
							models: Array.map(byModel(app.calls), countCalls)
						})
					),
					costsUsd: costsOver(calls, input.range, span)
				}
			}),
			read_ai_use_view: input => renderMcp(h => useView(h, input.result))
		})
	})
)
