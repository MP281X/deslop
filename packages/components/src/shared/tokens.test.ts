import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, Record, String, Tuple, pipe} from 'effect'

import {APP_TINTS, iphonePalettes, Scheme} from '#src/shared/tokens.ts'
import TOKENS from '#src/web/tokens.css?raw'

// Each variable `tokens.css` declares, by name, as written.
const declared = pipe(
	Array.fromIterable(String.matchAll(TOKENS, /--(?<name>[a-z-]+):\s*(?<value>[^;]+);/gu)),
	Array.map(found => Tuple.make(found.groups?.['name'] ?? '', String.trim(found.groups?.['value'] ?? ''))),
	Record.fromEntries
)

// Each app's `[data-app='...']` accent pair declared in `tokens.css`.
const appAccents = pipe(
	Array.fromIterable(
		String.matchAll(
			TOKENS,
			/\[data-app='(?<app>[a-z-]+)'\]\s*\{\s*--accent:\s*light-dark\((?<light>#[0-9a-f]{6}),\s*(?<dark>#[0-9a-f]{6})\);/gu
		)
	),
	Array.map(found =>
		Tuple.make(found.groups?.['app'] ?? '', {dark: found.groups?.['dark'] ?? '', light: found.groups?.['light'] ?? ''})
	),
	Record.fromEntries
)

// An sRGB colour, 0–1 per channel, gamma encoded.
type Rgb = readonly [number, number, number]

function parsed(text: string) {
	return Option.getOrElse(Number.parse(text), Function.constant(0))
}

function encode(linear: number) {
	const clamped = Number.clamp(linear, {maximum: 1, minimum: 0})
	return clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055
}

function decode(channel: number) {
	return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
}

// `oklch(L C h)` as sRGB, through OKLab and LMS.
function oklch(text: string) {
	const parts = pipe(
		text,
		String.replaceAll(/^oklch\(\s*|\s*(?:\/.*)?\)$/gu, ''),
		String.split(/\s+/u),
		Array.map(parsed)
	)
	const lightness = parts[0]
	const chroma = parts[1] ?? 0
	const hue = ((parts[2] ?? 0) * Math.PI) / 180
	const a = chroma * Math.cos(hue)
	const b = chroma * Math.sin(hue)
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
	return Tuple.make(
		encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
		encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
		encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
	)
}

function mix(top: Rgb, share: number, base: Rgb) {
	return Tuple.make(
		top[0] * share + base[0] * (1 - share),
		top[1] * share + base[1] * (1 - share),
		top[2] * share + base[2] * (1 - share)
	)
}

// A role's colour in one scheme, a translucent step of the ink laid over `surface`.
function resolve(role: string, scheme: Scheme, surface: Rgb): Rgb {
	const value = declared[role] ?? ''
	return pipe(
		String.match(value, /^light-dark\((?<light>oklch\([^)]*\)),\s*(?<dark>oklch\([^)]*\))\)$/u),
		Option.map(pair => oklch(pair.groups?.[scheme] ?? '')),
		Option.orElse(() =>
			pipe(
				value,
				String.match(/^color-mix\(in srgb, var\(--(?<from>[a-z]+)\) (?<share>\d+)%, (?<to>[a-z()-]+)\)$/u),
				Option.map(step => {
					const to = step.groups?.['to'] ?? ''
					const base = to === 'transparent' ? surface : resolve(String.slice(to, 6, -1), scheme, surface)
					return mix(
						resolve(step.groups?.['from'] ?? '', scheme, surface),
						parsed(step.groups?.['share'] ?? '') / 100,
						base
					)
				})
			)
		),
		Option.getOrElse(() =>
			resolve(
				pipe(
					String.match(value, /^var\(--(?<name>[a-z]+)\)$/u),
					Option.flatMapNullishOr(found => found.groups?.['name']),
					Option.getOrElse(Function.constant('ink'))
				),
				scheme,
				surface
			)
		)
	)
}

function luminance(rgb: Rgb) {
	return 0.2126 * decode(rgb[0]) + 0.7152 * decode(rgb[1]) + 0.0722 * decode(rgb[2])
}

function contrast(ink: Rgb, surface: Rgb) {
	return (
		(Number.max(luminance(ink), luminance(surface)) + 0.05) / (Number.min(luminance(ink), luminance(surface)) + 0.05)
	)
}

// A state's words take on 35 % ink in light, so amber still reads on white, and none in dark, as a chip draws them.
function toned(role: string, scheme: Scheme, surface: Rgb) {
	return mix(resolve('ink', scheme, surface), scheme === 'light' ? 0.35 : 0, resolve(role, scheme, surface))
}

// Each pair under its floor on any surface, named.
function failing(inks: readonly string[], floor: number, draw: (role: string, scheme: Scheme, surface: Rgb) => Rgb) {
	return Array.flatMap(Scheme.literals, scheme =>
		Array.flatMap(['canvas', 'panel', 'raised'], surface => {
			const ground = resolve(surface, scheme, Tuple.make(0, 0, 0))
			return pipe(
				inks,
				Array.filter(role => contrast(draw(role, scheme, ground), ground) < floor),
				Array.map(role => `${scheme} ${role} on ${surface}`)
			)
		})
	)
}

function hex(colour: string) {
	return Tuple.make(
		parsed(`0x${String.slice(colour, 1, 3)}`) / 255,
		parsed(`0x${String.slice(colour, 3, 5)}`) / 255,
		parsed(`0x${String.slice(colour, 5, 7)}`) / 255
	)
}

// Each iPhone text colour under 4.5:1 on one surface, named. The Duo's inset grouped list supplies the selection fill.
function iphoneFailing(scheme: Scheme, surface: string) {
	const palette: Record<string, string> = {
		...iphonePalettes[scheme],
		group: scheme === 'dark' ? '#1c1c1e' : '#ffffff',
		selected: scheme === 'dark' ? '#3a3a3c' : '#d1d1d6'
	}
	return pipe(
		['ink', 'ink2'],
		Array.filter(ink => contrast(hex(palette[ink] ?? ''), hex(palette[surface] ?? '')) < 4.5),
		Array.map(ink => `${scheme} ${ink} on ${surface}`)
	)
}

it('keeps body, secondary text and quiet meta at 4.5:1 on every surface', () => {
	assert.deepStrictEqual(failing(['ink', 'fg', 'muted', 'faint'], 4.5, resolve), [])
})

it("keeps every state's words at 4.5:1 on every surface", () => {
	assert.deepStrictEqual(failing(['warning', 'error'], 4.5, toned), [])
})

it('keeps every iPhone text colour at 4.5:1 on its canvas, groups and selected rows', () => {
	assert.deepStrictEqual(
		Array.flatMap(Scheme.literals, scheme =>
			Array.flatMap(['canvas', 'group', 'selected'], surface => iphoneFailing(scheme, surface))
		),
		[]
	)
})

function accentFailing(app: string, pair: Record<Scheme, string>, scheme: Scheme) {
	const accent = hex(pair[scheme])
	return pipe(
		[
			Tuple.make('web canvas', resolve('canvas', scheme, Tuple.make(0, 0, 0))),
			Tuple.make('web panel', resolve('panel', scheme, Tuple.make(0, 0, 0))),
			Tuple.make('iphone canvas', hex(iphonePalettes[scheme].canvas)),
			Tuple.make('iphone group', hex(scheme === 'dark' ? '#1c1c1e' : '#ffffff'))
		],
		Array.filter(surface => contrast(accent, surface[1]) < 4.5),
		Array.map(surface => `${app} ${scheme} on ${surface[0]}`)
	)
}

it('keeps web and iPhone app colours in sync and at 4.5:1 on every surface and filled control', () => {
	assert.deepStrictEqual(appAccents, APP_TINTS)
	const bad = Array.flatMap(Record.toEntries(APP_TINTS), entry =>
		Array.flatMap(Scheme.literals, scheme => accentFailing(entry[0], entry[1], scheme))
	)
	assert.deepStrictEqual(bad, [])
})
