import {Array, Effect, Filter, Number, Option, Redacted, Result, String, pipe} from 'effect'

import {Dns, NetAddress} from 'effect/net'

import {isPublicIp} from '@deslop/runtime/shared/net'

import {NotesError} from './contract.ts'
import type {Picture} from './contract.ts'
import {URL_PATTERN, isYouTube, sourceOf} from './shared.ts'

export function hasVideo(url: string) {
	const link = new URL(url)
	if (sourceOf(url) === 'TikTok') return !String.includes(link.pathname, '/photo/')
	return sourceOf(url) === 'X' || isYouTube(url)
}

export function plainText(text: string) {
	return pipe(text, String.replaceAll(/\s+/gu, ' '), String.trim)
}

export function commentOf(text: string) {
	return pipe(text, String.replaceAll(new RegExp(URL_PATTERN.source, 'giu'), ''), plainText)
}

// The text search indexes and reads, so both sides spell a word alike: compatibility and decomposed forms folded, a language name such as c++ or c# one word of its own, and each character of Chinese and Japanese, written without spaces, a word, so a phrase of them matches inside a longer run.
export function searchable(text: string) {
	return pipe(
		text,
		String.normalize('NFKC'),
		String.replaceAll(/(?<letter>\p{L})\+\+(?![\p{L}\p{N}+])/gu, '$<letter>plusplus'),
		String.replaceAll(/(?<letter>\p{L})#(?![\p{L}\p{N}#])/gu, '$<letter>sharp'),
		String.replaceAll(/(?<glyph>[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])/gu, ' $<glyph> '),
		plainText
	)
}

// A query's lowercase words: a `#word` names a tag every result carries, any other word is text every result contains; a word search cannot index, such as lone punctuation, asks for nothing.
export function queryWords(query: string) {
	const [tags, terms] = Array.partition(
		pipe(query, String.toLowerCase, String.split(/\s+/u), Array.filter(String.isNonEmpty)),
		Filter.fromPredicate(String.startsWith('#'))
	)
	return {
		tags: pipe(tags, Array.map(String.slice(1)), Array.filter(String.isNonEmpty)),
		terms: pipe(
			terms,
			Array.map(searchable),
			Array.filter(term => Option.isSome(String.match(term, /[\p{L}\p{N}]/u)))
		)
	}
}

function tokensOf(text: string) {
	const other = String.length(text) - String.length(String.replaceAll(text, /[\u0080-\u{10ffff}]/gu, ''))
	return (String.length(text) - other) / 4 + other
}

function cut(text: string, tokens: number) {
	const estimate = tokensOf(text)
	if (estimate <= tokens) return text
	return `${String.slice(text, 0, Math.floor((String.length(text) * tokens) / estimate))}\n[cut here]`
}

// The content and the transcript share one budget of about 100,000 tokens, so with the pictures, the prompt and 32,000 output tokens one request stays inside the model's window; a short one leaves its share to the other.
export function fitText(content: string, transcript: string) {
	const budget = 100_000
	const half = budget / 2
	return {
		content: cut(content, Number.max(half, budget - tokensOf(transcript))),
		transcript: cut(transcript, Number.max(half, budget - tokensOf(content)))
	}
}

// Anthropic refuses a request of many images when one is wider or taller than this.
const MODEL_IMAGE_SIDE = 2000

function bigEndian(bytes: Uint8Array, at: number, width: number) {
	return Array.reduce(Array.range(at, at + width - 1), 0, (value, index) => value * 256 + (bytes[index] ?? 0))
}

function littleEndian(bytes: Uint8Array, at: number, width: number) {
	return Number.sumAll(Array.map(Array.range(at, at + width - 1), index => (bytes[index] ?? 0) * 256 ** (index - at)))
}

// A JPEG's size is in its first start-of-frame segment; every other segment says how long it is.
function jpegSide(bytes: Uint8Array, at: number): Option.Option<number> {
	if (at + 9 > bytes.length || bytes[at] !== 0xff) return Option.none()
	const marker = bytes[at + 1] ?? 0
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
		return Option.some(Number.max(littleEndian(bytes, 24, 3), littleEndian(bytes, 27, 3)) + 1)
	}
	if (chunk === 0x56_50_38_4c) {
		const bits = littleEndian(bytes, 21, 4)
		return Option.some(Number.max(bits % 16_384, Math.floor(bits / 16_384) % 16_384) + 1)
	}
	return Option.some(Number.max(littleEndian(bytes, 26, 2) % 16_384, littleEndian(bytes, 28, 2) % 16_384))
}

// Pictures travel as base64 inside Gateway's 10 MiB request: they share 6 MiB in the order given, which puts the preview and the post's own images before video stills, and Anthropic takes at most 5 MB and 100 of them.
export const ModelImageBytes = 5_000_000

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
			return [{bytes, count: used.count + 1}, Option.some(image)]
		}),
		result => Array.getSomes(result[1])
	)
}

export function sticky(session: string) {
	return (proxy: Redacted.Redacted) => Redacted.make(String.replaceAll(Redacted.value(proxy), '{session}', session))
}

const Checked = Symbol('@deslop/stash/notes/content/PublicUrl')

// A link to a named web host whose every IPv4 address is public, with the address its fetch is pinned to. Only publicUrl makes one, so a fetcher that takes it cannot be handed a link nobody checked.
export type PublicUrl = {readonly address: NetAddress.IpAddress; readonly url: URL; readonly [Checked]: true}

// A source is read only from a public link; the media tools fetch only links that pass it too.
export const publicUrl = Effect.fn('Content.publicUrl')(function* (url: URL) {
	if (
		(url.protocol !== 'https:' && url.protocol !== 'http:') ||
		String.isNonEmpty(url.username) ||
		String.isNonEmpty(url.password) ||
		Result.isSuccess(NetAddress.ipFromString(url.hostname)) ||
		!String.includes(url.hostname, '.')
	) {
		return yield* NotesError.make({
			cause: Option.none(),
			message: 'Only public web links can be read.',
			reason: Option.none()
		})
	}
	const addresses = yield* Effect.mapError((yield* Dns.Dns).lookup(url.hostname, {family: 'IPv4'}), cause =>
		NotesError.make({cause: Option.some(cause), message: 'The link host could not be found.', reason: Option.none()})
	)
	if (!Array.every(addresses, isPublicIp)) {
		return yield* NotesError.make({
			cause: Option.none(),
			message: 'The link points to a private network.',
			reason: Option.none()
		})
	}
	return {address: Array.headNonEmpty(addresses), url, [Checked]: true} satisfies PublicUrl
})
