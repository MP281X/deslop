import {Array, Duration, Effect, Schema, Struct} from 'effect'

import {Tool, Toolkit} from 'effect/ai'

import {RANGE_DURATIONS} from '@deslop/components/range'
import {renderMcp, viewed} from '@deslop/runtime/server/mcp-app'
import {AuthError, CurrentUser} from '@deslop/runtime/shared/auth'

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

const readAiUse = Tool.make('read_ai_use', {
	dependencies: [CurrentUser],
	description:
		'Use when the user asks what AI cost or how many tokens it used; gives the cost in dollars and the tokens of each app and each of its models over the last 24 hours, 7 days or 30 days, the most spent first.',
	failure: AuthError,
	parameters: Schema.Struct({range: UseRange}),
	success: Schema.Struct({apps: Schema.Array(AppSpend), costsUsd: Costs, range: UseRange})
})
	.annotate(Tool.Readonly, true)
	.annotate(Tool.Strict, true)

export const gatewayTools = Toolkit.merge(
	viewed(listAiKeys, {dependencies: [CurrentUser], title: 'AI keys'}),
	viewed(readAiUse, {title: 'AI use'})
)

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
				const hours = Duration.toHours(RANGE_DURATIONS[input.range])
				const calls = yield* metering.hours((yield* CurrentUser).id, {elapsed: true, hours})
				return {
					apps: Array.map(byApp(calls), app =>
						AppSpend.make({
							...app,
							app: app.name,
							costsUsd: costsOver(app.calls, input.range),
							models: byModel(app.calls)
						})
					),
					costsUsd: costsOver(calls, input.range),
					range: input.range
				}
			}),
			read_ai_use_view: input => renderMcp(h => useView(h, input.result))
		})
	})
)
