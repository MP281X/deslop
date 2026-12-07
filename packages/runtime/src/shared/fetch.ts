import {Effect} from 'effect'
import type {Cause, Duration, Schema, Scope} from 'effect'

import {HttpClient, HttpClientResponse} from 'effect/http'
import type {HttpClientError, HttpClientRequest} from 'effect/http'

// The one way to fetch: the request, its status and its body sit inside one deadline whose end releases the body, so a response carried out of it has nothing left to stall on.
export function fetchDecoded<A, E, R>(
	request: HttpClientRequest.HttpClientRequest,
	read: (response: HttpClientResponse.HttpClientResponse) => Effect.Effect<A, E, R>,
	deadline: Duration.Input
): Effect.Effect<
	A,
	E | HttpClientError.HttpClientError | Cause.TimeoutError,
	HttpClient.HttpClient | Exclude<R, Scope.Scope>
> {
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
