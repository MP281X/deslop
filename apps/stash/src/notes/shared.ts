import {Array, Effect, Filter, Option, Predicate, Record, Schema, String, pipe} from 'effect'

import {NotesError} from './contract.ts'

const X_HOSTS = ['twitter.com', 'www.twitter.com', 'mobile.twitter.com', 'x.com', 'www.x.com', 'mobile.x.com']

// What says where a visitor came from, under any site. It never chooses what a page shows.
const TRACKING =
	/^(?:utm_\w+|_ga|_gl|_hsenc|_hsmi|dclid|fbclid|gad_source|gbraid|gclid|gclsrc|igshid|igsh|li_fat_id|mc_cid|mc_eid|mkt_tok|msclkid|ref_src|ref_url|srsltid|ttclid|twclid|wbraid|yclid)$/iu

// Who shared it and how, which means something else under another site.
const SHARE_CODES = {
	'facebook.com': ['extid', 'mibextid', 'rdid', 'sfnsn', 'share_url'],
	'linkedin.com': ['lipi', 'rcm', 'trackingId', 'trk'],
	'medium.com': ['source'],
	'open.spotify.com': ['pi', 'si'],
	'reddit.com': ['ref', 'ref_source', 'rdt', 'share_id'],
	'soundcloud.com': ['si'],
	'substack.com': ['isFreemail', 'r', 'showWelcomeOnShare', 'triedRedirect'],
	'threads.com': ['slof', 'xmt'],
	'threads.net': ['slof', 'xmt'],
	'youtube.com': ['feature', 'pp', 'si']
}

// A parameter by which a site checks that nobody changed the link, or lets its holder in.
const SIGNATURE = /(?:^|[-_])(?:credential|expires|hmac|policy|sig|sign|signature|token)$/iu

// Hosts whose every link leads to another one.
const SHORT_HOSTS = [
	'a.co',
	'amzn.eu',
	'amzn.to',
	'bit.ly',
	'buff.ly',
	'fb.watch',
	'goo.gl',
	'lnkd.in',
	'maps.app.goo.gl',
	'on.soundcloud.com',
	'ow.ly',
	'pin.it',
	'redd.it',
	'spotify.link',
	't.co',
	'tinyurl.com',
	'vm.tiktok.com',
	'vt.tiktok.com'
]

// The addresses that name a post by its id, whatever else they say, such as its author's handle.
const POSTS = {
	'instagram.com': /^\/(?:[\w.]+\/)?(?:p|reels?|tv)\/(?<id>[\w-]+)\/?$/u,
	'reddit.com': /^\/(?:(?:r|u|user)\/[\w-]+\/)?comments\/(?<id>\w+)(?:\/[^/]*)?\/?$/u,
	'tiktok.com': /^\/(?:@[^/]*\/(?:photo|video)|v)\/(?<id>\d+)(?:\.html)?(?:\/|$)/u,
	'x.com': /^\/(?:i\/web|i|\w+)\/status\/(?<id>\d+)(?:\/|$)/u
}

