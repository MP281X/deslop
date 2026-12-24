import {Array, Effect, Number, Option, Redacted, Result, String, pipe} from 'effect'

import {Dns, NetAddress} from 'effect/net'

import {isPublicIp} from '@deslop/runtime/shared/net'
import {answered} from '@deslop/runtime/shared/spans'

import {NotesError} from './contract.ts'
import type {Picture} from './contract.ts'
import {URL_PATTERN, plainText, sourceOf} from './shared.ts'
import {pictureSize} from './sizes.ts'

function isWebHost(url: URL) {
	return (
		(url.protocol === 'https:' || url.protocol === 'http:') &&
		String.isEmpty(url.username) &&
		String.isEmpty(url.password) &&
		Result.isFailure(NetAddress.ipFromString(url.hostname)) &&
		String.includes(url.hostname, '.')
	)
}

// Validate before provider selection too: oEmbed receives the whole link. Never log the parser's input or base.
export function parseUrl(link: string, options: {base?: URL} = {}) {
	return Option.filter(Option.fromNullishOr(URL.parse(link, options.base)), isWebHost)
}

export const webUrl = Effect.fn('Content.webUrl')((link: string, options: {base?: URL} = {}) =>
	pipe(
		parseUrl(link, options),
		Effect.fromOption,
		Effect.mapError(() =>
			answered(NotesError.make({message: 'Only public web links can be read.', reason: Option.some('Invalid')}))
		)
	)
)

export function hasVideo(url: string) {
	return Option.exists(parseUrl(url), link => {
		const source = sourceOf(link.href)
		return source === 'TikTok' ? !String.includes(link.pathname, '/photo/') : source === 'X' || source === 'YouTube'
	})
}

export function commentOf(text: string) {
	return pipe(text, String.replaceAll(new RegExp(URL_PATTERN.source, 'giu'), ''), plainText)
}

// The owner's words as a document quotes them, on one line and without their links; nothing where they shared a link alone. A picture they wrote in Markdown stays words, or placing the document's own would change the quote.
export function quoteOf(text: string) {
	const words = String.replaceAll(commentOf(text), '![', '[')
	return String.isEmpty(words) ? '' : `> ${words}`
}

// The post's document, its transcript included, cut to about 100,000 tokens, so with the pictures, the prompt and 32,000 output tokens one request stays inside the model's window. A token is about four ASCII characters or one other.
export function fitText(text: string) {
	const tokens = 100_000
	const other = String.length(text) - String.length(String.replaceAll(text, /[\u0080-\u{10ffff}]/gu, ''))
	const estimate = (String.length(text) - other) / 4 + other
	if (estimate <= tokens) return text
	return `${String.slice(text, 0, Math.floor((String.length(text) * tokens) / estimate))}\n[cut here]`
}

// Anthropic refuses a request of many images when one is wider or taller than this.
const MODEL_IMAGE_SIDE = 2000

// Pictures travel as base64 inside Gateway's 10 MiB request: they share 6 MiB in the order given, which puts the preview and the post's own images before video stills, and Anthropic takes at most 5 MB and 100 of them.
const ModelImageBytes = 5_000_000

export function fitPictures(images: readonly Picture[]) {
	return pipe(
		images,
		Array.mapAccum({bytes: 0, count: 0}, (used, image) => {
			const bytes = used.bytes + image.bytes.byteLength
			if (
				image.bytes.byteLength === 0 ||
				image.bytes.byteLength > ModelImageBytes ||
				!Option.exists(pictureSize(image.bytes), found => Number.max(found.width, found.height) <= MODEL_IMAGE_SIDE) ||
				bytes > 6 * 1024 * 1024 ||
				used.count >= 100
			) {
				return [used, Option.none<Picture>()]
			}
			return [{bytes, count: Number.increment(used.count)}, Option.some(image)]
		}),
		result => Array.getSomes(result[1])
	)
}

export function sticky(session: string) {
	return (proxy: Redacted.Redacted) =>
		proxy.pipe(Redacted.value, String.replaceAll('{session}', session), Redacted.make)
}

const Checked = Symbol('@deslop/stash/notes/content/PublicUrl')

// A link to a named web host whose every IPv4 address is public, with the address its fetch is pinned to. Only publicUrl makes one, so a fetcher that takes it cannot be handed a link nobody checked.
export type PublicUrl = {readonly address: NetAddress.IpAddress; readonly url: URL; readonly [Checked]: true}

// A source is read only from a public link; the media tools fetch only links that pass it too.
export const publicUrl = Effect.fn('Content.publicUrl')(function* (url: URL) {
	if (!isWebHost(url)) {
		return yield* answered(
			NotesError.make({message: 'Only public web links can be read.', reason: Option.some('Invalid')})
		)
	}
	const addresses = yield* Effect.mapError((yield* Dns.Dns).lookup(url.hostname, {family: 'IPv4'}), cause =>
		NotesError.make({cause: Option.some(cause), message: 'The link host could not be found.', reason: Option.none()})
	)
	if (!Array.every(addresses, isPublicIp)) {
		return yield* answered(
			NotesError.make({message: 'The link points to a private network.', reason: Option.some('Invalid')})
		)
	}
	return {[Checked]: true, address: Array.headNonEmpty(addresses), url} satisfies PublicUrl
})
