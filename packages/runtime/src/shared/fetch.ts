import {Effect} from 'effect'
import type {Cause, Duration, Schema, Scope, Stream} from 'effect'

import {HttpClient, HttpClientResponse} from 'effect/http'
import type {HttpClientError, HttpClientRequest} from 'effect/http'

// What a read that hands back the response or its body gets instead of an Effect, so the leak fails where it is used.
type Leak = {readonly 'fetchDecoded returns only a decoded value, never the response or its body': never}

// The one way to fetch: the request, its status and its body sit inside one deadline whose end releases the body, and only the decoded value leaves, so no caller holds a response whose body can stall.
export function fetchDecoded<E, R>(
	request: HttpClientRequest.HttpClientRequest,
	read: (
		response: HttpClientResponse.HttpClientResponse
	) => Effect.Effect<HttpClientResponse.HttpClientResponse | Stream.Stream<unknown, unknown, unknown>, E, R>,
	deadline: Duration.Input
): Leak
export function fetchDecoded<A, E, R>(
	request: HttpClientRequest.HttpClientRequest,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E, R>,
	deadline: Duration.Input
): Effect.Effect<
	A,
	E | HttpClientError.HttpClientError | Cause.TimeoutError,
	HttpClient.HttpClient | Exclude<R, Scope.Scope>
>
export function fetchDecoded<A, E, R>(
	request: HttpClientRequest.HttpClientRequest,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E, R>,
	deadline: Duration.Input
): Effect.Effect<A, unknown, unknown> | Leak {
	// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- the one fetch every other reaches the client through
	return HttpClient.HttpClient.pipe(
		Effect.flatMap(client => HttpClient.withScope(client).execute(request)),
		Effect.flatMap(read),
		Effect.scoped,
		Effect.timeout(deadline)
	)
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