export const URL_PATTERN = /https?:\/\/[^\s<>"]+/iu
// The address of one photo or video of an X post, naming the post. X names it among the post's links, though the post shows the photo or video itself.
export const X_MEDIA_LINK =
	/^https?:\/\/(?:[\w-]+\.)?(?:x|twitter)\.com\/(?<handle>\w+)\/status\/(?<id>\d+)\/(?:photo|video)\/\d+(?:[?#][\w%&=+.~/?#-]*[\w/=])?$/u

export function sourceOf(url: string) {
	const host = new URL(url).hostname
	if (Array.contains(X_HOSTS, host) || host === 't.co') return 'X'
	if (host === 'tiktok.com' || String.endsWith(host, '.tiktok.com')) return 'TikTok'
	if (Option.isSome(String.match(host, /(?:^|\.)(?:youtube\.com|youtu\.be)$/u))) return 'YouTube'
	return 'Website'
}

function isWebLink(url: string) {
	if (Option.isNone(String.match(url, /^https?:\/\//iu))) return false
	return Option.exists(
		Option.liftThrowable((value: string) => new URL(value))(url),
		found => String.isEmpty(found.username) && String.isEmpty(found.password)
	)
}

export function captureTarget(text: string) {
	const trimmed = String.trim(text)
	return pipe(
		String.match(trimmed, URL_PATTERN),
		Option.flatMap(Array.head),
		// Without a sentence's closing marks, found in one pass, even for arbitrarily long runs of them.
		Option.map(link =>
			link === trimmed
				? link
				: String.slice(
						link,
						0,
						Array.reduce(Array.fromIterable(link), {balance: 0, end: 0, offset: 0}, (state, char) => {
							const offset = state.offset + char.length
							const closes = char === ')' && state.balance > 0
							return {
								balance: state.balance + (char === '(' ? 1 : 0) - (closes ? 1 : 0),
								end: !closes && String.includes('.,;:!?])"\'”’', char) ? state.end : offset,
								offset
							}
						}).end
					)
		),
		Option.filter(isWebLink),
		Option.getOrUndefined
	)
}

// A text that is one link, as it was written, or as a browser spells it where it holds a space or a quote.
export function linkOf(text: string) {
	const trimmed = String.trim(text)
	return Option.flatMap(Option.liftThrowable((link: string) => new URL(link).href)(trimmed), href =>
		Array.findFirst([trimmed, href], link => captureTarget(link) === link)
	)
}

// youtu.be, Shorts, live and embed links and the mobile site all name one video by its id.
function videoOf(url: URL) {
	if (url.hostname === 'youtu.be') return pipe(url.pathname, String.split('/'), Array.findFirst(String.isNonEmpty))
	if (Option.isNone(String.match(url.hostname, /(?:^|\.)youtube\.com$/u))) return Option.none<string>()
	if (url.pathname === '/watch') return Option.fromNullishOr(url.searchParams.get('v'))
	return pipe(url.pathname, String.match(/^\/(?:shorts|live|embed)\/(?<id>[\w-]+)/u), Option.flatMap(Array.get(1)))
}

// A site by one name, on its www or mobile host too, such as `en.m.wikipedia.org`.
function bareHost(hostname: string) {
	const labels = String.split(hostname, '.')
	return pipe(
		labels,
		Array.filter((label, at) => at >= labels.length - 2 || !Array.contains(['m', 'mobile', 'www'], label)),
		Array.join('.')
	)
}

// Whether a link only stands for another, such as the one TikTok makes anew for each share.
export function isShortLink(url: URL) {
	const host = bareHost(url.hostname)
	return (
		Array.contains(SHORT_HOSTS, host) ||
		(host === 'tiktok.com' && String.startsWith(url.pathname, '/t/')) ||
		(host === 'reddit.com' && Option.isSome(String.match(url.pathname, /^\/(?:r|u|user)\/[\w-]+\/s\//u)))
	)
}

function postOf(url: URL) {
	const host = bareHost(url.hostname)
	return pipe(
		Record.get<string, RegExp>(POSTS, host),
		Option.flatMap(path => String.match(url.pathname, path)),
		Option.map(found => `post:${host}:${found.groups?.['id']}`)
	)
}

function parametersOf(url: URL) {
	return String.split(String.slice(url.search, 1), '&')
}

function nameOf(parameter: string) {
	return Array.headNonEmpty(String.split(parameter, '='))
}

// A signed link opens only as it was signed.
function isSigned(url: URL) {
	return Array.some(parametersOf(url), parameter => SIGNATURE.test(nameOf(parameter)))
}

// What of a link's query chooses the page it shows.
function searchOf(url: URL) {
	if (isSigned(url)) return url.search
	// Here the query only says how it was shared; elsewhere it can choose what the page shows, such as a search.
	if (Option.isSome(postOf(url)) || (isShortLink(url) && sourceOf(url.href) !== 'Website')) return ''
	const host = bareHost(url.hostname)
	const codes = pipe(
		Record.toEntries(SHARE_CODES),
		Array.filter(site => host === site[0] || String.endsWith(host, `.${site[0]}`)),
		Array.flatMap(site => site[1])
	)
	// Keep what stays byte-for-byte, including spaces, repeated keys and their order.
	return pipe(
		parametersOf(url),
		Array.filter(parameter => {
			const name = nameOf(parameter)
			return !TRACKING.test(name) && !Array.contains(codes, name)
		}),
		Array.join('&')
	)
}

export function captureUrl(text: string) {
	return pipe(
		Option.fromUndefinedOr(captureTarget(text)),
		Option.flatMap(
			Option.liftThrowable(link => {
				// A dot after a path closed a sentence, while one in a query is part of it.
				const url = new URL(String.replace(link, /^(?<path>[^?#]*)\.$/u, '$<path>'))
				const video = Option.getOrUndefined(
					Option.filter(videoOf(url), id => Option.isSome(String.match(id, /^[\w-]+$/u)))
				)
				if (Predicate.isNotUndefined(video)) return `https://www.youtube.com/watch?v=${video}`
				if (Array.contains(X_HOSTS, url.hostname)) url.hostname = 'x.com'
				url.search = searchOf(url)
				// An anchor is a place in the same page, while a route such as `#/inbox` or `#!/inbox` is another page.
				if (Option.isNone(String.match(url.hash, /^#!?\//u))) url.hash = ''
				return url.href
			})
		),
		Option.getOrUndefined
	)
}

// What makes two captures one note: a post by its id under any handle, a link by its canonical form on any of its site's hosts, words as written apart from line endings and surrounding space, and a photo by its exact bytes. The notes saved already are filed under these keys, so changing one takes a migration.
export function captureKey(text: string) {
	const link = captureUrl(text)
	if (Predicate.isUndefined(link)) return `text:${String.trim(String.replaceAll(text, /\r\n?/gu, '\n'))}`
	const url = new URL(link)
	return Option.getOrElse(postOf(url), () => {
		const port = String.isEmpty(url.port) ? '' : `:${url.port}`
		const path = isSigned(url) ? url.pathname : String.replace(url.pathname, /\/$/u, '')
		return `link:${bareHost(url.hostname)}${port}${path}${url.search}${url.hash}`
	})
}

// The key of what a short link led to. TikTok answers for a post that is gone with a page of its own, the same for all of them.
export function targetKey(link: string) {
	return Option.liftPredicate(captureKey(link), key => sourceOf(link) !== 'TikTok' || String.startsWith(key, 'post:'))
}

export function imageKey(sha256: string) {
	return `image:${sha256}`
}

export function canonical(url: URL) {
	return captureUrl(url.href) ?? url.href
}

// The site a link is from, by the name its icon goes under: a platform's many hosts are one site.
export function siteOf(url: string) {
	const source = sourceOf(url)
	return source === 'Website'
		? String.replace(new URL(url).hostname, /^www\./u, '')
		: `${String.toLowerCase(source)}.com`
}

export function openTarget(note: {openUrl: Option.Option<string>; url: Option.Option<string>}) {
	return pipe(
		note.openUrl,
		Option.orElse(() => note.url),
		Option.filter(isWebLink)
	)
}

export const atDevice = Effect.fn('Notes.atDevice')(function* <A>(message: string, call: () => PromiseLike<A>) {
	// Effect passes a signal to thunks that take one; Expo native functions check the exact argument count.
	return yield* Effect.tryPromise({
		catch: cause => NotesError.make({cause: Option.some(cause), message}),
		try: () => call()
	})
})

export function plainText(text: string) {
	return pipe(text, String.replaceAll(/\s+/gu, ' '), String.trim)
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

// The prefix of a word that names where a note comes from, such as `from:tiktok`.
export const FROM = 'from:'

// A query's lowercase words: a `#word` names a tag every result carries, a `from:word` where every result comes from, any other word is text a result may contain; a word search cannot index, such as lone punctuation, asks for nothing.
export class Query extends Schema.Class<Query, {readonly brand: unique symbol}>('stash/Query')({
	sources: Schema.Array(Schema.String),
	tags: Schema.Array(Schema.String),
	terms: Schema.Array(Schema.String)
}) {
	static parse(text: string) {
		const [tags, rest] = Array.partition(
			pipe(text, String.toLowerCase, String.split(/\s+/u), Array.filter(String.isNonEmpty)),
			Filter.fromPredicate(String.startsWith('#'))
		)
		const [sources, terms] = Array.partition(rest, Filter.fromPredicate(String.startsWith(FROM)))
		return Query.make({
			sources: pipe(sources, Array.map(String.slice(FROM.length)), Array.filter(String.isNonEmpty)),
			tags: pipe(tags, Array.map(String.slice(1)), Array.filter(String.isNonEmpty)),
			terms: pipe(
				terms,
				Array.map(searchable),
				Array.filter(term => Option.isSome(String.match(term, /[\p{L}\p{N}]/u)))
			)
		})
	}

	// No word a search can use, such as lone punctuation, so it matches nothing.
	static isBlank(query: typeof Query.Encoded) {
		return (
			Array.isReadonlyArrayEmpty(query.sources) &&
			Array.isReadonlyArrayEmpty(query.tags) &&
			Array.isReadonlyArrayEmpty(query.terms)
		)
	}
}
