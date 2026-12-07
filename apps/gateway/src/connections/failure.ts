import {Option, Predicate, Schema, pipe} from 'effect'

import {SdkHttpError, UnauthorizedError} from '@modelcontextprotocol/client'

import {AuthError} from '@deslop/runtime/shared/auth'

import {FailureReason, UpstreamExchangeError, failureMessage} from './contract.ts'
import {statusOf} from './status.ts'

// A failure that wraps no other: an Auth refusal, a refused connection, or unknown.
function describeOwn(cause: unknown) {
	if (Schema.is(AuthError)(cause)) {
		return Option.contains(cause.error, 'temporarily_unavailable')
			? FailureReason.cases.Unavailable.make({})
			: FailureReason.cases.Unauthorized.make({})
	}
	if (Predicate.hasProperty(cause, 'code') && cause.code === 'ECONNREFUSED') return FailureReason.cases.Refused.make({})
	return FailureReason.cases.Unknown.make({})
}

export function describe(cause: unknown, depth = 0): FailureReason {
	if (depth >= 8) return FailureReason.cases.Unknown.make({})
	if (Schema.is(UpstreamExchangeError)(cause)) return cause.reason
	if (Predicate.isTagged(cause, 'TimeoutError')) return FailureReason.cases.Timeout.make({})
	if (cause instanceof SdkHttpError) return FailureReason.cases.HttpStatus.make({code: cause.status})
	if (cause instanceof UnauthorizedError) return FailureReason.cases.Unauthorized.make({})
	const status = Option.getOrUndefined(statusOf(cause))
	if (status !== undefined) return FailureReason.cases.HttpStatus.make({code: status})
	return pipe(
		Option.liftPredicate(cause, Predicate.isError),
		// A schema error holds its cause as an Option, a plain error as the value itself.
		Option.flatMap(error =>
			Option.fromUndefinedOr(Option.isOption(error.cause) ? Option.getOrUndefined(error.cause) : error.cause)
		),
		Option.match({onNone: () => describeOwn(cause), onSome: inner => describe(inner, depth + 1)})
	)
}

// Only fixed failure labels cross the boundary, including the serialized error's optional cause.
export function connectionFailure(prefix: string) {
	return (cause: unknown) => {
		const message = `${prefix}: ${failureMessage(describe(cause))}`
		if (Schema.is(AuthError)(cause)) return AuthError.make({cause: Option.none(), error: cause.error, message})
		return AuthError.make({cause: Option.none(), error: Option.some('temporarily_unavailable'), message})
	}
}
