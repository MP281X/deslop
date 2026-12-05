import type {Scheme} from '#src/shared/styles.ts'

// Apple's full system colours, the ones the SwiftUI charts and rings draw, as each scheme resolves them.
const SYSTEM_COLORS = {
	dark: [
		'#0a84ff',
		'#ff375f',
		'#ff9f0a',
		'#bf5af2',
		'#40c8e0',
		'#63e6e2',
		'#5e5ce6',
		'#30d158',
		'#64d2ff',
		'#ff453a',
		'#ffd60a',
		'#ac8e68'
	],
	light: [
		'#007aff',
		'#ff2d55',
		'#ff9500',
		'#af52de',
		'#30b0c7',
		'#00c7be',
		'#5856d6',
		'#34c759',
		'#32ade6',
		'#ff3b30',
		'#ffcc00',
		'#a2845e'
	]
} as const

// The same hues for text and thin marks, each at 4.5:1 on its scheme's canvas and surface: in light mode its accessible variant, in dark mode the system colour unless that falls short (indigo).
const TEXT_COLORS = {
	dark: [
		'#0a84ff',
		'#ff375f',
		'#ff9f0a',
		'#bf5af2',
		'#40c8e0',
		'#63e6e2',
		'#7d7aff',
		'#30d158',
		'#64d2ff',
		'#ff453a',
		'#ffd60a',
		'#ac8e68'
	],
	light: [
		'#0040dd',
		'#d30f45',
		'#c93400',
		'#8944ab',
		'#00798e',
		'#0c7c76',
		'#3634a3',
		'#217f38',
		'#0071a4',
		'#d70015',
		'#b25000',
		'#7f6545'
	]
} as const

// The nth colour, in an order that keeps neighbours apart; later ones start the order again.
export function systemColor(scheme: Scheme, index: number) {
	const colors = SYSTEM_COLORS[scheme]
	return colors[index % colors.length] ?? colors[0]
}

// What a chart draws for the part of a total that no series names.
export const remainderColor = {dark: '#4d4d4d', light: '#c7c7cc'} as const satisfies Record<Scheme, string>

// The nth colour for text and glyphs, readable on the scheme's canvas.
export function systemTextColor(scheme: Scheme, index: number) {
	const colors = TEXT_COLORS[scheme]
	return colors[index % colors.length] ?? colors[0]
}
