import {Cause, Effect, Match, Number, Option, Predicate, Result, Schema} from 'effect'

import {SdkHttpError, UnauthorizedError} from '@modelcontextprotocol/client'
import {McpClientError} from 'effect/ai'
import type {CryptoError} from 'effect/crypto'
import {HttpClientError} from 'effect/http'
import type {HttpBody} from 'effect/http'
import type {SqlError} from 'effect/sql'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {FailureReason, UpstreamError, UpstreamExchangeError, failureMessage} from './contract.ts'

// The HTTP status a failed request or MCP call carries, if it carries one.
function statusOf(failure: HttpClientError.HttpClientError | McpClientError.McpClientError) {
	if (Predicate.isTagged(failure, 'HttpClientError')) {
		return failure.reason instanceof HttpClientError.StatusCodeError
			? Option.some(failure.reason.response.status)
			: Option.none()
	}
	return Schema.is(McpClientError.HttpError)(failure.reason) ? Option.some(failure.reason.status) : Option.none()
}

// What an upstream session's calls fail with.
export type ClientError = McpClientError.McpClientError | UpstreamError | Schema.SchemaError | UpstreamExchangeError

// Every failure a connection's steps end in.
export type ConnectionFailure =
	| AuthError
	| Cause.NoSuchElementError
	| Cause.TimeoutError
	| ClientError
	| CryptoError.CryptoError
	| HttpBody.HttpBodyError
	| HttpClientError.HttpClientError
	| SqlError.SqlError

// A cause is whatever was thrown: one of our failures, which describe reads, or the MCP SDK's or fetch's own error, read by its class and code.
// oxlint-disable-next-line @deslop/lint/no-unknown-parameter -- a failure's cause is a Defect, whatever a library threw.
function thrownReason(cause: unknown, depth: number): Result.Result<FailureReason, ConnectionFailure> {
	if (Schema.is(FailureReason)(cause)) return Result.succeed(cause)
	if (depth >= 8) return Result.succeed(FailureReason.cases.Unknown.make({}))
	if (
		Schema.is(UpstreamExchangeError)(cause) ||
		Schema.is(UpstreamError)(cause) ||
		Schema.is(AuthError)(cause) ||
		Cause.isTimeoutError(cause) ||
		HttpClientError.isHttpClientError(cause) ||
		McpClientError.isMcpClientError(cause)
	) {
		return Result.fail(cause)
	}
	if (cause instanceof SdkHttpError) return Result.succeed(FailureReason.cases.HttpStatus.make({code: cause.status}))
	if (cause instanceof UnauthorizedError) return Result.succeed(FailureReason.cases.Unauthorized.make({}))
	if (Predicate.isError(cause) && Predicate.isNotUndefined(cause.cause)) {
		return thrownReason(cause.cause, Number.increment(depth))
	}
	if (Predicate.hasProperty(cause, 'code') && cause.code === 'ECONNREFUSED') {
		return Result.succeed(FailureReason.cases.Refused.make({}))
	}
	return Result.succeed(FailureReason.cases.Unknown.make({}))
}

// A failure that wraps no other: an Auth refusal or outage, or unknown.
function describeOwn(failure: ConnectionFailure) {
	if (Predicate.isTagged(failure, 'AuthError')) {
		return Match.valueTags(failure.reason, {
			Failed: () => FailureReason.cases.Unknown.make({}),
			Refused: () => FailureReason.cases.Unauthorized.make({}),
			SignIn: () => FailureReason.cases.Unauthorized.make({}),
			Unavailable: () => FailureReason.cases.Unavailable.make({})
		})
	}
	return FailureReason.cases.Unknown.make({})
}

// What a connection's failure was: its own reason, its status, or what its cause says; a chain deeper than eight is unknown.
export function describe(failure: ConnectionFailure, depth = 0): FailureReason {
	if (Predicate.isTagged(failure, 'UpstreamExchangeError')) return failure.reason
	if (Predicate.isTagged(failure, 'SchemaError')) return FailureReason.cases.InvalidResponse.make({})
	if (Predicate.isTagged(failure, 'McpClientError') && Predicate.isTagged(failure.reason, 'TimeoutError')) {
		return FailureReason.cases.Timeout.make({})
	}
	if (Predicate.isTagged(failure, 'TimeoutError')) return FailureReason.cases.Timeout.make({})
	const status = Option.getOrUndefined(
		Predicate.isTagged(failure, 'HttpClientError') || Predicate.isTagged(failure, 'McpClientError')
			? statusOf(failure)
			: Option.none()
	)
	if (Predicate.isNotUndefined(status)) return FailureReason.cases.HttpStatus.make({code: status})
	return Option.match(Option.isOption(failure.cause) ? failure.cause : Option.fromUndefinedOr(failure.cause), {
		onNone: () => describeOwn(failure),
		onSome: inner =>
			Result.getOrElse(thrownReason(inner, Number.increment(depth)), found => describe(found, Number.increment(depth)))
	})
}

// Keep only the fixed reason locally and render it once, even across nested service boundaries.
export function connectionFailure(prefix: string) {
	return (cause: ConnectionFailure) => {
		if (Predicate.isTagged(cause, 'AuthError') && Option.exists(cause.cause, Schema.is(FailureReason))) return cause
		const reason = describe(cause)
		return AuthError.make({
			cause: Option.some(reason),
			message: `${prefix} · ${failureMessage(reason)}`,
			reason: Predicate.isTagged(cause, 'AuthError') ? cause.reason : AuthReason.cases.Unavailable.make({})
		})
	}
}

// A storage step's failure, said as the connection's own.
export const asStorageAuthError = Effect.mapError(connectionFailure('MCP storage failed'))

// The bearer was refused before the request ran.
function legacyRefused(error: ClientError | Cause.TimeoutError) {
	return (
		Predicate.isTagged(error, 'UpstreamError') &&
		(error.cause instanceof UnauthorizedError || (error.cause instanceof SdkHttpError && error.cause.status === 401))
	)
}

export function failureOf(
	error: ClientError | Cause.TimeoutError,
	options: {readonly dispatched: boolean; readonly expired: boolean}
) {
	if (Predicate.isTagged(error, 'UpstreamExchangeError')) return error
	const unauthorized =
		legacyRefused(error) ||
		(Predicate.isTagged(error, 'McpClientError') &&
			Schema.is(McpClientError.HttpError)(error.reason) &&
			error.reason.status === 401)
	return UpstreamExchangeError.make({
		expired: options.expired,
		reason: describe(error),
		unauthorized,
		uncertain: options.dispatched && !options.expired && !unauthorized
	})
}
