import {Option, Predicate, Schema} from 'effect'

import {SdkHttpError, UnauthorizedError} from '@modelcontextprotocol/client'

import {AuthError} from '@deslop/runtime/shared/auth'

import {FailureReason, UpstreamExchangeError, failureMessage} from './contract.ts'
import {statusOf} from './status.ts'

export function describe(cause: unknown, depth = 0): FailureReason {
	if (depth >= 8) return FailureReason.cases.Unknown.make({})
	if (Schema.is(UpstreamExchangeError)(cause)) return cause.reason
	if (Predicate.isTagged(cause, 'TimeoutError')) return FailureReason.cases.Timeout.make({})
	if (cause instanceof SdkHttpError) return FailureReason.cases.HttpStatus.make({code: cause.status})
	if (cause instanceof UnauthorizedError) return FailureReason.cases.Unauthorized.make({})
	const status = Option.getOrUndefined(statusOf(cause))
	if (status !== undefined) return FailureReason.cases.HttpStatus.make({code: status})
	if (Predicate.isError(cause)) {
		// A schema error holds its cause as an Option, a plain error as the value itself.
		const inner = Option.isOption(cause.cause) ? Option.getOrUndefined(cause.cause) : cause.cause
		if (inner !== undefined) return describe(inner, depth + 1)
	}
	if (Schema.is(AuthError)(cause)) {
		return Option.contains(cause.error, 'temporarily_unavailable')
			? FailureReason.cases.Unavailable.make({})
			: FailureReason.cases.Unauthorized.make({})
	}
	if (Predicate.hasProperty(cause, 'code') && cause.code === 'ECONNREFUSED') return FailureReason.cases.Refused.make({})
	return FailureReason.cases.Unknown.make({})
}

// Only fixed failure labels cross the boundary, including the serialized error's optional cause.
export function connectionFailure(prefix: string) {
	return (cause: unknown) => {
		const message = `${prefix}: ${failureMessage(describe(cause))}`
		if (Schema.is(AuthError)(cause)) return AuthError.make({cause: Option.none(), error: cause.error, message})
		return AuthError.make({cause: Option.none(), error: Option.some('temporarily_unavailable'), message})
	}
}
