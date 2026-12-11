import type {Scheme} from '#src/shared/styles.ts'

// Apple's system hues for bars, rings, text and thin marks, each at 4.5:1 on its scheme's canvas and surface: in light mode its accessible variant, in dark mode the system colour unless that falls short (indigo).
const SYSTEM_COLORS = {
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
