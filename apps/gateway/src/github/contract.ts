import {Schema, pipe} from 'effect'

import {SIGN_IN_APPS} from '@deslop/components/apps'

export const GitHubId = pipe(Schema.Int, Schema.brand('GitHubId'))

export type GitHubOAuthState = typeof GitHubOAuthState.Type
export const GitHubOAuthState = pipe(Schema.NonEmptyString, Schema.brand('OAuthState'))

export const SignInApp = Schema.Literals(SIGN_IN_APPS)

export class SignInParams extends Schema.Class<SignInParams, {readonly brand: unique symbol}>('gateway/SignInParams')({
	app: Schema.OptionFromOptionalKey(SignInApp),
	next: Schema.NonEmptyString
}) {}

// A started sign-in, sealed into its browser's login cookie until GitHub returns.
export class PendingSignIn extends Schema.Class<PendingSignIn, {readonly brand: unique symbol}>(
	'gateway/PendingSignIn'
)({
	...SignInParams.fields,
	expires: Schema.DateTimeUtcFromMillis,
	verifier: Schema.RedactedFromValue(Schema.NonEmptyString)
}) {}

export const PendingSignInJson = Schema.fromJsonString(PendingSignIn)

// GitHub answers a refused exchange with 200 and an error code.
export class GitHubRefusal extends Schema.Class<GitHubRefusal, {readonly brand: unique symbol}>(
	'gateway/GitHubRefusal'
)({error: Schema.String}) {}

export class GitHubGrant extends Schema.Class<GitHubGrant, {readonly brand: unique symbol}>('gateway/GitHubGrant')({
	access_token: Schema.RedactedFromValue(Schema.NonEmptyString)
}) {}

export type GitHubToken = typeof GitHubToken.Type
export const GitHubToken = Schema.Union([GitHubGrant, GitHubRefusal])

export class GitHubUser extends Schema.Class<GitHubUser, {readonly brand: unique symbol}>('gateway/GitHubUser')({
	id: GitHubId,
	login: Schema.NonEmptyString
}) {}
