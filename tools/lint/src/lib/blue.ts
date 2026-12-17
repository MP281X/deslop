import {Array, Function, Number, Option, String, pipe} from 'effect'

// Nothing Deslop draws is blue: in progress and new take the text colour, charts the text colour and grey. Blue is a hue from 190° to 245° in HSL, or 215° to 285° in OKLCH, with enough colour to read as one; a grey with a cool cast, such as iOS's #f2f2f7, stays grey.
const HSL_BAND = {maximum: 245, minimum: 190}
const OKLCH_BAND = {maximum: 285, minimum: 215}
// The spread between an sRGB colour's strongest and weakest channel, 0–1, under which it reads as grey.
const GREY_SPREAD = 0.12
// OKLCH chroma and HSL saturation under which a colour reads as grey.
const GREY_CHROMA = 0.04

const NAMED =
	/^(?:blue|systemblue|systembluecolor|navy|royalblue|dodgerblue|skyblue|deepskyblue|lightskyblue|steelblue|lightsteelblue|cornflowerblue|lightblue|mediumblue|midnightblue|powderblue|cadetblue|darkblue|slateblue)$/iu
const HEX = /#(?<hex>[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/giu
const OKLCH = /oklch\(\s*(?<l>[\d.]+%?)\s+(?<c>[\d.]+)\s+(?<h>[\d.]+)(?:deg)?/giu
const HSL = /hsla?\(\s*(?<h>[\d.]+)(?:deg)?[\s,]+(?<s>[\d.]+)%/giu
const RGB = /rgba?\(\s*(?<r>[\d.]+)[\s,]+(?<g>[\d.]+)[\s,]+(?<b>[\d.]+)/giu
// SwiftUI's Color(red:green:blue:), each channel a number or a fraction such as `210 / 255`.
const SWIFT_RGB =
	/Color\(\s*red:\s*(?<r>[\d.]+)(?:\s*\/\s*(?<rd>[\d.]+))?,\s*green:\s*(?<g>[\d.]+)(?:\s*\/\s*(?<gd>[\d.]+))?,\s*blue:\s*(?<b>[\d.]+)(?:\s*\/\s*(?<bd>[\d.]+))?/gu
const SWIFT_NAMED = /(?:\bColor|\bUIColor)?\.(?:blue|systemBlue)\b|\bsystemBlue\b/gu
const COLOUR_VALUE = /^(?:#[0-9a-f]{3,8}\b|(?:light-dark|color-mix|oklch|oklab|hsla?|rgba?)\()/iu

export const BLUE_MESSAGE =
	'Nothing is blue: in progress and new take the text colour (ink, new as the one filled mark), charts the text colour and grey. Use a colour role from @deslop/components/tokens.'

function group(found: RegExpMatchArray, name: string, fallback = '0') {
	return Option.getOrElse(Number.parse(String.trim(found.groups?.[name] ?? fallback)), Function.constant(0))
}

function hueOf(red: number, green: number, blue: number, top: number, spread: number) {
	if (top === red) return 60 * (((green - blue) / spread + 6) % 6)
	if (top === green) return 60 * ((blue - red) / spread + 2)
	return 60 * ((red - green) / spread + 4)
}

// Whether an sRGB colour, each channel 0–1, reads as blue.
export function blueRgb(red: number, green: number, blue: number) {
	const top = Number.max(red, Number.max(green, blue))
	const spread = top - Number.min(red, Number.min(green, blue))
	return spread >= GREY_SPREAD && Number.between(hueOf(red, green, blue, top, spread), HSL_BAND)
}

function hexBlue(found: RegExpMatchArray) {
	const hex = found.groups?.['hex'] ?? ''
	const digits =
		String.length(hex) <= 4
			? pipe(
					hex,
					String.split(''),
					Array.map(digit => `${digit}${digit}`),
					Array.join('')
				)
			: hex
	function channel(at: number) {
		return Option.getOrElse(Number.parse(`0x${String.slice(digits, at, at + 2)}`), Function.constant(0)) / 255
	}
	return blueRgb(channel(0), channel(2), channel(4))
}

function first(text: string, pattern: RegExp, blue: (found: RegExpMatchArray) => boolean) {
	return Array.findFirst(Array.fromIterable(String.matchAll(text, pattern)), blue)
}

// The first blue colour a piece of text writes out, in CSS, TypeScript or Swift: a hex, an oklch(), hsl() or rgb() value, SwiftUI's Color(red:green:blue:), a named blue or the system's.
export function blueColour(text: string) {
	return Option.map(
		Array.head(
			Array.getSomes([
				first(text, HEX, hexBlue),
				first(text, OKLCH, found => group(found, 'c') >= GREY_CHROMA && Number.between(group(found, 'h'), OKLCH_BAND)),
				first(text, HSL, found => group(found, 's') >= 20 && Number.between(group(found, 'h'), HSL_BAND)),
				first(text, RGB, found => blueRgb(group(found, 'r') / 255, group(found, 'g') / 255, group(found, 'b') / 255)),
				first(text, SWIFT_RGB, found =>
					blueRgb(
						group(found, 'r') / group(found, 'rd', '1'),
						group(found, 'g') / group(found, 'gd', '1'),
						group(found, 'b') / group(found, 'bd', '1')
					)
				),
				first(text, SWIFT_NAMED, Function.constTrue)
			])
		),
		found => found[0]
	)
}

// A string that is a colour and a blue one: a value such as `'#56aaff'` or `'oklch(0.6 0.2 255)'`, or a name such as `'blue'` or PlatformColor's `'systemBlue'`. Other text, such as `'Issue #123'`, is not a colour.
export function blueString(value: string) {
	const trimmed = String.trim(value)
	return NAMED.test(trimmed) || (COLOUR_VALUE.test(trimmed) && Option.isSome(blueColour(trimmed)))
}
