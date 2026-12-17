import {DateTime, Schema, pipe} from 'effect'
import type {Redacted} from 'effect'

import {SIGN_IN_APPS} from '@deslop/components/apps'
import {GitHubId} from '@deslop/runtime/shared/auth'

export type GitHubOAuthState = typeof GitHubOAuthState.Type
export const GitHubOAuthState = pipe(Schema.NonEmptyString, Schema.brand('OAuthState'))
export type GitHubClientId = typeof GitHubClientId.Type
export const GitHubClientId = pipe(Schema.String, Schema.brand('GitHubClientId'))

export class AppSignIn extends Schema.Class<AppSignIn, {readonly brand: unique symbol}>('gateway/AppSignIn')({
	app: Schema.Literals(SIGN_IN_APPS)
}) {}

export class SignInParams extends Schema.Class<SignInParams, {readonly brand: unique symbol}>('gateway/SignInParams')({
	app: Schema.OptionFromOptionalKey(AppSignIn),
	next: Schema.NonEmptyString
}) {}

// A started sign-in, sealed into its browser's login cookie until GitHub returns.
export class PendingSignIn extends Schema.Class<PendingSignIn, {readonly brand: unique symbol}>(
	'gateway/PendingSignIn'
)({
	...SignInParams.fields,
	expires: Schema.DateTimeUtcFromMillis,
	verifier: Schema.RedactedFromValue(Schema.NonEmptyString)
}) {
	// A sign-in stays open for ten minutes from its start.
	static start(flow: SignInParams, verifier: Redacted.Redacted, now: DateTime.Utc) {
		return PendingSignIn.make({app: flow.app, expires: DateTime.add(now, {minutes: 10}), next: flow.next, verifier})
	}

	static isOpen(pending: PendingSignIn, now: DateTime.Utc) {
		return DateTime.isGreaterThan(pending.expires, now)
	}
}

export type PendingSignInJson = typeof PendingSignInJson.Type
export const PendingSignInJson = Schema.fromJsonString(PendingSignIn)

export class WaitingSignIn extends Schema.Class<WaitingSignIn, {readonly brand: unique symbol}>(
	'gateway/WaitingSignIn'
)({
	...AppSignIn.fields,
	expires: Schema.DateTimeUtcFromMillis,
	session: Schema.RedactedFromValue(Schema.NonEmptyString)
}) {}

export type WaitingSignInJson = typeof WaitingSignInJson.Type
export const WaitingSignInJson = Schema.fromJsonString(WaitingSignIn)

export class CallbackParams extends Schema.Class<CallbackParams, {readonly brand: unique symbol}>(
	'gateway/CallbackParams'
)({code: Schema.NonEmptyString, state: GitHubOAuthState}) {}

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
	login: Schema.NonEmptyString,
	name: Schema.OptionFromOptionalNullOr(Schema.String)
}) {}
