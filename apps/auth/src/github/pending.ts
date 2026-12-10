import {Cause, DateTime, Effect, Option, Schema} from 'effect'
import type {Redacted} from 'effect'

import {Aead, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'

import {asAuthError, AuthError, AuthReason} from '@deslop/runtime/shared/auth'

import {PendingSignInJson, WaitingSignInJson} from './contract.ts'
import type {GitHubOAuthState, SignInParams, WaitingSignIn} from './contract.ts'

// XChaCha20-Poly1305 takes random nonces of this many bytes.
const NONCE = 24

function expired(cause: unknown) {
	return AuthError.make({
		cause: Option.some(cause),
		message: 'The sign-in expired or began in another browser',
		reason: AuthReason.cases.Failed.make({})
	})
}

// A started sign-in travels sealed under a key only this process holds, with its state as additional data, so a cookie opens only under the state it was issued for, unaltered and for ten minutes.
export const pendingSignIns = Effect.gen(function* () {
	const aead = yield* Aead.Aead
	const random = yield* SecureRandom.SecureRandom
	const key = yield* aead.generateKey(Aead.xchacha20Poly1305)
	const encode = new TextEncoder()
	const decode = new TextDecoder()
	const open = Effect.fnUntraced(function* (purpose: string, sealed: string) {
		const bytes = yield* Effect.fromResult(Base64Url.decode(sealed))
		return decode.decode(
			yield* aead.decrypt(key, bytes.subarray(NONCE), {aad: encode.encode(purpose), nonce: bytes.subarray(0, NONCE)})
		)
	})
	const seal = Effect.fnUntraced(function* (purpose: string, plain: string) {
		const nonce = yield* random.randomBytes(NONCE)
		return Base64Url.encode(
			Uint8Array.from([
				...nonce,
				...(yield* aead.encrypt(key, encode.encode(plain), {aad: encode.encode(purpose), nonce}))
			])
		)
	})
	return {
		open: Effect.fn('GitHub.resume')(function* (state: GitHubOAuthState, sealed: string) {
			const pending = yield* Schema.decodeEffect(PendingSignInJson)(yield* open(`github:${state}`, sealed))
			if (DateTime.isGreaterThan(pending.expires, yield* DateTime.now)) return pending
			return yield* new Cause.NoSuchElementError('The sign-in expired')
		}, Effect.mapError(expired)),
		// Approval keeps the same state and deadline, but can no longer be spent at the GitHub callback.
		openWaiting: Effect.fnUntraced(function* (state: GitHubOAuthState, sealed: string) {
			return yield* Schema.decodeEffect(WaitingSignInJson)(yield* open(`waiting:${state}`, sealed))
		}, Effect.mapError(expired)),
		seal: Effect.fnUntraced(function* (state: GitHubOAuthState, flow: SignInParams, verifier: Redacted.Redacted) {
			const expires = DateTime.add(yield* DateTime.now, {minutes: 10})
			return yield* seal(`github:${state}`, yield* Schema.encodeEffect(PendingSignInJson)({...flow, expires, verifier}))
		}),
		sealWaiting: Effect.fnUntraced(function* (state: GitHubOAuthState, waiting: WaitingSignIn) {
			return yield* seal(`waiting:${state}`, yield* Schema.encodeEffect(WaitingSignInJson)(waiting))
		}, asAuthError('Cannot keep the sign-in waiting'))
	}
})
