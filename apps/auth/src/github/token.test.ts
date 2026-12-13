import {assert, it} from '@effect/vitest'

import {Effect, Redacted} from 'effect'

import {GitHubGrant, GitHubRefusal} from './contract.ts'
import {accessTokenOf} from './token.ts'

it.effect('an accepted code is the token', () =>
	Effect.map(accessTokenOf(GitHubGrant.make({access_token: Redacted.make('token')})), token =>
		assert.equal(Redacted.value(token), 'token')
	)
)

it.effect.each([
	['bad_verification_code', 'Failed'],
	['unverified_user_email', 'Refused'],
	['incorrect_client_credentials', 'Unavailable'],
	['temporarily_unavailable', 'Unavailable']
] as const)('GitHub refusing with %s', refusal =>
	Effect.map(Effect.flip(accessTokenOf(GitHubRefusal.make({error: refusal[0]}))), error =>
		assert.strictEqual(error.reason._tag, refusal[1])
	)
)
