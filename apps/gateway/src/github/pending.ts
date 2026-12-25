import {Cause, DateTime, Effect, Option, Schema, Struct} from 'effect'
import type {Redacted} from 'effect'

import {Aead, SecureRandom} from 'effect/crypto'
import {Base64Url} from 'effect/encoding'

import {AuthError} from '@deslop/runtime/shared/auth'

import {PendingSignIn, PendingSignInJson} from './contract.ts'
import type {GitHubOAuthState, SignInParams} from './contract.ts'

// XChaCha20-Poly1305 takes random nonces of this many bytes.
const NONCE = 24

// A started sign-in travels sealed under a key only this process holds, with its state as additional data, so a cookie opens only under the state it was issued for, unaltered and for ten minutes.
export const pendingSignIns = Effect.gen(function* () {
	const aead = yield* Aead.Aead
	const random = yield* SecureRandom.SecureRandom
	const key = yield* aead.generateKey(Aead.xchacha20Poly1305)
	const encode = new TextEncoder()
	const decode = new TextDecoder()
	return {
		open: Effect.fn('GitHub.resume')(
			function* (state: GitHubOAuthState, sealed: string) {
				const bytes = yield* Effect.fromResult(Base64Url.decode(sealed))
				const plain = yield* aead.decrypt(key, bytes.subarray(NONCE), {
					aad: encode.encode(state),
					nonce: bytes.subarray(0, NONCE)
				})
				const pending = yield* Schema.decodeEffect(PendingSignInJson)(decode.decode(plain))
				if (DateTime.isGreaterThan(pending.expires, yield* DateTime.now)) return pending
				return yield* new Cause.NoSuchElementError('The sign-in expired')
			},
			Effect.mapError(cause =>
				AuthError.make({
					cause: Option.some(cause),
					message: 'The sign-in expired or began in another browser',
					reason: 'Invalid'
				})
			)
		),
		seal: Effect.fnUntraced(function* (state: GitHubOAuthState, flow: SignInParams, verifier: Redacted.Redacted) {
			const expires = DateTime.add(yield* DateTime.now, {minutes: 10})
			const pending = PendingSignIn.make({...Struct.pick(flow, ['app', 'next']), expires, verifier})
			const plain = encode.encode(yield* Schema.encodeEffect(PendingSignInJson)(pending))
			const nonce = yield* random.randomBytes(NONCE)
			return Base64Url.encode(
				Uint8Array.from([...nonce, ...(yield* aead.encrypt(key, plain, {aad: encode.encode(state), nonce}))])
			)
		})
	}
})
