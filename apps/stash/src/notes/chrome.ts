import {Array, Function, Number, Option, Schema, String, Tuple, pipe} from 'effect'

import {sourceOf} from './shared.ts'

const FENCE = /^\s*(?<fence>`{3,}|~{3,})/u
const LINK = /!?\[(?:[^[\]]|\[[^\]]*\])*\]\([^)\s]*(?:\s+"[^"]*")?\)/gu
// A heading a site gives its menus, never its words.
const MENU_HEADING =
	/^#{1,6}\s+(?:breadcrumbs|footer|footer navigation|main navigation|navigation|navigation menu|primary navigation|repository navigation|site navigation)\s*$/iu
// What a site's foot says: its copyright and its trademarks; a ™ in a product's name is no foot.
const FOOTER = /©|all rights reserved|\btrademarks?\b/iu
// A foot's own line of words: one opening with its copyright, saying all rights are reserved, or naming whose trademarks are whose.
const LEGAL_TEXT = /^(?:©|\(c\)|copyright\b)|all rights reserved|\b(?:is a|are)(?: registered)? trademarks? of\b/iu
// A link a site's foot names by its legal page alone, such as `[Privacy Policy](…)`; a citation's title says more.
const LEGAL_LINK =
	/\[(?:cookies?(?: policy| preferences| settings)?|imprint|impressum|legal|privacy(?: notice| policy)?|terms(?: (?:&|and) conditions| of (?:service|use))?)\]\([^)\s]*\)/giu
// A page's section of a note's document: its heading, as `## Title`, then its source line, as `site · https://…`.
const PAGE_HEAD = /^#{1,2} [^\n]+\n\n[^\n]+ · (?<url>https?:\/\/\S+)$/gmu
// The words beside a menu's links, such as `Search ⌘K`.
const BESIDE_LINKS = 24
// A heading this short may title a menu; a longer one titles words.
const MENU_TITLE = 32
// How many of a menu's links mark the top of a page as a menu without a skip link or a menu's heading.
const MENU_LINKS = 4
const MENU: readonly PageLine[] = ['label', 'nav', 'navHeading', 'skip']
// Where a page's words begin: a heading of its own, a caption or a line of words.
const WORDS: readonly PageLine[] = ['caption', 'content', 'heading']

// How a line of a read page reads: its words, chrome a site draws around them, a picture, or nothing.
export type PageLine = typeof PageLine.Type
export const PageLine = Schema.Literals([
	'blank',
	'caption',
	'content',
	'heading',
	'label',
	'nav',
	'navHeading',
	'picture',
	'skip'
])

// A line of words beside links: chrome while its words are few, or a foot's legal line.
function wordsLine(trimmed: string) {
	const item = String.replace(trimmed, /^\s*(?:[*+-]|\d+\.)(?:\s+|$)/u, '')
	const words = pipe(item, String.replaceAll(LINK, ' '), String.trim)
	const linked = Option.isSome(String.match(item, new RegExp(LINK.source, 'u')))
	if (String.isEmpty(String.trim(item))) return PageLine.make('nav')
	// A table's row is the page's words, whatever it links.
	if (String.startsWith(trimmed, '|')) return PageLine.make('content')
	if (Option.isSome(String.match(trimmed, FOOTER)) || (linked && words.length <= BESIDE_LINKS)) {
		return PageLine.make('nav')
	}
	// A short line of words without a sentence's end, such as a menu's `By stage` or a banner's `EFFECT DAYS 2026 · LIVORNO, DEC 9–11`: at most 60 characters in 10 words.
	return !linked &&
		words.length <= 60 &&
		String.split(words, /\s+/u).length <= 10 &&
		Option.isNone(String.match(words, /[.!?:;,]$/u))
		? PageLine.make('label')
		: PageLine.make('content')
}

function lineOf(line: string) {
	const trimmed = String.trim(line)
	if (String.isEmpty(trimmed)) return PageLine.make('blank')
	if (Option.isSome(String.match(trimmed, /^\[skip to [^\]]*\]\([^)]*\)$/iu))) return PageLine.make('skip')
	if (Option.isSome(String.match(trimmed, MENU_HEADING))) return PageLine.make('navHeading')
	// Pictures alone, or each linking where it leads, such as a gallery's photos.
	if (Option.isSome(String.match(trimmed, /^(?:\[?!\[[^\]]*\]\([^)]*\)(?:\]\([^)]*\))?\s*)+$/u))) {
		return PageLine.make('picture')
	}
	return pipe(
		trimmed,
		String.match(/^#{1,6}\s+(?<title>.*)$/u),
		Option.match({
			onNone: () => wordsLine(trimmed),
			onSome: heading =>
				pipe(heading.groups?.['title'] ?? '', String.replaceAll(LINK, ''), String.trim).length <= MENU_TITLE
					? PageLine.make('heading')
					: PageLine.make('content')
		})
	)
}

