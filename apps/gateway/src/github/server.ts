import {Config, Context, Effect, Layer, Option, Redacted, Schema, pipe} from 'effect'

import {Digest, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'
import {HttpClientRequest, UrlParams} from 'effect/http'
import type {HttpClient} from 'effect/http'

import {Origins} from '@deslop/runtime/server/origins'
import {asAuthError, AuthError, DEVELOPER, UserId} from '@deslop/runtime/shared/auth'
import {fetchDecoded, okJson} from '@deslop/runtime/shared/fetch'

import {GitHubClientId, GitHubOAuthState, GitHubToken, GitHubUser} from './contract.ts'
import type {PendingSignIn, SignInParams} from './contract.ts'
import {pendingSignIns} from './pending.ts'
import {accessTokenOf} from './token.ts'

const HEADERS = {accept: 'application/vnd.github+json', 'user-agent': '@deslop/gateway'}

// How GITHUB_ADMINS names the one account let in: its number, which stays when its login changes hands.
export const AllowedAccount = Schema.String.check(
	Schema.isPattern(/^[1-9]\d*$/u, {message: 'Set GITHUB_ADMINS to the one GitHub user id let in'})
)

// The one person let in; a local install's is its developer. Gateway does not start without knowing who.
export const ownerId = Effect.gen(function* () {
	if (Option.isNone((yield* Origins).domain)) return DEVELOPER.id
	return UserId.make(`github:${yield* Config.schema(AllowedAccount, 'GITHUB_ADMINS')}`)
})

export const noAccess = AuthError.make({message: 'This account has no access', reason: 'Refused'})

function unavailable(message: string) {
	return Effect.mapError(cause => AuthError.make({cause: Option.some(cause), message, reason: 'Unavailable'}))
}

// A sign-in's pending step travels sealed in the browser's own login cookie for ten minutes, so no sign-in can push out another; a Gateway restart drops the key and cancels it.
export class GitHub extends Context.Service<GitHub>()('@deslop/gateway/github/server/GitHub', {
	make: Effect.gen(function* () {
		const origins = yield* Origins
		const CALLBACK = new URL('/auth/github/callback', origins.app).href
		const sealing = yield* pendingSignIns

		const nonce = Effect.map((yield* SecureRandom.SecureRandom).randomBytes(32), Base64Url.encode)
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
		return {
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
				const state = GitHubOAuthState.make(yield* nonce)
				const verifier = yield* nonce
				const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier))
				const url = new URL('https://github.com/login/oauth/authorize')
				url.search = UrlParams.toString(
					UrlParams.fromInput({
						client_id: provider.clientId,
						code_challenge: Base64Url.encode(hash),
						code_challenge_method: 'S256',
						redirect_uri: CALLBACK,
						state
					})
				)
				return {sealed: yield* sealing.seal(state, flow, Redacted.make(verifier)), state, url: url.href}
			}, asAuthError('Cannot start GitHub sign-in'))
		}
	})
}) {
	static readonly layer = Layer.effect(this, this.make)
}
