import {Array, DateTime, Function, Match, Number, Option, String, pipe} from 'effect'

import {defaultTreeAdapter} from 'parse5'
import type {DefaultTreeAdapterTypes} from 'parse5'

import {ancestors, attribute, childrenOf, elements, parsePage, textOf} from './html.ts'

import {Extraction} from '#notes/contract.ts'
import {canonical, plainText} from '#notes/shared.ts'

const BLOCK_TAGS = [
	'article',
	'aside',
	'blockquote',
	'dd',
	'details',
	'div',
	'dl',
	'dt',
	'figure',
	'main',
	'p',
	'section',
	'table'
]

// What holds no reading.
const UNREAD_TAGS = /^(?:script|style|noscript|iframe|svg|nav|header|footer|form|aside|button|dialog|template)$/u

function webAddress(address: Option.Option<string>, base: URL) {
	return pipe(
		address,
		Option.flatMap(Option.liftThrowable(found => new URL(found, base))),
		Option.filter(link => link.protocol === 'https:' || link.protocol === 'http:')
	)
}

// An icon or tracking pixel names its size in a few pixels.
function tiny(size: Option.Option<string>) {
	return pipe(
		size,
		Option.flatMap(Number.parse),
		Option.exists(pixels => pixels < 48)
	)
}

function markdown(node: DefaultTreeAdapterTypes.Node, base: URL): string {
	if (defaultTreeAdapter.isTextNode(node)) return String.replaceAll(node.value, /\s+/gu, ' ')
	if (!defaultTreeAdapter.isElementNode(node)) return ''
	const inner = pipe(
		childrenOf(node),
		Array.map(child => markdown(child, base)),
		Array.join('')
	)
	return pipe(
		Array.findFirstIndex(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], heading => heading === node.tagName),
		Option.map(index => `\n\n${String.repeat('#', Number.increment(index))} ${String.trim(inner)}\n\n`),
		Option.getOrElse(() => {
			const text = String.trim(inner)
			return pipe(
				Match.value(node.tagName),
				Match.when('li', () => {
					const lists = Array.countBy(ancestors(node), parent => parent.tagName === 'ul' || parent.tagName === 'ol')
					const marker =
						node.parentNode?.nodeName === 'ol'
							? `${pipe(
									childrenOf(node.parentNode),
									Array.takeWhile(sibling => sibling !== node),
									Array.countBy(child => defaultTreeAdapter.isElementNode(child)),
									Number.increment
								)}.`
							: '-'
					return `\n${String.repeat('  ', Number.decrement(lists))}${marker} ${text}`
				}),
				Match.when('pre', () => `\n\n\`\`\`\n${textOf(node)}\n\`\`\`\n\n`),
				Match.when('code', () => `\`${text}\``),
				Match.when('br', Function.constant('\n')),
				Match.when('img', () => {
					const alt = Option.getOrElse(attribute(node, 'alt'), Function.constant(''))
					return pipe(
						// A picture that loads late has a stand-in for its address.
						['data-src', 'src'],
						Array.findFirst(name => webAddress(attribute(node, name), base)),
						Option.filter(
							link =>
								!String.endsWith(link.pathname, '.svg') &&
								!tiny(attribute(node, 'width')) &&
								!tiny(attribute(node, 'height'))
						),
						Option.match({
							onNone: Function.constant(''),
							onSome: link => `\n\n![${plainText(String.replaceAll(alt, /[[\]]/gu, ''))}](${link.href})\n\n`
						})
					)
				}),
				Match.when('tr', () => `\n${text}`),
				Match.when(
					name => name === 'td' || name === 'th',
					() => `${text} | `
				),
				Match.when('a', () =>
					pipe(
						webAddress(attribute(node, 'href'), base),
						Option.filter(() => String.isNonEmpty(text)),
						Option.match({onNone: () => inner, onSome: link => `[${text}](${link.href})`})
					)
				),
				Match.when(
					name => Array.contains(BLOCK_TAGS, name),
					() => `\n\n${text}\n\n`
				),
				Match.orElse(() => inner)
			)
		})
	)
}

// Measure each subtree once. Walking all descendants again for every enclosing div
// can block all reads. Keep boundary spaces so adjacent nodes count exactly as plainText.
type Measure = {characters: number; firstSpace: boolean; lastSpace: boolean; linked: number; links: number}

// A menu is a short list of links and little else, wherever the markup puts it.
function isMenu(tag: string, text: number, total: Measure) {
	return (
		total.links >= 4 &&
		text > 0 &&
		total.linked / text > 0.7 &&
		text / total.links < 40 &&
		Array.contains(['ul', 'ol', 'div', 'section', 'p', 'table'], tag)
	)
}

