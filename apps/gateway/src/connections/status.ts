import {Option, Schema} from 'effect'

import {McpClientError} from 'effect/ai'
import {HttpClientError} from 'effect/http'

// The HTTP status a failed request or MCP call carries, if it carries one.
export function statusOf(cause: unknown) {
	if (HttpClientError.isHttpClientError(cause) && cause.reason instanceof HttpClientError.StatusCodeError) {
		return Option.some(cause.reason.response.status)
	}
	if (McpClientError.isMcpClientError(cause) && Schema.is(McpClientError.HttpError)(cause.reason)) {
		return Option.some(cause.reason.status)
	}
	return Option.none()
}
