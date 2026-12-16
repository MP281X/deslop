import {Cause, Effect, Exit, Function, Metric, Option, Schema} from 'effect'

import {HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded, retryRead} from '@deslop/runtime/shared/fetch'
import {withOutcome} from '@deslop/runtime/shared/spans'

import type {Provider, ProviderStage} from './sources.ts'

export class ProviderReadError extends Schema.TaggedError<ProviderReadError, {readonly brand: unique symbol}>()(
	'ProviderReadError',
	{
		cause: Schema.Union([
			Schema.declare(HttpClientError.isHttpClientError),
			Schema.declare(Cause.isTimeoutError),
			Schema.declare(Schema.isSchemaError)
		]),
		url: Schema.String
	}
) {}

function pageRequest(url: string) {
	return HttpClientRequest.get(url, {
		headers: {
			'user-agent':
				'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
		}
	})
}

export const makeProviderRead = Effect.gen(function* () {
	const http = yield* Effect.context<HttpClient.HttpClient>()
	const providerAttempts = Metric.counter('opm.provider.attempts', {
		description: 'Chapter provider attempts by provider and outcome'
	})
	function report(provider: Provider, outcome: string) {
		return Effect.andThen(
			Effect.annotateCurrentSpan('outcome', outcome),
			Metric.update(Metric.withAttributes(providerAttempts, {outcome, provider}), 1)
		)
	}
	// Each try's deadline covers its body and releases it; rate limits and body timeouts use the same retry budget.
	return {
		// A saved page is dead only when its host says the file is gone; any other answer, error or timeout keeps it.
		probe: Effect.fnUntraced(function* (url: string) {
			// Only a remote page can report that its host removed it.
			const protocol = URL.parse(url)?.protocol
			if (protocol !== 'https:' && protocol !== 'http:') return false
			return yield* Effect.withSpan(
				withOutcome(
					fetchDecoded(
						pageRequest(url),
						response => Effect.succeed(response.status === 404 || response.status === 410),
						'10 seconds'
					).pipe(
						Effect.provideContext(http),
						// The community sites are not callers of ours: their requests carry no trace context.
						Effect.provideService(HttpClient.TracerPropagationEnabled, false)
					)
				).pipe(
					Effect.option,
					Effect.map(Option.getOrElse(Function.constFalse)),
					Effect.tap(dead => Effect.annotateCurrentSpan('dead', dead))
				),
				'Chapters.pageProbe'
			)
		}),
		read: Effect.fnUntraced(function* <A>(
			url: string,
			provider: Provider,
			stage: ProviderStage,
			decode: (
				response: HttpClientResponse.HttpClientResponse
			) => Effect.Effect<A, HttpClientError.HttpClientError | Schema.SchemaError>,
			empty: (answer: A) => boolean
		) {
			return yield* Effect.withSpan(
				withOutcome(
					fetchDecoded(
						pageRequest(url),
						response => Effect.flatMap(HttpClientResponse.filterStatusOk(response), decode),
						'20 seconds'
					).pipe(
						Effect.provideContext(http),
						Effect.provideService(HttpClient.TracerPropagationEnabled, false),
						Effect.exit,
						Effect.tap(exit => {
							if (Exit.isFailure(exit)) return report(provider, 'failed')
							return Effect.andThen(
								Effect.annotateCurrentSpan('empty', empty(exit.value)),
								report(provider, empty(exit.value) ? 'empty' : 'decoded')
							)
						}),
						Effect.flatten,
						retryRead('1 second'),
						Effect.mapError(cause => ProviderReadError.make({cause, url}))
					)
				),
				'Chapters.providerAttempt',
				{attributes: {provider, stage}}
			)
		})
	}
})
