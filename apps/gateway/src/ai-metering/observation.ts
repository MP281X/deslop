import type {DateTime} from 'effect'
import {Effect, MutableList, Option, Predicate} from 'effect'

import {Sse} from 'effect/encoding'

import type {AiApp, AiModelId} from '@deslop/runtime/shared/ai'

import type {AiUsageEntry, SpendSource} from './contract.ts'
import {readUsage} from './response.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'

// A direct provider key is its own payer; OpenCode must name one in its response.
const KEY_PAYERS: Record<AiProvider, Option.Option<SpendSource>> = {
	anthropic: Option.some('byok'),
	openai: Option.some('openai'),
	opencode: Option.none()
}
export function observation<E>(
	provider: AiProvider,
	request: {app: Option.Option<AiApp>; at: DateTime.Utc; model: Option.Option<AiModelId>},
	response: {accepted: boolean; sse: boolean},
	save: (entry: AiUsageEntry, payer: SpendSource, final: boolean) => Effect.Effect<void, E>
) {
	return Effect.sync(() => {
		const sse = response.sse
		const state: {current: AiUsageEntry; finalUsage: boolean; pending: string} = {
			current: {
				app: request.app,
				at: request.at,
				cacheReadTokens: 0,
				cacheWriteTokens: 0,
				costSource: 'unknown',
				costUsd: Option.none(),
				estimated: false,
				inputReported: false,
				inputTokens: 0,
				model: request.model,
				outputReported: false,
				outputTokens: 0,
				spendSource: Option.filter(KEY_PAYERS[provider], () => response.accepted)
			},
			finalUsage: false,
			pending: ''
		}
		const updateUsage = Effect.fnUntraced(function* (text: string) {
			// The event's text is the model's output, so the warning carries none of it.
			const read = yield* Effect.catch(Effect.fromResult(readUsage(text, state.current, provider)), () =>
				Effect.as(Effect.logWarning('AI usage was malformed; keeping previously read usage'), {
					entry: state.current,
					finalUsage: false
				})
			)
			state.current = read.entry
			state.finalUsage ||= read.finalUsage
		})
		const decoder = new TextDecoder()
		const events = MutableList.make<string>()
		const parser = Sse.makeParser(event => {
			if (Predicate.isTagged(event, 'Event')) MutableList.append(events, event.data)
		})
		const feed = Effect.fnUntraced(function* (text: string) {
			const error = parser.feed(text)
			for (const eventText of MutableList.toArray(events)) yield* updateUsage(eventText)
			MutableList.clear(events)
			if (error !== undefined) return yield* error
		})
		return {
			save: Effect.catchCause(
				Effect.gen(function* () {
					if (sse) {
						yield* Effect.catchCause(feed(`${decoder.decode()}\n\n`), () =>
							Effect.logWarning('AI usage response could not be read')
						)
					} else {
						yield* updateUsage(state.pending + decoder.decode())
					}
					// A stream that failed, broke off or ended on an in-band error keeps what it read as an incomplete figure.
					if (!state.finalUsage) {
						state.current = {...state.current, costSource: 'unknown'}
					}
					yield* Option.match(state.current.spendSource, {
						onNone: () => Effect.void,
						onSome: spendSource => save(state.current, spendSource, state.finalUsage)
					})
				}),
				error => Effect.logWarning('AI usage could not be saved', error)
			),
			write: (chunk: Uint8Array) =>
				Effect.catchCause(
					Effect.gen(function* () {
						const text = decoder.decode(chunk, {stream: true})
						if (sse) yield* feed(text)
						else if (state.pending.length <= 10 * 1024 * 1024) state.pending += text
					}),
					() => Effect.logWarning('AI usage response could not be read')
				)
		}
	})
}
