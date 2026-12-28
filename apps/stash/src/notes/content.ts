import {Array, Effect, Option, Random, Redacted, Result, String, pipe} from 'effect'

import {Dns, IpNetwork, NetAddress} from 'effect/net'

import {isMachine} from '@deslop/runtime/server/machine'
import {Origins} from '@deslop/runtime/server/origins'
import {answered} from '@deslop/runtime/shared/spans'

import {NotesError} from './contract.ts'
import type {Picture} from './contract.ts'
import {URL_PATTERN, captureKey, plainText, sourceOf} from './shared.ts'

function isWebHost(url: URL) {
	return (
		(url.protocol === 'https:' || url.protocol === 'http:') &&
		String.isEmpty(url.username) &&
		String.isEmpty(url.password) &&
		// A scheme's own port reads as none.
		Array.contains(['', '80', '443'], url.port) &&
		Result.isFailure(NetAddress.ipFromString(url.hostname)) &&
		String.includes(url.hostname, '.')
	)
}

// Validate before provider selection too: oEmbed receives the whole link. Never log the parser's input or base.
export function parseUrl(link: string, options: {base?: URL} = {}) {
	return Option.filter(Option.fromNullishOr(URL.parse(link, options.base)), isWebHost)
}

export function webUrl(link: string, options: {base?: URL} = {}) {
	return Effect.fromOption(parseUrl(link, options), () =>
		answered(NotesError.make({message: 'Only public web links can be read.', reason: Option.some('Invalid')}))
	)
}

export function hasVideo(url: string) {
	return Option.exists(parseUrl(url), link => {
		const source = sourceOf(link.href)
		return source === 'TikTok' ? !String.includes(link.pathname, '/photo/') : source === 'X' || source === 'YouTube'
	})
}

const LINKS = new RegExp(URL_PATTERN.source, 'giu')

// The share extension can supply the primary link twice, with and without tracking. Every other address is part of the owner's words.
export function commentsOf(text: string) {
	const rest = String.replace(text, URL_PATTERN, '')
	if (!String.includes(rest, '://')) return rest
	const primary = captureKey(text)
	// oxlint-disable-next-line effecttsgo/prefer-effect-string -- Only aliases of the primary link should go.
	return rest.replaceAll(LINKS, link => (captureKey(link) === primary ? '' : link))
}

// The shared words that can stand as a title.
export const withoutLinks = String.replaceAll(LINKS, '')

export function quoteOf(text: string) {
	const words = plainText(text)
	return String.isEmpty(words) ? '' : `> ${words}`
}

// About how many thirds of a token a text takes: one for each ASCII character, three for any other.
function thirdsOf(text: string) {
	const other = String.length(text) - String.length(String.replaceAll(text, /[\u0080-\u{10FFFF}]/gu, ''))
	return String.length(text) + other * 2
}

// What stands first may cost more than the rest, so a cut is measured again.
function startOf(text: string, thirds: number): string {
	const all = thirdsOf(text)
	return all <= thirds ? text : startOf(String.slice(text, 0, Math.floor((String.length(text) * thirds) / all)), thirds)
}

// A text cut to so many tokens, and how many it takes.
export function fitText(text: string, tokens: number) {
	const start = startOf(text, tokens * 3)
	return {text: start === text ? text : `${start}\n[cut here]`, tokens: thirdsOf(start) / 3}
}

// Pictures travel as base64 inside Gateway's 10 MiB request: they share 6 MiB in the order given, which puts the preview and the post's own images before video stills.
export function fitPictures(images: readonly Picture[]) {
	return pipe(
		images,
		Array.mapAccum(0, (used, image) => {
			const bytes = used + image.bytes.byteLength
			return bytes > 6 * 1024 * 1024 ? [used, Option.none<Picture>()] : [bytes, Option.some(image)]
		}),
		result => Array.getSomes(result[1])
	)
}

