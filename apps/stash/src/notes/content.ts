import {Array, Effect, Number, Option, Redacted, Result, String, pipe} from 'effect'

import {Dns, NetAddress} from 'effect/net'

import {isPublicIp} from '@deslop/runtime/shared/net'

import {NotesError} from './contract.ts'
import type {Picture} from './contract.ts'
import {URL_PATTERN, isYouTube, plainText, sourceOf} from './shared.ts'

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
			NotesError.make({message: 'Only public web links can be read.', reason: Option.some('Invalid')})
		)
	)
)

export function hasVideo(url: string) {
	return Option.exists(parseUrl(url), link => {
		if (sourceOf(link.href) === 'TikTok') return !String.includes(link.pathname, '/photo/')
		return sourceOf(link.href) === 'X' || isYouTube(link.href)
	})
}

export function commentOf(text: string) {
	return pipe(text, String.replaceAll(new RegExp(URL_PATTERN.source, 'giu'), ''), plainText)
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

function bigEndian(bytes: Uint8Array, at: number, width: number) {
	return Array.reduce(
		Array.range(at, Number.decrement(at + width)),
		0,
		(value, index) => value * 256 + (bytes[index] ?? 0)
	)
}

function littleEndian(bytes: Uint8Array, at: number, width: number) {
	return Number.sumAll(
		Array.map(Array.range(at, Number.decrement(at + width)), index => (bytes[index] ?? 0) * 256 ** (index - at))
	)
}

// A JPEG's size is in its first start-of-frame segment; every other segment says how long it is.
function jpegSide(bytes: Uint8Array, at: number): Option.Option<number> {
	if (at + 9 > bytes.length || bytes[at] !== 0xff) return Option.none()
	const marker = bytes[Number.increment(at)] ?? 0
	if (Number.between(marker, {maximum: 0xcf, minimum: 0xc0}) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
		return Option.some(Number.max(bigEndian(bytes, at + 5, 2), bigEndian(bytes, at + 7, 2)))
	}
	return jpegSide(bytes, at + 2 + bigEndian(bytes, at + 2, 2))
}

// The longer side of a JPEG, PNG, GIF or WebP picture, read from its header.
export function longestSide(bytes: Uint8Array): Option.Option<number> {
	if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpegSide(bytes, 2)
	if (bytes[0] === 0x89 && bytes[1] === 0x50) {
		return Option.some(Number.max(bigEndian(bytes, 16, 4), bigEndian(bytes, 20, 4)))
	}
	if (bytes[0] === 0x47 && bytes[1] === 0x49) {
		return Option.some(Number.max(littleEndian(bytes, 6, 2), littleEndian(bytes, 8, 2)))
	}
	if (bigEndian(bytes, 8, 4) !== 0x57_45_42_50) return Option.none()
	const chunk = bigEndian(bytes, 12, 4)
	// VP8X, VP8L and VP8 keep the size each in their own way.
	if (chunk === 0x56_50_38_58) {
		return Option.some(Number.increment(Number.max(littleEndian(bytes, 24, 3), littleEndian(bytes, 27, 3))))
	}
	if (chunk === 0x56_50_38_4c) {
		const bits = littleEndian(bytes, 21, 4)
		return Option.some(Number.increment(Number.max(bits % 16_384, Math.floor(bits / 16_384) % 16_384)))
	}
	return Option.some(Number.max(littleEndian(bytes, 26, 2) % 16_384, littleEndian(bytes, 28, 2) % 16_384))
}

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
				!Option.exists(longestSide(image.bytes), side => side <= MODEL_IMAGE_SIDE) ||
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
		return yield* NotesError.make({message: 'Only public web links can be read.', reason: Option.some('Invalid')})
	}
	const addresses = yield* Effect.mapError((yield* Dns.Dns).lookup(url.hostname, {family: 'IPv4'}), cause =>
		NotesError.make({cause: Option.some(cause), message: 'The link host could not be found.', reason: Option.none()})
	)
	if (!Array.every(addresses, isPublicIp)) {
		return yield* NotesError.make({message: 'The link points to a private network.', reason: Option.some('Invalid')})
	}
	return {address: Array.headNonEmpty(addresses), url, [Checked]: true} satisfies PublicUrl
})
