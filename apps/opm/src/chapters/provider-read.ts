import {Cause, Effect, Exit, Function, Option, Schedule, Schema} from 'effect'

import {HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse} from 'effect/http'

import {fetchDecoded} from '@deslop/runtime/shared/fetch'

import type {Provider, ProviderStage} from './sources.ts'

const BROWSER =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
export class ProviderReadError extends Schema.TaggedError<ProviderReadError>()('ProviderReadError', {
	cause: Schema.Union([
		Schema.declare(HttpClientError.isHttpClientError),
		Schema.declare(Cause.isTimeoutError),
		Schema.declare(Schema.isSchemaError)
	]),
	url: Schema.String
}) {}

function pageRequest(url: string) {
	return HttpClientRequest.get(url, {headers: {'user-agent': BROWSER}})
}

export const makeProviderRead = Effect.gen(function* () {
	const http = yield* Effect.context<HttpClient.HttpClient>()
	// Each try's deadline covers its body and releases it; rate limits and body timeouts use the same retry budget.
	return {
		// A saved first page is dead only when its host says the file is gone; any other answer, error or timeout keeps it.
		probe: Effect.fnUntraced(function* (url: string) {
			return yield* fetchDecoded(
				pageRequest(url),
				response => Effect.succeed(response.status === 404 || response.status === 410),
				'10 seconds'
			).pipe(
				Effect.provideContext(http),
				Effect.option,
				Effect.map(Option.getOrElse(Function.constFalse)),
				Effect.tap(dead => Effect.annotateCurrentSpan('outcome', dead ? 'dead' : 'alive')),
				Effect.withSpan('Chapters.pageProbe')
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
			return yield* fetchDecoded(
				pageRequest(url),
				response => Effect.flatMap(HttpClientResponse.filterStatusOk(response), decode),
				'20 seconds'
			).pipe(
				Effect.provideContext(http),
				Effect.exit,
				Effect.tap(exit => {
					if (Exit.isFailure(exit)) return Effect.annotateCurrentSpan('outcome', 'failed')
					if (empty(exit.value)) return Effect.annotateCurrentSpan('outcome', 'empty')
					return Effect.annotateCurrentSpan('outcome', 'decoded')
				}),
				Effect.withSpan('Chapters.providerAttempt', {attributes: {provider, stage}}),
				Effect.flatten,
				Effect.retry({schedule: Schedule.exponential('1 second'), times: 2, while: HttpClient.isTransientError}),
				Effect.mapError(cause => ProviderReadError.make({cause, url}))
			)
		})
	}
})
