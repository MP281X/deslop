import {Duration, Effect, Predicate, Result, Schedule, Tracer} from 'effect'
import type {Schema} from 'effect'

import {Headers, HttpClient, HttpClientError, HttpClientResponse} from 'effect/http'
import type {HttpClientRequest} from 'effect/http'

import {scopedSpans} from '#shared/spans.ts'

// The one way to fetch: the request, its status and its body sit inside one deadline whose end releases the body, so a response carried out of it has nothing left to stall on. The client's span ends with the read, not at the headers.
export function fetchDecoded<A, E, R>(
	request: HttpClientRequest.HttpClientRequest,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E, R>,
	deadline: Duration.Input
) {
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- the one fetch every other reaches the client through
	return HttpClient.HttpClient.pipe(
		Effect.flatMap(client => HttpClient.withScope(client).execute(request)),
		Effect.provideServiceEffect(Tracer.Tracer, scopedSpans),
		Effect.flatMap(read),
		Effect.scoped,
		Effect.timeout(deadline)
	)
}

// Keep one budget across status failures and body timeouts. HttpClient.retryTransient ends at the response headers.
export function retryRead(initial: Duration.Input) {
	const schedule = Schedule.exponential(initial).pipe(
		Schedule.modifyDelay(step => {
			const hint = HttpClientError.isHttpClientError(step.input)
				? step.input.response?.headers['retry-after']
				: undefined
			if (Predicate.isUndefined(hint)) return Effect.succeed(step.duration)
			const parsed = Headers.parseRetryAfter(hint)
			return Effect.succeed(
				Result.isSuccess(parsed)
					? Duration.max(step.duration, Headers.retryAfterDelay(parsed.success, step.now))
					: step.duration
			)
		}),
		Schedule.while(step => Duration.isLessThanOrEqualTo(step.duration, Duration.seconds(30)))
	)
	return <A, E, R>(read: Effect.Effect<A, E, R>) =>
		Effect.retry(read, {schedule, times: 2, while: HttpClient.isTransientError})
}

// The usual read: a success status, then its JSON body decoded.
export function okJson<S extends Schema.Top>(schema: S) {
	return (response: HttpClientResponse.HttpClientResponse) =>
		Effect.flatMap(HttpClientResponse.filterStatusOk(response), HttpClientResponse.schemaBodyJson(schema))
}

// A success status, then its body as text.
export function okText(response: HttpClientResponse.HttpClientResponse) {
	return Effect.flatMap(HttpClientResponse.filterStatusOk(response), ok => ok.text)
}
