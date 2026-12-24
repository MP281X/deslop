import {Effect, Schema} from 'effect'

import {AuthError} from '@deslop/runtime/shared/auth'

import {GitHubGrant} from './contract.ts'
import type {GitHubToken} from './contract.ts'

// Only GitHub's own refusal of the code or the account is the person's to act on; any other refusal is GitHub's or this app's.
export const accessTokenOf = Effect.fn('Token.accessTokenOf')(function* (token: GitHubToken) {
	if (Schema.is(GitHubGrant)(token)) return token.access_token
	if (token.error === 'bad_verification_code') {
		return yield* AuthError.make({message: 'The sign-in expired; sign in again', reason: 'Invalid'})
	}
	if (token.error === 'unverified_user_email') {
		return yield* AuthError.make({message: 'GitHub needs a verified email first', reason: 'Refused'})
	}
	return yield* AuthError.make({message: `GitHub could not finish the sign-in: ${token.error}`, reason: 'Unavailable'})
})