// A fence's line opens code, closes the code its kind opened, or stands inside it.
function fenced(open: string, mark: string) {
	if (String.isEmpty(open)) return mark
	return mark[0] === open[0] && mark.length >= open.length ? '' : open
}

// A line of a site's foot alone: its copyright or trademark notice in words of its own, or links to its legal pages and nothing else. A picture, a heading, a list's item or a table's row naming a copyright is the page's.
function legalLine(trimmed: string) {
	if (
		Option.isNone(String.match(trimmed, /^(?:[!#|*+-]|\d+\.|\[)/u)) &&
		Option.isSome(String.match(trimmed, LEGAL_TEXT))
	) {
		return true
	}
	const rest = pipe(trimmed, String.replaceAll(LEGAL_LINK, ''), String.replace(/^\s*(?:[*+-]|\d+\.)(?:\s+|$)/u, ''))
	return rest !== trimmed && String.isEmpty(String.replaceAll(rest, /[\s|·•,]/gu, ''))
}

// A page read by the external reader without the chrome its site draws around its words, and only that: the menus over its first heading or words when a skip link, a menu's heading or a run of links marks them; a section a menu's heading titles, such as Navigation or Breadcrumbs; and the copyright, trademark and legal-link lines that close it. Pictures, their captions, code, tables and every section a heading of the page's own titles stay; a page with no words besides its chrome stays whole.
export function withoutPageChrome(markdown: string) {
	const lines = String.split(markdown, '\n')
	// Each line as it reads, code kept as words.
	const [, kinds] = Array.mapAccum(lines, '', (open, line) =>
		pipe(
			line,
			String.match(FENCE),
			Option.match({
				onNone: () => Tuple.make(open, String.isEmpty(open) ? lineOf(line) : PageLine.make('content')),
				onSome: found => Tuple.make(fenced(open, found.groups?.['fence'] ?? ''), PageLine.make('content'))
			})
		)
	)
	// The line right under a picture is its caption or credit, which stays, links and all: a short line of words, or words beside links, as `Photo by [Alice](…)`; links alone are a menu.
	const [, read] = Array.mapAccum(kinds, PageLine.make('blank'), (before, kind, at) => {
		const worded = pipe(lines[at] ?? '', String.replaceAll(LINK, ''), String.trim, String.isNonEmpty)
		return Tuple.make(
			kind === 'blank' ? before : kind,
			before === 'picture' && (kind === 'label' || (kind === 'nav' && worded)) ? PageLine.make('caption') : kind
		)
	})
	const all = Array.range(0, Number.decrement(lines.length))
	const start = pipe(
		all,
		Array.findFirst(at => Array.contains(WORDS, read[at])),
		Option.getOrElse(() => lines.length)
	)
	if (start === lines.length) return markdown
	const top = Array.filter(all, at => at < start && Array.contains(['nav', 'navHeading', 'skip'], read[at]))
	const head =
		Array.some(
			top,
			at => read[at] === 'skip' || Option.isSome(String.match(String.trim(lines[at] ?? ''), MENU_HEADING))
		) || top.length >= MENU_LINKS
			? start
			: 0
	// A menu's heading inside the words, and the menu lines under it.
	const [, inside] = Array.mapAccum(read, false, (menu, kind, at) => {
		const titled = kind === 'navHeading' && Option.isSome(String.match(String.trim(lines[at] ?? ''), MENU_HEADING))
		const under = menu && (kind === 'nav' || kind === 'label' || kind === 'blank')
		return Tuple.make(titled || under, titled || (under && kind !== 'blank'))
	})
	// The legal lines that close the page, read up from its end; a short heading over only them goes with them.
	const [, closing] = Array.mapAccum(Array.reverse(all), true, (open, at) => {
		const trimmed = String.trim(lines[at] ?? '')
		const legal =
			open &&
			at > start &&
			(String.isEmpty(trimmed) || (!Array.contains(['caption', 'heading', 'picture'], read[at]) && legalLine(trimmed)))
		return Tuple.make(legal, legal)
	})
	const foot = pipe(
		Array.reverse(closing),
		Array.findFirstIndex(Function.identity),
		Option.filter(at =>
			Array.some(Array.range(at, Number.decrement(lines.length)), line => legalLine(String.trim(lines[line] ?? '')))
		),
		Option.map(at => {
			const above = pipe(
				Array.range(start, Number.decrement(at)),
				Array.findLast(line => read[line] !== 'blank'),
				Option.getOrElse(() => at)
			)
			return read[above] === 'heading' ? above : at
		}),
		Option.getOrElse(() => lines.length)
	)
	const kept = Array.filter(
		all,
		at =>
			!(
				(at < head &&
					Array.contains(MENU, read[at] ?? 'content') &&
					(read[at] !== 'label' ||
						// A short label over the words is a menu's only while menu lines follow it, as `Solutions` over its links; an article's own title, byline or date stays.
						pipe(
							Array.range(Number.increment(at), Number.decrement(start)),
							Array.findFirst(next => read[next] !== 'blank'),
							Option.exists(next => Array.contains(['nav', 'navHeading', 'skip'], read[next]))
						))) ||
				at >= foot ||
				(inside[at] ?? false)
			)
	)
	if (kept.length === lines.length) return markdown
	// One blank line between what stays, outside code: a blank line inside code reads as words and stays.
	const [, spaced] = Array.mapAccum(kept, true, (blank, at) => {
		const line = Option.some(lines[at] ?? '')
		if (read[at] !== 'blank') return Tuple.make(false, line)
		return Tuple.make(
			true,
			Option.filter(line, () => !blank)
		)
	})
	return pipe(Array.getSomes(spaced), Array.join('\n'), String.trim)
}

// A document whose sections reading a web page found keep that page's words without the chrome its site drew around them. A post's own sections, such as an X post and its replies, are read as written.
export function withoutLinkedPageChrome(document: string) {
	const heads = Array.fromIterable(String.matchAll(document, PAGE_HEAD))
	const parts = Array.map(heads, (head, at) => {
		const body = String.slice(
			document,
			(head.index ?? 0) + head[0].length,
			pipe(
				heads,
				Array.get(Number.increment(at)),
				Option.match({onNone: () => document.length, onSome: next => next.index ?? document.length})
			)
		)
		const page = Option.exists(
			Option.liftThrowable(() => sourceOf(head.groups?.['url'] ?? ''))(),
			source => source === 'Website'
		)
		const cleaned = withoutPageChrome(String.trim(body))
		if (!page || cleaned === String.trim(body)) return `${head[0]}${body}`
		return `${head[0]}\n\n${cleaned}${String.endsWith(body, '\n\n') ? '\n\n' : ''}`
	})
	return `${String.slice(document, 0, pipe(heads, Array.head, Option.match({onNone: () => document.length, onSome: head => head.index ?? 0})))}${Array.join(parts, '')}`
}
