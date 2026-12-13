import type {DateTime} from 'effect'
import {Effect, MutableList, Option, Predicate} from 'effect'

import {Sse} from 'effect/encoding'

import type {AiApp, AiModelId} from '@deslop/runtime/shared/ai'

import {AiUsageEntry} from './contract.ts'
import type {SpendSource} from './contract.ts'
import {readUsage} from './response.ts'

import type {AiProvider} from '#ai-proxy/contract.ts'

// A direct provider key is its own payer; OpenCode must name one in its response.
const KEY_PAYERS: Record<AiProvider, Option.Option<SpendSource>> = {
	anthropic: Option.some('byok'),
	openai: Option.some('openai'),
	opencode: Option.none()
}
// Commit the receipt as soon as the payer is known, even if nobody ever pulls the body.
export const observation = Effect.fn('Observation.observation')(function* <E>(
	provider: AiProvider,
	request: {app: Option.Option<AiApp>; at: DateTime.Utc; model: Option.Option<AiModelId>},
	response: {accepted: boolean; sse: boolean},
	save: (entry: AiUsageEntry, payer: SpendSource, final: boolean) => Effect.Effect<void, E>
) {
	const state: {current: AiUsageEntry; finalUsage: boolean; pending: string} = {
		current: AiUsageEntry.make({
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
		}),
		finalUsage: false,
		pending: ''
	}
	const persist = Effect.fnUntraced(function* (options: {final: boolean}) {
		const payer = provider === 'opencode' ? state.current.spendSource : KEY_PAYERS[provider]
		if (Option.isNone(payer) || (provider !== 'opencode' && !response.accepted)) return
		yield* Effect.ignore(save(state.current, payer.value, options.final), {
			log: 'Warn',
			message: 'AI usage could not be saved'
		})
	}, Effect.uninterruptible)
	yield* persist({final: false})
	const updateUsage = Effect.fnUntraced(function* (text: string) {
		// The event's text is the model's output, so the warning carries none of it.
		const read = yield* Effect.catch(Effect.fromResult(readUsage(text, state.current, provider)), () =>
			Effect.as(Effect.logWarning('AI usage was malformed; keeping previously read usage'), {
				entry: state.current,
				finalUsage: false
			})
		)
		const confirmed =
			provider === 'opencode' && Option.isNone(state.current.spendSource) && Option.isSome(read.entry.spendSource)
		state.current = read.entry
		state.finalUsage ||= read.finalUsage
		if (confirmed && response.sse) yield* persist({final: false})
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
		if (Predicate.isNotUndefined(error)) return yield* error
	})
	return {
		save: Effect.catchCause(
			Effect.gen(function* () {
				if (response.sse) {
					yield* Effect.catchCause(feed(`${decoder.decode()}\n\n`), () =>
						Effect.logWarning('AI usage response could not be read')
					)
				} else {
					yield* updateUsage(state.pending + decoder.decode())
				}
				yield* persist({final: state.finalUsage})
			}),
			error => Effect.logWarning('AI usage could not be saved', error)
		),
		write: (chunk: Uint8Array) =>
			Effect.catchCause(
				Effect.gen(function* () {
					const text = decoder.decode(chunk, {stream: true})
					if (response.sse) yield* feed(text)
					else if (state.pending.length <= 10 * 1024 * 1024) state.pending += text
				}),
				() => Effect.logWarning('AI usage response could not be read')
			)
	}
})
