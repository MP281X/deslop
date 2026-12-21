import {Array, Function, Number, Option, Schema, String, Tuple, pipe} from 'effect'

import {sourceOf} from './shared.ts'

const FENCE = /^\s*(?<fence>`{3,}|~{3,})/u
const LINK = /!?\[(?:[^[\]]|\[[^\]]*\])*\]\([^)\s]*(?:\s+"[^"]*")?\)/gu
// A heading a site gives its menus, never its words.
const MENU_HEADING =
	/^#{1,6}\s+(?:breadcrumbs|footer|footer navigation|main navigation|menu|navigation|navigation menu|primary navigation|repository navigation|site navigation)\s*$/iu
// What a site's foot says: its copyright, its trademarks and its legal links; a ™ in a product's name is no foot.
const FOOTER = /©|all rights reserved|\btrademarks?\b|\[(?:terms|privacy|cookie)[^\]]*\]/iu
// A page's section of a note's document: its heading, as `## Title`, then its source line, as `site · https://…`.
const PAGE_HEAD = /^#{1,2} [^\n]+\n\n[^\n]+ · (?<url>https?:\/\/\S+)$/gmu
// The words beside a menu's links, such as `Search ⌘K`.
const BESIDE_LINKS = 24
// A heading this short may title a menu; a longer one titles words.
const MENU_TITLE = 32
// How many of a menu's links mark the top of a page as a menu without a skip link or a menu's heading.
const MENU_LINKS = 4
// How many of a foot's links mark the end of a page as its foot.
const FOOTER_LINKS = 3
const MENU: readonly PageLine[] = ['label', 'nav', 'navHeading', 'skip']
const AROUND: readonly PageLine[] = [...MENU, 'blank', 'picture']

// How a line of a read page reads: its words, chrome a site draws around them, a picture, or nothing.
export type PageLine = typeof PageLine.Type
export const PageLine = Schema.Literals([
	'blank',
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
	if (Option.isSome(String.match(trimmed, FOOTER)) || (linked && words.length <= BESIDE_LINKS)) {
		return PageLine.make('nav')
	}
	// A short line of words without a sentence's end, such as a menu's `By stage` or a banner's `EFFECT DAYS 2026 · LIVORNO, DEC 9–11`: at most 60 characters in 10 words.
	return !linked &&
		words.length <= 60 &&
		String.split(words, /\s+/u).length <= 10 &&
		Option.isNone(String.match(words, /[.!?:;,]$/u)) &&
		!String.startsWith(words, '|')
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

// A short heading over only menu lines titles a menu; a longer one, or one over words, titles words.
function headingOf(read: readonly PageLine[], at: number) {
	const under = pipe(
		read,
		Array.drop(Number.increment(at)),
		Array.takeWhile(next => next !== 'heading' && next !== 'navHeading')
	)
	return Array.every(under, next => next !== 'content') && Array.contains(under, 'nav')
		? PageLine.make('navHeading')
		: PageLine.make('content')
}

// Whether a line names a menu: a skip link or a menu's heading.
function menuNamed(lines: readonly string[], read: readonly PageLine[], at: number) {
	return read[at] === 'skip' || Option.isSome(String.match(String.trim(lines[at] ?? ''), MENU_HEADING))
}

// Where a page's menus are: over its first words, as a skip link or a menu's heading says, or a run of their links; under its last words, a foot of links naming its copyright, terms or privacy.
function menusOf(lines: readonly string[], read: readonly PageLine[]) {
	const words = Array.filter(Array.range(0, Number.decrement(read.length)), at => !Array.contains(AROUND, read[at]))
	const first = Option.getOrElse(Array.head(words), () => read.length)
	const last = Option.getOrElse(Array.last(words), () => first)
	const top = Array.filter(
		Array.range(0, Number.decrement(first)),
		at => at < first && Array.contains(['nav', 'navHeading', 'skip'], read[at])
	)
	const bottom = Array.filter(
		Array.range(Number.increment(last), read.length),
		at => at < read.length && Array.contains(['nav', 'navHeading', 'skip'], read[at])
	)
	return {
		foot:
			bottom.length >= FOOTER_LINKS &&
			Array.some(bottom, at => Option.isSome(String.match(lines[at] ?? '', FOOTER)) || menuNamed(lines, read, at))
				? Option.getOrElse(Array.head(bottom), () => read.length)
				: read.length,
		head:
			Array.some(top, at => menuNamed(lines, read, at)) || top.length >= MENU_LINKS
				? Option.getOrElse(Array.last(top), Function.constant(-1))
				: -1,
		words: Array.isReadonlyArrayNonEmpty(words)
	}
}

// A page read by the external reader without the chrome its site draws around its words: the menus over them, from a skip link or a menu's heading to the first words, a menu's heading and the lines under it, and a foot of links under the last words that names its copyright, terms or privacy. Pictures, code and words stay; a page with no words besides its chrome stays whole.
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
	const read = Array.map(kinds, (kind, at) => (kind === 'heading' ? headingOf(kinds, at) : kind))
	const menus = menusOf(lines, read)
	if (!menus.words) return markdown
	// A menu's heading inside the words, and the menu lines under it.
	const [, inside] = Array.mapAccum(read, false, (menu, kind, at) => {
		const titled = kind === 'navHeading' && Option.isSome(String.match(String.trim(lines[at] ?? ''), MENU_HEADING))
		const under = menu && (kind === 'nav' || kind === 'label' || kind === 'blank')
		return Tuple.make(titled || under, titled || (under && kind !== 'blank'))
	})
	const kept = Array.filter(
		lines,
		(_, at) =>
			!(Array.contains(MENU, read[at] ?? 'content') && (at <= menus.head || at >= menus.foot)) && !(inside[at] ?? false)
	)
	if (kept.length === lines.length) return markdown
	return pipe(kept, Array.join('\n'), String.replaceAll(/\n{3,}/gu, '\n\n'), String.trim)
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
