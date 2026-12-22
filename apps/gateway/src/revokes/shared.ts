import {Function, Option, Schema, SchemaGetter, Tuple, pipe} from 'effect'

import {SessionId} from '@deslop/runtime/shared/auth'

import {AiKeyEntry, AiKeyId} from '#ai-proxy/contract.ts'
import type {ListedSession} from '#sessions/contract.ts'
import {UNKNOWN_BROWSER, browserOf, deviceOf} from '#sessions/shared.ts'

// One browser signed in, by the name its row gives it.
export class SignedBrowser extends Schema.Class<SignedBrowser, {readonly brand: unique symbol}>(
	'gateway/SignedBrowser'
)({
	// When it last did something, or signed in.
	at: Schema.DateTimeUtcFromMillis,
	// The one asking, which signs out from the account instead.
	current: Schema.Boolean,
	id: SessionId,
	title: Schema.String
}) {
	// With where it runs, so two of the same browser read apart.
	static of(session: ListedSession) {
		const browser = browserOf(session.browser)
		const device = deviceOf(session.browser)
		const place = Option.orElse(session.host, () => device)
		return SignedBrowser.make({
			at: Option.getOrElse(session.lastActivityAt, () => session.createdAt),
			current: session.current,
			id: session.id,
			title: session.current
				? `This ${Option.getOrElse(device, Function.constant('browser'))}`
				: Option.match(place, {
						onNone: Function.constant(browser),
						onSome: found => (browser === UNKNOWN_BROWSER ? found : `${browser} on ${found}`)
					})
		})
	}
}

export type Revocable = typeof Revocable.Type
// What revoking takes away at the tap, and Undo brings back: a saved key, or a browser signed in.
export const Revocable = Schema.TaggedUnion({
	Key: {id: AiKeyId, key: AiKeyEntry},
	Session: {id: SessionId, session: SignedBrowser}
})

export type SignOut = typeof SignOut.Type
// Signing a browser out, as its row's act names it.
export const SignOut = pipe(
	Schema.TemplateLiteralParser(['sign-out:', SessionId]),
	Schema.decodeTo(Schema.toType(SessionId), {
		decode: SchemaGetter.transform(parts => parts[1]),
		encode: SchemaGetter.transform(id => Tuple.make('sign-out:' as const, id))
	})
)
