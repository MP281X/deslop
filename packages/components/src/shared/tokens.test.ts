import {assert, it} from '@effect/vitest'

import {Array, Function, Number, Option, String, Tuple, pipe} from 'effect'

import {colors, designVariables, iphonePalettes, Role, Scheme, webPalettes} from '#src/shared/tokens.ts'

// A colour as red, green, blue and alpha, from `#rrggbb` or `rgba(r,g,b,a)`.
function channels(colour: string) {
	return pipe(
		String.match(colour, /^#(?<r>[0-9a-f]{2})(?<g>[0-9a-f]{2})(?<b>[0-9a-f]{2})$/u),
		Option.map(found => [`0x${found[1] ?? ''}`, `0x${found[2] ?? ''}`, `0x${found[3] ?? ''}`, '1']),
		Option.orElse(() =>
			pipe(colour, String.match(/^rgba\((?<r>\d+),(?<g>\d+),(?<b>\d+),(?<a>[.\d]+)\)$/u), Option.map(Array.drop(1)))
		),
		Option.getOrElse(Array.empty<string>),
		Array.map(part => Option.getOrElse(Number.parse(part), Function.constant(0)))
	)
}

// A translucent layer over the canvas, as the screen shows it.
function over(layer: string, canvas: string) {
	const top = channels(layer)
	const base = channels(canvas)
	const alpha = top[3] ?? 1
	return Array.map([0, 1, 2], index => (top[index] ?? 0) * alpha + (base[index] ?? 0) * (1 - alpha))
}

function luminance(rgb: readonly number[]) {
	const [r = 0, g = 0, b = 0] = Array.map(rgb, value => {
		const channel = value / 255
		return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
	})
	return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// Each text colour against each surface it can sit on, the pairs under 4.5:1 named.
function failing(checked: readonly (readonly [string, string, string])[], canvas: string) {
	return pipe(
		checked,
		Array.filter(pair => {
			const ink = luminance(over(pair[1], canvas))
			const surface = luminance(over(pair[2], canvas))
			return (Number.max(ink, surface) + 0.05) / (Number.min(ink, surface) + 0.05) < 4.5
		}),
		Array.map(pair => pair[0])
	)
}

function pairs<Ink extends string, Surface extends string>(
	palette: Record<Ink | Surface, string>,
	inks: readonly Ink[],
	surfaces: readonly Surface[]
) {
	return Array.flatMap(inks, ink =>
		Array.map(surfaces, surface => Tuple.make(`${ink} on ${surface}`, palette[ink], palette[surface]))
	)
}

it('keeps every web text colour at 4.5:1 on every surface text sits on', () => {
	assert.deepStrictEqual(
		Array.flatMap(Scheme.literals, scheme =>
			failing(
				pairs(
					webPalettes[scheme],
					['ink', 'ink2', 'ink3', 'warning', 'error', 'healthy', 'progress', 'inactive', 'new', 'scheduled'],
					['canvas', 'group', 'overlay', 'panel', 'selected']
				),
				webPalettes[scheme].canvas
			)
		),
		[]
	)
})

it('keeps every iPhone text colour at 4.5:1 on its canvas, groups and selected rows', () => {
	assert.deepStrictEqual(
		Array.flatMap(Scheme.literals, scheme =>
			failing(
				pairs(
					// The Duo's inset grouped list supplies the selection fill.
					{...iphonePalettes[scheme], selected: scheme === 'dark' ? '#3a3a3c' : '#d1d1d6'},
					['ink', 'ink2', 'warning', 'error', 'healthy', 'progress', 'inactive', 'new', 'scheduled'],
					['canvas', 'group', 'selected']
				),
				iphonePalettes[scheme].canvas
			)
		),
		[]
	)
})

// Stylesheets write `var(--ink2)` by hand, so each role's variable is its name as written.
it('names each role variable as the stylesheets write it', () => {
	assert.deepStrictEqual(
		Array.map(designVariables('dark'), entry => entry[0]),
		Array.map(Role.literals, role => `--${role}` as const)
	)
	assert.strictEqual(colors.ink2, 'var(--ink2)')
})
