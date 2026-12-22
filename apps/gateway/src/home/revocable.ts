import {Function, Option, Schema, SchemaGetter, Tuple, pipe} from 'effect'

import {SessionId, UserId} from '@deslop/runtime/shared/auth'
import type {ListedSession} from '@deslop/runtime/shared/identity'

import {AiKeyEntry} from '#ai-proxy/contract.ts'
import type {DirectorySession} from '#sessions/contract.ts'
import {UNKNOWN_BROWSER, browserOf, deviceOf} from '#sessions/shared.ts'

// One browser signed in, whoever's it is, by the name its row gives it.
export class SignedBrowser extends Schema.Class<SignedBrowser, {readonly brand: unique symbol}>(
	'gateway/SignedBrowser'
)({
	// When it last did something, or signed in.
	at: Schema.DateTimeUtcFromMillis,
	// The one asking, which signs out from the account instead.
	current: Schema.Boolean,
	id: SessionId,
	person: UserId,
	title: Schema.String
}) {
	// Someone else's says only which browser it is.
	static other(session: DirectorySession) {
		return SignedBrowser.make({
			at: Option.getOrElse(session.lastActivityAt, () => session.createdAt),
			current: false,
			id: session.id,
			person: session.userId,
			title: session.browser
		})
	}

	// The person's own also says where it runs, so two of the same browser read apart.
	static own(session: ListedSession, person: UserId) {
		const browser = browserOf(session.browser)
		const device = deviceOf(session.browser)
		const place = Option.orElse(session.host, () => device)
		return SignedBrowser.make({
			at: Option.getOrElse(session.lastActivityAt, () => session.createdAt),
			current: session.current,
			id: session.id,
			person,
			title: session.current
				? `This ${Option.getOrElse(device, Function.constant('browser'))}`
				: Option.match(place, {
						onNone: Function.constant(browser),
						onSome: found => (browser === UNKNOWN_BROWSER ? found : `${browser} on ${found}`)
					})
		})
	}
}

export type RevocableKeyId = typeof RevocableKeyId.Type
// A saved key by its provider and when it was saved.
export const RevocableKeyId = Schema.String.pipe(Schema.brand('RevocableKeyId'))

export type Revocable = typeof Revocable.Type
// What revoking takes away at the tap, and Undo brings back: a saved key, or a browser signed in.
export const Revocable = Schema.TaggedUnion({
	Key: {id: RevocableKeyId, key: AiKeyEntry},
	Session: {id: SessionId, session: SignedBrowser}
})

export type SignOut = typeof SignOut.Type
// Signing a browser out, as its row's act names it.
export const SignOut = pipe(
	Schema.TemplateLiteralParser(['sign-out:', SessionId]),
	Schema.decodeTo(Schema.toType(Schema.Struct({act: Schema.Literal('sign-out'), id: SessionId})), {
		decode: SchemaGetter.transform(parts => ({act: 'sign-out' as const, id: parts[1]})),
		encode: SchemaGetter.transform(chosen => Tuple.make('sign-out:' as const, chosen.id))
	})
)
