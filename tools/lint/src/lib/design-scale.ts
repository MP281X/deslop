import {Array, Number, Option, Predicate, String, pipe} from 'effect'

// An app can position a primitive but cannot set its appearance, even with a system colour.
const LAYOUT =
	/^(?:--layout-[\w-]+|display|position|inset(?:-[a-z-]+)?|top|right|bottom|left|z-index|box-sizing|(?:min-|max-)?(?:width|height|inline-size|block-size)|aspect-ratio|(?:align|justify|place)-(?:items|content|self)|(?:grid|flex|overflow|overscroll-behavior|scroll-snap|container|object|padding|margin|scroll-margin|scroll-padding)(?:-[a-z-]+)?|order|(?:row-|column-)?gap|scrollbar-width|pointer-events|touch-action|user-select|direction|reading-flow|(?:content-)?visibility|contain-intrinsic-block-size|white-space|text-align|text-overflow|scale|translate|transform|view-transition-name)$/u
const SPACING = /^(?:(?:scroll-)?(?:padding|margin)(?:-[a-z-]+)?|(?:row-|column-)?gap)$/u

// A discrete switch changes no intermediate frame. A missing property, as in "200ms ease", means all.
const TRANSITION =
	/(?:^|\s)(?:none|opacity|transform|translate|scale|rotate|display|visibility|pointer-events)(?=\s|$)/iu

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
// Full-screen media and a manga page keep the iPhone’s black canvas in both appearances, so they are the surfaces that pin the dark scheme below the root.
const DARK_SURFACE = /^\.ui-(?:cinema|panels)$/u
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
	if (Array.contains(['transition', 'transitionproperty'], key)) {
		return pipe(
			value,
			String.replaceAll(COMMENT, ' '),
			String.split(/,(?![^(]*\))/u),
			Array.findFirst(part => !TRANSITION.test(part)),
			Option.map(part => `Transition only transform or opacity. Replace ${String.trim(part)} with a named property.`)
		)
	}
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

function layoutFinding(property: string, value: string, before: string) {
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
	return Option.none<string>()
}

function declarationFinding(property: string, value: string, before: string) {
	const layout = layoutFinding(property, value, before)
	if (Option.isSome(layout)) return layout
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
	if (String.startsWith(property, '--') && colourLiteral(value)) {
		return Option.some(
			`${property} names a new colour. Colours are tokens: declare it once in packages/components/src/web/tokens.css.`
		)
	}
	return literalColour(property, value)
		? Option.some(`${property} uses a literal colour. Use a colour role from @deslop/components/tokens.`)
		: offScale(property, value)
}

// Each declaration of a stylesheet that is off the scale, by line.
export function stylesheetFindings(css: string) {
	return pipe(
		css,
		String.matchAll(DECLARATION),
		Array.fromIterable,
		Array.flatMap(found => {
			const property = found.groups?.['property']
			if (Predicate.isUndefined(property)) return []
			const before = String.slice(css, 0, found.index)
			return Option.toArray(
				Option.map(declarationFinding(property, found.groups?.['value'] ?? '', before), message => ({
					line: String.split(before, '\n').length,
					message
				}))
			)
		})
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

function layoutProperty(property: string, value: string) {
	if (property === 'content' && (value === "''" || value === '""')) return true
	if (property === 'opacity') return value === '0' || value === '1'
	if (!LAYOUT.test(property)) return false
	return (
		!SPACING.test(property) ||
		(Option.isNone(offScale(property, value)) &&
			Option.isNone(pipe(value, String.replaceAll(CALC, ''), String.match(/\d(?:px|rem|em|vh|vw)\b/u))) &&
			Option.isNone(String.match(value, /var\(--space-(?!(?:4|8|12|16|24|32)\))[^)]+\)/u)))
	)
}

export function layoutFindings(css: string) {
	return pipe(
		css,
		String.matchAll(
			/\/\*[\s\S]*?\*\/|(?<rule>@(?:import|font-face|property|keyframes)\b)|(?<property>[\w-]+)\s*:\s*(?<value>[^;{}]+)[;}]/giu
		),
		Array.fromIterable,
		Array.flatMap(found => {
			const property = found.groups?.['property'] ?? found.groups?.['rule']
			if (
				Predicate.isUndefined(property) ||
				layoutProperty(String.toLowerCase(property), String.trim(found.groups?.['value'] ?? ''))
			) {
				return []
			}
			return [
				{
					line: pipe(css, String.slice(0, found.index), String.split('\n')).length,
					message: SPACING.test(property)
						? `${property}: use spacing tokens such as var(--space-8).`
						: `${property} is not layout. Add a visual variant in @deslop/components instead.`
				}
			]
		})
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
