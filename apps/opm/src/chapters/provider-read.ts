import {Cause, Context, Effect, Function, Option, Schema} from 'effect'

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

// Its host says there is no such page. Any other answer, or none, says nothing of it.
export function isGone(response: HttpClientResponse.HttpClientResponse) {
	return response.status === 404 || response.status === 410
}

export const makeProviderRead = Effect.gen(function* () {
	// The spans here say what a page was read for, which a site's address does not; its host is no caller of ours and is sent no trace.
	const http = Context.add(
		yield* Effect.context<HttpClient.HttpClient>(),
		HttpClient.TracerDisabledWhen,
		Function.constTrue
	)
	// Each try's deadline covers its body and releases it; rate limits and body timeouts use the same retry budget.
	return {
		// A saved page is dead only when its host says so; an error or a timeout keeps it.
		probe: Effect.fnUntraced(function* (url: string) {
			// Only a remote page can report that its host removed it.
			const protocol = URL.parse(url)?.protocol
			if (protocol !== 'https:' && protocol !== 'http:') return false
			return yield* fetchDecoded(pageRequest(url), response => Effect.succeed(isGone(response)), '10 seconds').pipe(
				Effect.provideContext(http),
				withOutcome,
				Effect.option,
				Effect.map(Option.getOrElse(Function.constFalse)),
				Effect.tap(dead => Effect.annotateCurrentSpan('dead', dead)),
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
				Effect.tap(answer => Effect.annotateCurrentSpan('empty', empty(answer))),
				retryRead('1 second'),
				Effect.mapError(cause => ProviderReadError.make({cause, url})),
				withOutcome,
				Effect.withSpan('Chapters.providerAttempt', {attributes: {provider, stage}})
			)
		})
	}
})