function withoutMenus(node: DefaultTreeAdapterTypes.Node): Measure {
	if (defaultTreeAdapter.isTextNode(node)) {
		const value = String.replaceAll(node.value, /\s+/gu, ' ')
		return {
			characters: value.length,
			firstSpace: String.startsWith(value, ' '),
			lastSpace: String.endsWith(value, ' '),
			linked: 0,
			links: 0
		}
	}
	// A menu detaches itself, so visit a snapshot of the children.
	const total = Array.reduce(
		[...childrenOf(node)],
		{characters: 0, firstSpace: false, lastSpace: false, linked: 0, links: 0},
		(left, child) => {
			const right = withoutMenus(child)
			const length = left.characters + right.characters
			return {
				characters: left.lastSpace && right.firstSpace ? Number.decrement(length) : length,
				firstSpace: left.characters === 0 ? right.firstSpace : left.firstSpace,
				lastSpace: right.characters === 0 ? left.lastSpace : right.lastSpace,
				linked: left.linked + right.linked,
				links: left.links + right.links
			}
		}
	)
	if (!defaultTreeAdapter.isElementNode(node)) return total
	const text = Number.max(0, total.characters - (total.firstSpace ? 1 : 0) - (total.lastSpace ? 1 : 0))
	if (node.tagName === 'a') return {...total, linked: total.linked + text, links: Number.increment(total.links)}
	if (isMenu(node.tagName, text, total)) defaultTreeAdapter.detachNode(node)
	return total
}

// Markdown with its pictures where the page shows them, so the AI keeps headings, lists, link targets and images.
export function pageText(html: string, url: URL) {
	const document = parsePage(html)
	Array.forEach(elements(document, UNREAD_TAGS), node => {
		defaultTreeAdapter.detachNode(node)
	})
	withoutMenus(document)
	const metas = elements(document, /^meta$/u)
	function meta(key: string, value: string) {
		return pipe(
			metas,
			Array.findFirst(element => Option.contains(attribute(element, key), value)),
			Option.flatMap(element => attribute(element, 'content'))
		)
	}

	// Whitespace stays only inside code blocks; elsewhere it is markup indentation.
	const body = pipe(
		[
			Array.head(elements(document, /^article$/u)),
			Array.head(elements(document, /^main$/u)),
			Array.findFirst(elements(document), element => Option.contains(attribute(element, 'role'), 'main'))
		],
		Array.getSomes,
		Array.findFirst(found => String.length(plainText(textOf(found))) >= 200),
		Option.orElse(() => Array.head(elements(document, /^body$/u))),
		Array.fromOption,
		Array.map(node => markdown(node, url)),
		Array.join(''),
		String.split('```'),
		Array.map((part, index) =>
			index % 2 === 1
				? part
				: pipe(
						part,
						String.split('\n'),
						Array.map(line => String.replace(String.trimEnd(line), /^ (?=\S)/u, '')),
						Array.join('\n'),
						String.replaceAll(/\n{3,}/gu, '\n\n')
					)
		),
		Array.join('```'),
		String.trim
	)
	return Extraction.make({
		author: pipe(
			meta('property', 'og:site_name'),
			Option.map(plainText),
			Option.filter(String.isNonEmpty),
			Option.orElseSome(() => url.hostname)
		),
		image: pipe(
			meta('property', 'og:image'),
			Option.orElse(() => meta('name', 'twitter:image')),
			Option.flatMap(Option.liftThrowable(image => new URL(image, url).href))
		),
		text: pipe(
			[
				pipe(
					[
						pipe(
							meta('property', 'article:published_time'),
							Option.flatMap(DateTime.make),
							Option.map(date => `Published ${DateTime.formatIso(date)}`)
						),
						pipe(
							meta('name', 'author'),
							Option.orElse(() => meta('property', 'article:author')),
							Option.map(name => `by ${plainText(name)}`)
						)
					],
					Array.getSomes,
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
					Option.map(Array.join(' '))
				),
				pipe(
					meta('property', 'og:description'),
					Option.orElse(() => meta('name', 'description')),
					Option.map(plainText)
				),
				Option.some(body)
			],
			Array.getSomes,
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		),
		title: pipe(
			meta('property', 'og:title'),
			Option.orElse(() => Option.map(Array.head(elements(document, /^title$/u)), textOf)),
			Option.match({onNone: Function.constant(''), onSome: plainText})
		),
		url: canonical(url),
		video: Option.none()
	})
}
