import {Schema, pipe} from 'effect'

import {SIGN_IN_APPS} from '@deslop/runtime/shared/apps.gen'
import {GitHubId} from '@deslop/runtime/shared/auth'

export type GitHubOAuthState = typeof GitHubOAuthState.Type
export const GitHubOAuthState = pipe(Schema.NonEmptyString, Schema.brand('OAuthState'))
export const GitHubClientId = pipe(Schema.String, Schema.brand('GitHubClientId'))
export class AppSignIn extends Schema.Opaque<AppSignIn, {readonly brand: unique symbol}>()(
	Schema.Struct({app: Schema.Literals(SIGN_IN_APPS)})
) {}
export type SignInParams = typeof SignInParams.Type
export const SignInParams = Schema.Struct({app: Schema.OptionFromOptionalKey(AppSignIn), next: Schema.NonEmptyString})
// A started sign-in, sealed into its browser's login cookie until GitHub returns.
export type PendingSignIn = typeof PendingSignIn.Type
export const PendingSignIn = Schema.Struct({
	...SignInParams.fields,
	expires: Schema.DateTimeUtcFromMillis,
	verifier: Schema.RedactedFromValue(Schema.NonEmptyString)
})
export const PendingSignInJson = Schema.fromJsonString(PendingSignIn)
export class WaitingSignIn extends Schema.Opaque<WaitingSignIn, {readonly brand: unique symbol}>()(
	Schema.Struct({
		...AppSignIn.fields,
		expires: Schema.DateTimeUtcFromMillis,
		session: Schema.RedactedFromValue(Schema.NonEmptyString)
	})
) {}
export const WaitingSignInJson = Schema.fromJsonString(WaitingSignIn)
export const CallbackParams = Schema.Struct({code: Schema.NonEmptyString, state: GitHubOAuthState})
export type GitHubRefusal = typeof GitHubRefusal.Type
// GitHub answers a refused exchange with 200 and an error code.
export const GitHubRefusal = Schema.Struct({error: Schema.String})
export type GitHubToken = typeof GitHubToken.Type
export const GitHubToken = Schema.Union([
	Schema.Struct({access_token: Schema.RedactedFromValue(Schema.NonEmptyString)}),
	GitHubRefusal
])

export type GitHubUser = typeof GitHubUser.Type
export const GitHubUser = Schema.Struct({
	id: GitHubId,
	login: Schema.NonEmptyString,
	name: Schema.OptionFromOptionalNullOr(Schema.String)
})
