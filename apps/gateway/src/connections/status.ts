import {Option, Predicate, Schema} from 'effect'

import {McpClientError} from 'effect/ai'
import {HttpClientError} from 'effect/http'

// The HTTP status a failed request or MCP call carries, if it carries one.
export function statusOf(failure: HttpClientError.HttpClientError | McpClientError.McpClientError) {
	if (Predicate.isTagged(failure, 'HttpClientError')) {
		return failure.reason instanceof HttpClientError.StatusCodeError
			? Option.some(failure.reason.response.status)
			: Option.none()
	}
	return Schema.is(McpClientError.HttpError)(failure.reason) ? Option.some(failure.reason.status) : Option.none()
}
