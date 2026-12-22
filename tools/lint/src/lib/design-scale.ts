import {Array, Number, Option, String, pipe} from 'effect'

import {BLUE_MESSAGE, blueColour} from './blue.ts'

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
// The reader and the photo viewer keep the iPhone's black canvas in both appearances, so they are the surfaces that pin the dark scheme below the root.
const DARK_SURFACE = /^\.ui-(?:lightbox|reader)$/u
// Generated content that is only a glyph, such as a disclosure triangle, with no alternative text after it.
// light-dark() whose first branch is not a colour, such as a percentage: no browser accepts it, so whatever reads the value falls back.
const SCHEMED_NUMBER = /light-dark\(\s*-?[\d.]+(?:%|px|em|rem)?\s*,/u

const SPOKEN_GLYPH = /^(?<quote>['"])[^\p{L}\p{N}'"]+\k<quote>$/u

// Deslop's design scale, the one every web view, stylesheet and MCP App uses, words in Geist and figures in Geist Mono. Type roles: axis and key 11/16, meta and controls 12/16, body 13/20, a coarse pointer's input and a figure's context 16/24, readout 24/28, and a page's one focal figure 40/40.
const FONT_SIZES = [11, 12, 13, 16, 24, 40]
// Regular text, a strong word or a control's label, and a heading.
const FONT_WEIGHTS = [400, 500, 600]
// Square corners; a circle is 50%.
const RADII = [0]
// The one round corner, and the frame of a one-bar page's panel, which alone may draw it.
const PAGE_CORNER = 'var(--page-corner)'
// However it is spelt, such as with a fallback.
const PAGE_CORNER_USED = /--page-corner\b/u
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
	if (key === 'fontsize') {
		if (Option.isSome(String.match(value, /\d(?:em|cqw|vw|vh)\b/u))) {
			return Option.some(`${property}: use a role's size in px.`)
		}
		return Option.map(
			firstOff(FONT_SIZES, [...plain, ...derived]),
			length => `${property} ${length}px is off the type scale. Use a role's size: ${listed(FONT_SIZES)}.`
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
		if (PAGE_CORNER_USED.test(value)) {
			return Option.some(`${property}: ${PAGE_CORNER} is the page panel's alone. Corners are square; a circle is 50%.`)
		}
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

// What the rule still open at the end of a stylesheet's prefix styles.
function selectorOf(before: string) {
	return pipe(
		before,
		String.replaceAll(COMMENT, ''),
		String.match(RULE_HEAD),
		Option.flatMapNullishOr(head => head.groups?.['selector'])
	)
}

// A colour scheme set below the root, read from the stylesheet before its declaration, resets what the page or the host chose for everything inside it.
function schemeOffRoot(before: string, value: string) {
	return Option.exists(selectorOf(before), selector =>
		pipe(
			selector,
			String.split(','),
			Array.every(
				part =>
					DOCUMENT_ROOT.test(String.trim(part)) ||
					(DARK_SURFACE.test(String.trim(part)) && String.trim(value) === 'dark')
			)
		)
	)
		? Option.none()
		: Option.some(
				'color-scheme belongs on html or :root, where the page or an MCP App host sets it; below the root it overrides the host theme.'
			)
}

// Each declaration of a stylesheet that is off the scale, by line. A public document with its own typography opts out on its first line with `/* design-scale: off -- <why> */`.
export function stylesheetFindings(css: string) {
	if (String.startsWith(String.trimStart(css), '/* design-scale: off -- ')) return []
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
						if (property === 'color-scheme') return schemeOffRoot(String.slice(css, 0, found.index), value)
						if (
							property === 'border-radius' &&
							String.trim(value) === PAGE_CORNER &&
							Option.exists(
								selectorOf(String.slice(css, 0, found.index)),
								head => String.trim(head) === '.ui-shell[data-bar]::after'
							)
						) {
							return Option.none()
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
