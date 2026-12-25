import {Array, DateTime, Function, Match, Number, Option, String, pipe} from 'effect'

import {defaultTreeAdapter} from 'parse5'
import type {DefaultTreeAdapterTypes} from 'parse5'

import {addressed} from './document.ts'
import {ancestors, attribute, childrenOf, elements, isElement, isText, parsePage, textOf} from './html.ts'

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
	if (isText(node)) return String.replaceAll(node.value, /\s+/gu, ' ')
	if (!isElement(node)) return ''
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
									Array.countBy(isElement),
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
						// A picture that loads late has a stand-in for its address until then.
						['src', 'data-src'],
						Array.findFirst(name => webAddress(attribute(node, name), base)),
						Option.filter(
							link =>
								!String.endsWith(link.pathname, '.svg') &&
								!tiny(attribute(node, 'width')) &&
								!tiny(attribute(node, 'height'))
						),
						Option.match({
							onNone: Function.constant(''),
							onSome: link => `\n\n![${plainText(String.replaceAll(alt, /[[\]]/gu, ''))}](${addressed(link.href)})\n\n`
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
						Option.match({onNone: () => inner, onSome: link => `[${text}](${addressed(link.href)})`})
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

// Markdown with its pictures where the page shows them, so the AI keeps headings, lists, link targets and images.
export function pageText(html: string, url: URL) {
	const document = parsePage(html)
	Array.forEach(elements(document, UNREAD_TAGS), node => {
		defaultTreeAdapter.detachNode(node)
	})
	Array.forEach(elements(document, /^(?:ul|ol|div|section|p|table)$/u), node => {
		// A site's menus are short lists of links and little else, wherever the markup puts them.
		const links = elements(node, /^a$/u)
		const text = String.length(plainText(textOf(node)))
		const linked = Number.sumAll(Array.map(links, link => String.length(plainText(textOf(link)))))
		if (links.length >= 4 && text > 0 && linked / text > 0.7 && text / links.length < 40) {
			defaultTreeAdapter.detachNode(node)
		}
	})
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
