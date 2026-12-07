import {Effect, Option, Schema} from 'effect'

import {AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {GitHubRefusal} from './contract.ts'
import type {GitHubToken} from './contract.ts'

// Only GitHub's own refusal of the code or the account is the person's to act on; any other refusal is GitHub's or this app's.
export const accessTokenOf = Effect.fn('Token.accessTokenOf')(function* (token: GitHubToken) {
	if (!Schema.is(GitHubRefusal)(token)) return token.access_token
	if (token.error === 'bad_verification_code') {
		return yield* AuthError.make({
			cause: Option.none(),
			message: 'The sign-in expired; sign in again',
			reason: AuthReason.cases.Failed.make({})
		})
	}
	if (token.error === 'unverified_user_email') {
		return yield* AuthError.make({
			cause: Option.none(),
			message: 'GitHub needs a verified email first',
			reason: AuthReason.cases.Refused.make({})
		})
	}
	return yield* AuthError.make({
		cause: Option.none(),
		message: `GitHub could not finish the sign-in: ${token.error}`,
		reason: AuthReason.cases.Unavailable.make({})
	})
})