// The proxy's address with a session of its own, which keeps one exit address.
export function exitOf(proxy: Redacted.Redacted) {
	return Effect.map(Random.nextIntBetween(10_000_000, 99_999_999), session =>
		String.replaceAll(Redacted.value(proxy), '{session}', `${session}`)
	)
}

// The special-use ranges the internet never routes to; Effect names the common ones.
const BLOCKED = Array.map(
	[
		// IPv4: carrier-grade NAT, documentation, benchmarking, anycast and reserved.
		'0.0.0.0/8',
		'100.64.0.0/10',
		'192.0.0.0/24',
		'192.0.2.0/24',
		'192.31.196.0/24',
		'192.52.193.0/24',
		'192.88.99.0/24',
		'192.175.48.0/24',
		'198.18.0.0/15',
		'198.51.100.0/24',
		'203.0.113.0/24',
		'240.0.0.0/4',
		// IPv6: unspecified, transition, documentation, anycast, segment routing and reserved.
		'::/128',
		'100::/64',
		'2001::/23',
		'2001:db8::/32',
		'2002::/16',
		'2620:4f:8000::/48',
		'3fff::/20',
		'5f00::/16',
		'64:ff9b::/96',
		'64:ff9b:1::/48',
		'fec0::/10'
	],
	IpNetwork.fromStringUnsafe
)

// An address the internet routes to and this machine does not hold, as its own public one would answer from inside, with an IPv4-mapped IPv6 address, such as `::ffff:127.0.0.1`, read as that IPv4 address.
export function isPublicIp(address: NetAddress.IpAddress) {
	const ip = NetAddress.isIpv6Address(address)
		? Option.getOrElse(NetAddress.fromIpv4Mapped(address), () => address)
		: address
	if (NetAddress.isIpv4Address(ip)) {
		if (NetAddress.isPrivate(ip) || NetAddress.isBroadcast(ip)) return false
	} else if (NetAddress.isUniqueLocal(ip)) {
		return false
	}
	return (
		!NetAddress.isLoopback(ip) &&
		!NetAddress.isLinkLocal(ip) &&
		!NetAddress.isMulticast(ip) &&
		!isMachine(NetAddress.formatIp(ip)) &&
		!Array.some(BLOCKED, network => IpNetwork.contains(network, ip))
	)
}

const ownNetwork = answered(
	NotesError.make({message: 'The link points to a private network.', reason: Option.some('Invalid')})
)

const Checked = Symbol('@deslop/stash/notes/content/PublicUrl')

// A link to a named web host whose every IPv4 address is public, with the address its fetch is pinned to. Only publicUrl makes one, so a fetcher that takes it cannot be handed a link nobody checked.
export type PublicUrl = {readonly address: NetAddress.IpAddress; readonly url: URL; readonly [Checked]: true}

// Whether a host is the domain our apps are on, or under it. They would answer Stash as whoever they take it for.
export function isOurs(origins: Origins['Service'], hostname: string) {
	const host = String.replace(hostname, /\.$/u, '')
	return Option.exists(origins.domain, found => {
		const domain = String.replace(found.gateway.hostname, /^[^.]+\./u, '')
		return host === domain || String.endsWith(host, `.${domain}`)
	})
}

// A source is read only from a public link that is not ours; the media tools connect only to what passes it too.
export const publicUrl = Effect.fn('Content.publicUrl')(function* (url: URL) {
	yield* webUrl(url.href)
	if (isOurs(yield* Origins, url.hostname)) return yield* ownNetwork
	const addresses = yield* Effect.mapError((yield* Dns.Dns).lookup(url.hostname, {family: 'IPv4'}), cause =>
		NotesError.make({cause: Option.some(cause), message: 'The link host could not be found.'})
	)
	if (!Array.every(addresses, isPublicIp)) return yield* ownNetwork
	return {[Checked]: true, address: Array.headNonEmpty(addresses), url} satisfies PublicUrl
})
