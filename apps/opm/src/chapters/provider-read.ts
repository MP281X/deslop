import {Boolean, Cause, Effect, Exit, Function, Option, Schedule, Schema, pipe} from 'effect'

import type {HttpClientResponse} from 'effect/http'
import {HttpClient, HttpClientError, HttpClientRequest} from 'effect/http'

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

export const makeProviderRead = Effect.gen(function* () {
	const client = pipe(
		yield* HttpClient.HttpClient,
		HttpClient.mapRequest(HttpClientRequest.setHeader('user-agent', BROWSER)),
		HttpClient.filterStatusOk,
		HttpClient.withScope
	)
	const probeClient = HttpClient.mapRequest(
		yield* HttpClient.HttpClient,
		HttpClientRequest.setHeader('user-agent', BROWSER)
	)
	// Closing each try releases its response body; rate limits and body timeouts use the same retry budget.
	return {
		// A saved first page is dead only when its host says the file is gone; any other answer, error or timeout keeps it.
		probe: Effect.fnUntraced(function* (url: string) {
			return yield* pipe(
				probeClient.get(url),
				Effect.flatMap(response => Effect.as(response.text, response.status === 404 || response.status === 410)),
				Effect.timeout('10 seconds'),
				Effect.option,
				Effect.map(Option.getOrElse(Function.constFalse)),
				Effect.tap(dead =>
					Effect.annotateCurrentSpan(
						'outcome',
						Boolean.match(dead, {onFalse: Function.constant('alive'), onTrue: Function.constant('dead')})
					)
				),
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
			return yield* pipe(
				client.get(url),
				Effect.flatMap(decode),
				Effect.scoped,
				Effect.timeout('20 seconds'),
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
