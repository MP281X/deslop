import {Effect, Option, String} from 'effect'

import {answered} from '@deslop/runtime/shared/spans'

import {publicUrl} from '#notes/content.ts'
import {NotesError} from '#notes/contract.ts'

// The renderer runs outside Stash. Do not send parameters, private areas, or opaque share keys to it.
const PUBLIC_PATH = /^\/(?:[a-z\d][a-z\d._~-]*(?:\/[a-z\d][a-z\d._~-]*)*\/?)?$/iu
const PRIVATE_PATH =
	/(?:^|\/)(?:account|admin|auth|authorize|callback|invite|login|oauth2?|private|reset(?:-password)?|session|share|sign-in|signin|signed|sso|token|verify|workspace)(?:[/.~-]|$)/iu
const PRIVATE_HOST =
	/(?:^|\.)(?:localhost|local|internal|ts\.net|docs\.google\.com|drive\.google\.com|dropbox\.com|notion\.so|notion\.site|sharepoint\.com)$/iu
const OPAQUE_KEY = /(?:^|\/)(?:[a-z\d_-]{32,})(?:\/|$)/iu

function plain(url: URL) {
	// URL.search/hash are empty even when a URL has a bare '?' or '#'.
	return (
		String.isEmpty(url.username) &&
		String.isEmpty(url.password) &&
		String.isEmpty(url.port) &&
		Option.isNone(String.match(url.href, /[?#]/u)) &&
		Option.isSome(String.match(url.pathname, PUBLIC_PATH)) &&
		Option.isNone(String.match(url.pathname, PRIVATE_PATH)) &&
		Option.isNone(String.match(url.hostname, PRIVATE_HOST)) &&
		Option.isNone(String.match(url.pathname, OPAQUE_KEY))
	)
}

// It is an answer unless the link failed to be read at all.
export function privateLink(cause: Option.Option<NotesError>) {
	return answered(
		NotesError.make({
			cause,
			message:
				'This link could not be read directly. Stash did not send it to the external article reader because it may be private.',
			reason: Option.some('ReaderPrivate')
		}),
		cause
	)
}

export const readPublicArticle = Effect.fn('Reader.readPublicArticle')(function* <A, E, R>(
	captured: URL,
	target: URL,
	read: (url: URL) => Effect.Effect<A, E, R>
) {
	if (!plain(captured) || !plain(target)) return yield* privateLink(Option.none())
	yield* Effect.mapError(publicUrl(target), error => privateLink(Option.some(error)))
	return yield* read(new URL(`https://r.jina.ai/${target.href}`))
})
