import {Array, Boolean, DateTime, Function, Match, Number, Option, Order, Predicate, Result, String, pipe} from 'effect'

import {load} from 'cheerio'
import type {CheerioAPI} from 'cheerio'

import {plainText} from '#notes/content.ts'
import {Extraction} from '#notes/contract.ts'
import {canonical} from '#notes/shared.ts'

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

const BY_SIZE = Order.mapInput(Order.Number, (icon: {href: string; size: number}) => icon.size)

// An icon or tracking pixel names its size in a few pixels.
function tiny(size?: string) {
	return pipe(
		Option.fromUndefinedOr(size),
		Option.flatMap(Number.parse),
		Option.exists(pixels => pixels < 48)
	)
}

function markdown(
	$: CheerioAPI,
	node: ReturnType<ReturnType<CheerioAPI['root']>['contents']>[number],
	base: URL
): string {
	if (node.nodeType === 3) return String.replaceAll(node.data, /\s+/gu, ' ')
	if (!Predicate.hasProperty(node, 'tagName')) return ''
	const inner = pipe(
		$(node).contents().toArray(),
		Array.map(child => markdown($, child, base)),
		Array.join('')
	)
	return pipe(
		Array.findFirstIndex(['h1', 'h2', 'h3', 'h4', 'h5', 'h6'], heading => heading === node.tagName),
		Option.map(index => `\n\n${String.repeat('#', index + 1)} ${String.trim(inner)}\n\n`),
		Option.getOrElse(() => {
			const text = String.trim(inner)
			return pipe(
				Match.value(node.tagName),
				Match.when('li', () => {
					const marker = Boolean.match($(node).parent().is('ol'), {
						onFalse: Function.constant('-'),
						onTrue: () => `${$(node).index() + 1}.`
					})
					return `\n${String.repeat('  ', $(node).parents('ul, ol').length - 1)}${marker} ${text}`
				}),
				Match.when('pre', () => `\n\n\`\`\`\n${$(node).text()}\n\`\`\`\n\n`),
				Match.when('code', () => `\`${text}\``),
				Match.when('br', Function.constant('\n')),
				Match.when('img', () =>
					pipe(
						Option.fromNullishOr($(node).attr('src') ?? $(node).attr('data-src')),
						Option.flatMap(Option.liftThrowable(src => new URL(src, base))),
						Option.filter(
							link =>
								(link.protocol === 'https:' || link.protocol === 'http:') &&
								!String.endsWith(link.pathname, '.svg') &&
								!tiny($(node).attr('width')) &&
								!tiny($(node).attr('height'))
						),
						Option.match({
							onNone: Function.constant(''),
							onSome: link =>
								`\n\n![${plainText(String.replaceAll($(node).attr('alt') ?? '', /[[\]]/gu, ''))}](${link.href})\n\n`
						})
					)
				),
				Match.when('tr', () => `\n${text}`),
				Match.when(
					name => name === 'td' || name === 'th',
					() => `${text} | `
				),
				Match.when('a', () =>
					pipe(
						Option.fromNullishOr($(node).attr('href')),
						Option.flatMap(Option.liftThrowable(href => new URL(href, base))),
						Option.filter(link => (link.protocol === 'https:' || link.protocol === 'http:') && String.isNonEmpty(text)),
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

// Markdown with its pictures where the page shows them, so the AI keeps headings, lists, link targets and images.
export function pageText(html: string, url: URL) {
	const $ = load(html)
	$('script, style, noscript, iframe, svg, nav, header, footer, form, aside, button, dialog, template').remove()
	$('ul, ol, div, section, p, table').each((_, element) => {
		// A site's menus are short lists of links and little else, wherever the markup puts them.
		const node = $(element)
		const links = node.find('a').toArray()
		const text = String.length(plainText(node.text()))
		const linked = Number.sumAll(Array.map(links, link => String.length(plainText($(link).text()))))
		if (links.length >= 4 && text > 0 && linked / text > 0.7 && text / links.length < 40) node.remove()
	})
	const description =
		$('meta[property="og:description"]').attr('content') ?? $('meta[name="description"]').attr('content')

	// Whitespace stays only inside code blocks; elsewhere it is markup indentation.
	const body = pipe(
		pipe(
			['article', 'main', '[role="main"]'],
			Array.map(selector => $(selector).first()),
			Array.findFirst(found => String.length(plainText(found.text())) >= 200),
			Option.getOrElse(() => $('body'))
		).toArray(),
		Array.map(node => markdown($, node, url)),
		Array.join(''),
		String.split('```'),
		Array.map((part, index) =>
			Boolean.match(index % 2 === 1, {
				onFalse: () =>
					pipe(
						part,
						String.split('\n'),
						Array.map(line => String.replace(String.trimEnd(line), /^ (?=\S)/u, '')),
						Array.join('\n'),
						String.replaceAll(/\n{3,}/gu, '\n\n')
					),
				onTrue: () => part
			})
		),
		Array.join('```'),
		String.trim
	)
	return Extraction.make({
		author: pipe(
			Option.fromUndefinedOr($('meta[property="og:site_name"]').attr('content')),
			Option.map(plainText),
			Option.filter(String.isNonEmpty),
			Option.orElseSome(() => url.hostname)
		),
		// Without a preview, the site's largest PNG or touch icon (ICO and SVG do not decode), else the favicon service.
		image: pipe(
			Option.fromNullishOr(
				$('meta[property="og:image"]').attr('content') ?? $('meta[name="twitter:image"]').attr('content')
			),
			Option.orElse(() =>
				pipe(
					$('link[rel~="apple-touch-icon"], link[rel~="icon"]').toArray(),
					Array.map(link => $(link)),
					Array.filter(
						link =>
							link.attr('type') === 'image/png' ||
							Option.isSome(String.match(link.attr('href') ?? '', /\.png(?:$|\?)/iu)) ||
							Option.isSome(String.match(link.attr('rel') ?? '', /apple-touch-icon/iu))
					),
					Array.filterMap(link =>
						pipe(
							Option.fromUndefinedOr(link.attr('href')),
							Option.map(href => ({
								href,
								size: pipe(
									String.match(link.attr('sizes') ?? '', /(?<width>\d+)x\d+/u),
									Option.flatMap(Array.get(1)),
									Option.flatMap(Number.parse),
									Option.getOrElse(Function.constant(0))
								)
							})),
							Result.fromOption(Function.constUndefined)
						)
					),
					Option.liftPredicate(Array.isArrayNonEmpty),
					Option.map(Array.max(BY_SIZE)),
					Option.map(icon => icon.href)
				)
			),
			Option.flatMap(Option.liftThrowable(image => new URL(image, url).href)),
			Option.orElseSome(() => `https://www.google.com/s2/favicons?domain=${url.hostname}&sz=128`)
		),
		text: pipe(
			[
				pipe(
					[
						pipe(
							Option.fromUndefinedOr($('meta[property="article:published_time"]').attr('content')),
							Option.flatMap(DateTime.make),
							Option.map(date => `Published ${DateTime.formatIso(date)}`)
						),
						Option.map(
							Option.fromUndefinedOr(
								$('meta[name="author"]').attr('content') ?? $('meta[property="article:author"]').attr('content')
							),
							name => `by ${plainText(name)}`
						)
					],
					Array.getSomes,
					Option.liftPredicate(Array.isReadonlyArrayNonEmpty),
					Option.map(Array.join(' '))
				),
				Option.map(Option.fromUndefinedOr(description), plainText),
				Option.some(body)
			],
			Array.getSomes,
			Array.filter(String.isNonEmpty),
			Array.join('\n\n')
		),
		title: plainText($('meta[property="og:title"]').attr('content') ?? $('title').first().text()),
		url: canonical(url),
		video: Option.none()
	})
}
