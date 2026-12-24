import {Config, Context, Effect, Layer, Option, Redacted, Schema, pipe} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {HttpClientRequest, UrlParams} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, AuthReason, DEVELOPER, GitHubId, UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import {GitHubClientId, GitHubOAuthState, GitHubToken, GitHubUser} from './contract.ts'
import type {PendingSignIn, SignInParams} from './contract.ts'
import {pendingSignIns} from './pending.ts'
import {accessTokenOf} from './token.ts'

const HEADERS = {accept: 'application/vnd.github+json', 'user-agent': '@deslop/gateway'}
const DEVELOPER_PROFILE = GitHubUser.make({id: GitHubId.make(0), login: DEVELOPER.name})

// How GITHUB_ADMINS names the one account let in: its number, which stays when its login changes hands.
export const AllowedAccount = Schema.String.check(
	Schema.isPattern(/^[1-9]\d*$/u, {message: 'Set GITHUB_ADMINS to the one GitHub user id let in'})
)

// The one person let in; a local install's is its developer. Gateway does not start without knowing who.
export const ownerId = Effect.gen(function* () {
	if (Option.isNone((yield* Origins).domain)) return DEVELOPER.id
	return UserId.make(`github:${yield* Config.schema(AllowedAccount, 'GITHUB_ADMINS')}`)
})

export const noAccess = AuthError.make({
	message: 'This account has no access',
	reason: AuthReason.cases.Refused.make({})
})

function unavailable(message: string) {
	return Effect.mapError(cause =>
		AuthError.make({cause: Option.some(cause), message, reason: AuthReason.cases.Unavailable.make({})})
	)
}

// A sign-in's pending step travels sealed in the browser's own login cookie for ten minutes, so no sign-in can push out another; a Gateway restart drops the key and cancels it.
export class GitHub extends Context.Service<
	GitHub,
	{
		readonly finish: (code: string, pending: PendingSignIn) => Effect.Effect<GitHubUser, AuthError>
		readonly resume: (state: GitHubOAuthState, sealed: string) => Effect.Effect<PendingSignIn, AuthError>
		readonly start: (
			flow: SignInParams
		) => Effect.Effect<{sealed: string; state: GitHubOAuthState; url: string}, AuthError>
	}
>()('@deslop/gateway/github/server/GitHub') {
	// oxlint-disable-next-line @deslop/lint/inferred-service -- two implementations answer to it: GitHub's own, and the developer's without a domain
	static readonly layer = Layer.effect(
		GitHub,
		Effect.gen(function* () {
			const origins = yield* Origins
			const CALLBACK = new URL('/auth/github/callback', origins.app).href
			const sealing = yield* pendingSignIns

			const nonce = Effect.map((yield* SecureRandom.SecureRandom).randomBytes(32), Base64Url.encode)
			const start = Effect.fnUntraced(function* (flow: SignInParams) {
				const state = GitHubOAuthState.make(yield* nonce)
				const verifier = Redacted.make(yield* nonce)
				return {sealed: yield* sealing.seal(state, flow, verifier), state, verifier}
			})
			// Without an issuer there is no GitHub app: the GitHub step returns at once as the developer.
			if (Option.isNone(origins.domain)) {
				return GitHub.of({
					finish: Effect.fn('GitHub.finish')(() => Effect.succeed(DEVELOPER_PROFILE)),
					resume: sealing.open,
					start: Effect.fn('GitHub.start')(function* (flow: SignInParams) {
						const started = yield* start(flow)
						return {
							sealed: started.sealed,
							state: started.state,
							url: `/auth/github/callback?${new URLSearchParams({code: 'development', state: started.state})}`
						}
					}, asAuthError('Cannot start GitHub sign-in'))
				})
			}
			const client = yield* Effect.context<HttpClient.HttpClient>()
			const digest = yield* Digest.Digest
			const provider = yield* Config.all({
				clientId: Config.schema(GitHubClientId, 'GITHUB_CLIENT_ID'),
				secret: Config.Redacted('GITHUB_CLIENT_SECRET')
			})
			const user = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
				return yield* Effect.provideContext(
					fetchDecoded(HttpClientRequest.setHeaders(request, HEADERS), okJson(GitHubUser), '10 seconds'),
					client
				)
			})
			return GitHub.of({
				finish: Effect.fn('GitHub.finish')(function* (code: string, pending: PendingSignIn) {
					const token = yield* fetchDecoded(
						pipe(
							HttpClientRequest.post('https://github.com/login/oauth/access_token'),
							HttpClientRequest.acceptJson,
							HttpClientRequest.bodyUrlParams({
								client_id: provider.clientId,
								client_secret: Redacted.value(provider.secret),
								code,
								code_verifier: Redacted.value(pending.verifier),
								redirect_uri: CALLBACK
							})
						),
						okJson(GitHubToken),
						'10 seconds'
					).pipe(
						Effect.provideContext(client),
						unavailable('GitHub could not finish the sign-in'),
						Effect.flatMap(accessTokenOf)
					)
					return yield* pipe(
						user(HttpClientRequest.bearerToken(HttpClientRequest.get('https://api.github.com/user'), token)),
						unavailable('GitHub could not read the account')
					)
				}),
				resume: sealing.open,
				start: Effect.fn('GitHub.start')(function* (flow: SignInParams) {
					const started = yield* start(flow)
					const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(Redacted.value(started.verifier)))
					const url = new URL('https://github.com/login/oauth/authorize')
					url.search = UrlParams.toString(
						UrlParams.fromInput({
							client_id: provider.clientId,
							code_challenge: Base64Url.encode(hash),
							code_challenge_method: 'S256',
							redirect_uri: CALLBACK,
							state: started.state
						})
					)
					return {sealed: started.sealed, state: started.state, url: url.href}
				}, asAuthError('Cannot start GitHub sign-in'))
			})
		})
	)
}
