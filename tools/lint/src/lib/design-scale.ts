import {Array, Number, Option, Predicate, String, pipe} from 'effect'

import {BLUE_MESSAGE, blueColour} from './blue.ts'

// A CSS gradient, or a comment, which draws nothing.
const CSS_GRADIENT = /\/\*[\s\S]*?\*\/|-gradient\((?<stops>(?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*)\)/giu
// The parts of a gradient between its commas, and the words of one.
const STOP = /(?:[^(),]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/gu
const WORD = /(?:[^\s()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))+/gu
// Any type or shape style named for a gradient, such as LinearGradient(…), CAGradientLayer or .gradient, or else a comment or a string.
const SWIFT_GRADIENT =
	/\/\/.*|\/\*[\s\S]*?\*\/|"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|(?<swift>\b(?:[A-Z]\w*)?Gradient\w*|\.\w*[gG]radient\b)/gu
// How a gradient's first part starts when it says where the gradient runs, and a hint between two stops.
const PLACEMENT =
	/^(?:to|from|at|in|circle|ellipse|(?:farthest|closest)-\w+|-?[\d.]+[a-z%]*|calc\(.*|var\(--[\w-]*angle\))$/u
// Where a colour starts or ends, as a number and its unit.
const EDGE = /^(?<size>-?[\d.]+)(?<unit>%|[a-z]*)$/u
const CALC = /calc\((?:[^()]|\([^()]*\))*\)/gu
const LENGTH = /(?<![\w.#-])-?(?<number>\d*\.?\d+)(?<unit>px|rem)\b/gu
const SHORTHAND = /^(?:(?<weight>\d{3}|bold)\s+)?(?<size>\d*\.?\d+(?:px|rem))/u
// A declaration, or a comment or @font-face rule whose declarations describe rather than style.
const DECLARATION = /\/\*[\s\S]*?\*\/|@font-face\s*\{[^}]*\}|(?<property>[a-z-]+)\s*:\s*(?<value>[^;{}]+)[;}]/gu
const COMMENT = /\/\*[\s\S]*?\*\//gu
// The selector list of the innermost rule still open at the end of a stylesheet's prefix.
const RULE_HEAD = /(?<selector>[^{};]*)\{[^{}]*$/u
// The document root: the house page sets its scheme there and an MCP App's host replaces it there.
const DOCUMENT_ROOT = /^(?:html(?:\[[^\]]*\])*|:root)$/u
// The reader, the photo viewer and a manga page keep the iPhone’s black canvas in both appearances, so they are the surfaces that pin the dark scheme below the root.
const DARK_SURFACE = /^\.ui-(?:lightbox|panels|reader)$/u
// light-dark() whose first branch is not a colour, such as a percentage: no browser accepts it, so whatever reads the value falls back.
const SCHEMED_NUMBER = /light-dark\(\s*-?[\d.]+(?:%|px|em|rem)?\s*,/u
// A public document with a design of its own says so, and why, on its sheet's first line.
const OWN_LOOK = /^\/\* design-scale: off -- \S[^\n]*\S \*\/(?:\n|$)/u
// A class of the sheet's own, which scopes what it holds.
const OWN_CLASS = /\.(?!ui-)[a-z]/iu
// Generated content that is only a glyph, such as a disclosure triangle, with no alternative text after it.
const SPOKEN_GLYPH = /^(?<quote>['"])[^\p{L}\p{N}'"]+\k<quote>$/u

// Deslop's design scale, the one every web view, stylesheet and MCP App uses, in Geist Mono on a page and in the chat's own type in a card in a chat. Type roles: axis and key 11/16, meta and controls 12/16, body 13/20, a row and the app's name in its bar 14/20, a coarse pointer's input and a figure's context 16/24, an open item's name 20/28, readout 24/28, and a page's one focal figure 40/40.
const FONT_SIZES = [11, 12, 13, 14, 16, 20, 24, 40]
// Regular text, a strong word or a control's label, and a heading.
const FONT_WEIGHTS = [400, 500, 600]
// Square corners, but for an app's icon in a card in a chat; a circle is 50%.
const RADII = [0, 8]
// The 4 px grid.
const SPACE = [0, 4, 8, 12, 16, 24, 32]
// The line 20, a segment 28 inside a control 32, a row 40, a touch target 44 and a header bar 48. A derived distance is written as its derivation from the steps, the line, the control heights and the 1 px hairline, as `calc((32px - 28px) / 2)`.
const DERIVED = [...SPACE, 1, 20, 28, 40, 44, 48]

function listed(scale: readonly number[]) {
	return pipe(
		scale,
		Array.map(step => `${step}`),
		Array.join(', ')
	)
}

// Pixel lengths, with rem at 16 px.
function pixels(text: string) {
	return pipe(
		text,
		String.matchAll(LENGTH),
		Array.fromIterable,
		Array.flatMap(found =>
			Option.toArray(
				Option.map(Number.parse(found.groups?.['number'] ?? ''), size =>
					found.groups?.['unit'] === 'rem' ? size * 16 : size
				)
			)
		)
	)
}

function firstOff(scale: readonly number[], found: readonly number[]) {
	return Array.findFirst(found, length => !Array.contains(scale, Math.abs(length)))
}

export const FADE_MESSAGE =
	'Nothing fades from one colour into another: fill it with one colour role from @deslop/components/tokens.'

function edgeOf(text: string) {
	return pipe(
		text,
		String.match(EDGE),
		Option.flatMap(found =>
			Option.map(Number.parse(found.groups?.['size'] ?? ''), size => ({size, unit: found.groups?.['unit']}))
		)
	)
}

// Whether a colour starts no later than the one before it ends, which leaves a hard stop between them.
function meets(end: string, start: string) {
	return (
		end === start ||
		Option.exists(
			edgeOf(start),
			from => from.size === 0 || Option.exists(edgeOf(end), to => to.unit === from.unit && from.size <= to.size)
		)
	)
}

// Whether a gradient's colours blend. One whose neighbours are one colour or meet at a hard stop, such as a meter's fill or a dashed rule, draws solid colours; a template's hole, `·`, may be any colour.
function blends(stops: string) {
	return pipe(
		stops,
		String.toLowerCase,
		String.matchAll(STOP),
		Array.fromIterable,
		Array.map(stop => Array.map(Array.fromIterable(String.matchAll(stop[0], WORD)), word => word[0])),
		Array.filter(words => !PLACEMENT.test(words[0] ?? '')),
		Array.window(2),
		Array.some(
			pair =>
				(pair[0][0] !== pair[1][0] || pair[0][0] === '·') &&
				!Option.exists(Array.last(Array.drop(pair[0], 1)), edge => meets(edge, pair[1][1] ?? ''))
		)
	)
}

export function fades(value: string) {
	return pipe(
		value,
		String.matchAll(CSS_GRADIENT),
		Array.fromIterable,
		Array.some(found => blends(found.groups?.['stops'] ?? ''))
	)
}

// What is wrong with the colours a token sheet or a Swift source writes, by line.
export function colourFindings(file: string, text: string) {
	const blue = pipe(
		text,
		String.split('\n'),
		Array.flatMap((line, index) =>
			Option.isNone(String.match(String.trim(line), /^(?:\/\/|\/\*|\*)/u)) && Option.isSome(blueColour(line))
				? [`${file}:${Number.increment(index)}: ${BLUE_MESSAGE}`]
				: []
		)
	)
	const faded = pipe(
		text,
		String.matchAll(String.endsWith(file, '.swift') ? SWIFT_GRADIENT : CSS_GRADIENT),
		Array.fromIterable,
		Array.filter(found => Predicate.isNotUndefined(found.groups?.['swift']) || blends(found.groups?.['stops'] ?? '')),
		Array.map(
			found => `${file}:${pipe(text, String.slice(0, found.index), String.split('\n')).length}: ${FADE_MESSAGE}`
		)
	)
	return Array.dedupe([...blue, ...faded])
}

// A colour written out, rather than a token's name.
export function colourLiteral(value: string) {
	return Option.isSome(
		String.match(
			value,
			/(?:#[a-f0-9]{3,8}\b|(?:rgba?|hsla?|oklch|oklab)\(|^(?:red|green|blue|orange|yellow|white|black)$)/iu
		)
	)
}

export function literalColour(property: string, value: string) {
	return (
		Option.isSome(
			String.match(
				pipe(property, String.replaceAll('-', ''), String.toLowerCase),
				/^(?:background.*|.*color|border.*|boxshadow|fill|stroke|style|tint)$/u
			)
		) && colourLiteral(value)
	)
}

// Why a declaration is off the scale, naming its one fix; nothing when it is on it. `property` is CSS or camelCase.
export function offScale(property: string, value: string): Option.Option<string> {
	const key = pipe(property, String.replaceAll('-', ''), String.toLowerCase)
	const derived = pipe(
		value,
		String.matchAll(CALC),
		Array.fromIterable,
		Array.flatMap(found => pixels(found[0]))
	)
	const derivation = Option.map(
		firstOff(DERIVED, derived),
		length => `${property}: derive ${length}px in calc() from ${listed(DERIVED)}.`
	)
	const plain = pixels(String.replaceAll(value, CALC, ' '))
	if (Array.contains(['font', 'fontsize', 'lineheight'], key) && Option.isSome(String.match(value, /\dpx\b/u))) {
		return Option.some(`${property}: write text in rem, 16 px each, so it follows the browser's own text size.`)
	}
	if (key === 'fontsize') {
		if (Option.isSome(String.match(value, /\d(?:em|cqw|vw|vh)\b/u))) {
			return Option.some(`${property}: use a role's size in rem.`)
		}
		return Option.map(
			firstOff(FONT_SIZES, [...plain, ...derived]),
			length => `${property} ${length}px is off the type scale. Use a role's size in rem: ${listed(FONT_SIZES)} px.`
		)
	}
	if (key === 'fontweight') {
		return Option.match(Number.parse(String.trim(value)), {
			onNone: () =>
				Option.isSome(String.match(String.trim(value), /^(?:bold|bolder|lighter)$/u))
					? Option.some(`${property}: use ${listed(FONT_WEIGHTS)}.`)
					: Option.none(),
			onSome: weight =>
				Array.contains(FONT_WEIGHTS, weight)
					? Option.none()
					: Option.some(`${property} ${weight} is off the scale. Use ${listed(FONT_WEIGHTS)}.`)
		})
	}
	if (key === 'font') {
		return pipe(
			String.trim(value),
			String.match(SHORTHAND),
			Option.flatMap(found =>
				Option.orElse(offScale('font-weight', found.groups?.['weight'] ?? '400'), () =>
					offScale('font-size', found.groups?.['size'] ?? '')
				)
			)
		)
	}
	if (Option.isSome(String.match(key, /^border\w*radius$/u))) {
		return pipe(
			firstOff(RADII, plain),
			Option.map(
				length => `${property} ${length}px is off the scale. Corners are square (${listed(RADII)}); a circle is 50%.`
			),
			Option.orElse(() => derivation)
		)
	}
	if (Option.isSome(String.match(key, /^(?:padding|margin|gap|rowgap|columngap)/u))) {
		return pipe(
			firstOff(SPACE, plain),
			Option.map(
				length =>
					`${property} ${length}px is off the spacing scale. Use ${listed(SPACE)}, or write the derivation in calc().`
			),
			Option.orElse(() => derivation)
		)
	}
	return Option.none()
}

// The selectors of the rule a declaration stands in, read from the stylesheet before it.
function selectorsOf(before: string) {
	return pipe(
		before,
		String.replaceAll(COMMENT, ''),
		String.match(RULE_HEAD),
		Option.flatMapNullishOr(head => head.groups?.['selector']),
		Option.map(String.split(',')),
		Option.map(Array.map(String.trim))
	)
}

// A colour scheme set below the root resets what the page or the host chose for everything inside it.
function schemeOffRoot(before: string, value: string) {
	return Option.exists(
		selectorsOf(before),
		Array.every(part => DOCUMENT_ROOT.test(part) || (DARK_SURFACE.test(part) && String.trim(value) === 'dark'))
	)
		? Option.none()
		: Option.some(
				'color-scheme belongs on html or :root, where the page or an MCP App host sets it; below the root it overrides the host theme.'
			)
}

// Each declaration of a stylesheet that is off the scale, by line.
export function stylesheetFindings(css: string) {
	return pipe(
		css,
		String.matchAll(DECLARATION),
		Array.fromIterable,
		Array.flatMap(found =>
			Option.toArray(
				pipe(
					Option.fromUndefinedOr(found.groups?.['property']),
					Option.flatMap(property => {
						const value = found.groups?.['value'] ?? ''
						const before = String.slice(css, 0, found.index)
						if (property === 'color-scheme') return schemeOffRoot(before, value)
						if (
							Array.contains(['height', 'width'], property) &&
							!Array.contains(['32px', '64px'], String.trim(value)) &&
							Option.exists(selectorsOf(before), Array.some(String.endsWith('[data-pixel]')))
						) {
							return Option.some(
								`${property} ${String.trim(value)} cuts a pixel icon's pixels, drawn on 32. Show it at 32px or 64px.`
							)
						}
						if (property === 'content' && SPOKEN_GLYPH.test(String.trim(value))) {
							return Option.some(
								`content ${String.trim(value)} is read aloud as part of its element's name. Give the glyph empty alternative text: content: ${String.trim(value)} / ''.`
							)
						}
						if (SCHEMED_NUMBER.test(value)) {
							return Option.some(
								`${property} passes light-dark() something other than a colour, which browsers reject. Choose between two colours instead, such as light-dark(color-mix(…, 35%), …).`
							)
						}
						if (fades(value)) return Option.some(`${property}: ${FADE_MESSAGE}`)
						if (Option.isSome(blueColour(value))) return Option.some(`${property}: ${BLUE_MESSAGE}`)
						if (String.startsWith(property, '--') && colourLiteral(value)) {
							return Option.some(
								`${property} names a new colour. Colours are tokens: declare it once in packages/components/src/web/tokens.css.`
							)
						}
						return literalColour(property, value)
							? Option.some(`${property} uses a literal colour. Use a colour role from @deslop/components/tokens.`)
							: offScale(property, value)
					}),
					Option.map(message => ({line: pipe(css, String.slice(0, found.index), String.split('\n')).length, message}))
				)
			)
		)
	)
}

// Whether a selector only matches inside the sheet's own classes: one outside any parentheses, or one in every branch of an :is().
function ownSelector(selector: string) {
	return (
		Option.isSome(pipe(selector, String.replaceAll(/\([^)]*\)/gu, ''), String.match(OWN_CLASS))) ||
		pipe(
			selector,
			String.split(','),
			Array.every(branch => Option.isSome(String.match(branch, OWN_CLASS)))
		)
	)
}

// What is wrong with a stylesheet, by line. A sheet of the system holds the primitives, and an app's look is theirs; any other belongs to a page with a design of its own, which says so and leaves the primitives alone.
export function sheetFindings(css: string, options: {readonly system: boolean}) {
	const own = Option.isSome(String.match(css, OWN_LOOK))
	if (options.system && own) {
		return [{line: 1, message: 'a sheet of the system keeps to the design scale. Remove its design-scale marker.'}]
	}
	if (options.system) return stylesheetFindings(css)
	if (!own) {
		return [
			{
				line: 1,
				message:
					'a stylesheet outside the system restyles the primitives. Compose them, and add a missing one to the system. A page with a design of its own starts its sheet with `/* design-scale: off -- <why> */`.'
			}
		]
	}
	const [, restyled] = pipe(
		css,
		String.matchAll(/\/\*[\s\S]*?\*\/|(?<selector>[^{};/]*)\{|\}/gu),
		Array.fromIterable,
		// `scope` is the depth of the sheet's own class the rules are inside, or 0 outside any: an at-rule or an element such as body scopes nothing.
		Array.mapAccum({depth: 0, scope: 0}, (at, brace) => {
			const selector = brace.groups?.['selector']
			if (Predicate.isUndefined(selector)) {
				const depth = brace[0] === '}' ? Number.decrement(at.depth) : at.depth
				return [{depth, scope: at.scope > depth ? 0 : at.scope}, Option.none()]
			}
			const depth = Number.increment(at.depth)
			// The commas between selectors, not those inside :is(); what :not() names scopes nothing.
			const parts = pipe(selector, String.replaceAll(/:not\([^)]*\)/gu, ''), String.split(/,(?![^(]*\))/u))
			const outermost = Array.every(parts, ownSelector) ? depth : 0
			return [
				{depth, scope: at.scope === 0 ? outermost : at.scope},
				pipe(
					parts,
					Array.findFirst(part => at.scope === 0 && String.includes(part, '.ui-') && !ownSelector(part)),
					Option.map(() => ({
						line: String.split(`${String.slice(css, 0, brace.index)}${brace[0]}`, '\n').length,
						message: "this restyles a primitive everywhere. Scope it to the page's own class."
					}))
				)
			]
		})
	)
	return Array.getSomes(restyled)
}
