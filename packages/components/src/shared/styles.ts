import type {Native} from '@effect/ui-native'

import {Array, Record, Schema, String} from 'effect'

export type Scheme = typeof Scheme.Type
export const Scheme = Schema.Literals(['light', 'dark'])

export const hues = {
	auth: 'auth',
	deploy: 'deploy',
	gateway: 'gateway',
	opm: 'opm',
	scope: 'scope',
	stash: 'stash',
	trips: 'trips'
} as const

export type Hue = typeof Hue.Type
const Hue = Schema.Literals(Record.keys(hues))

type Tone = typeof Tone.Type
const Tone = Schema.Literals(['warning', 'error'])

type Role = typeof Role.Type
const Role = Schema.Literals(['canvas', 'surface', 'raised', 'control', 'ink', 'secondary', 'rule', 'outline', 'glass'])
type Palette = Record<Role | Tone, string> & {accent: Record<Hue, string>}

export const palettes = {
	dark: {
		accent: {
			auth: '#93a6cc',
			deploy: '#86a6ef',
			gateway: '#ec87ae',
			opm: '#ffd60a',
			scope: '#5cc9c0',
			stash: '#bf5af2',
			trips: '#f39a4b'
		},
		canvas: '#000000',
		control: '#303035',
		error: '#ff817a',
		glass: 'rgba(44,44,47,.90)',
		ink: '#f4f4f4',
		outline: '#72727d',
		raised: '#252527',
		rule: '#3c3c41',
		secondary: '#aaaab1',
		surface: '#1c1c1e',
		warning: '#ff9f0a'
	},
	light: {
		accent: {
			auth: '#415a89',
			deploy: '#2c55a0',
			gateway: '#8c315a',
			opm: '#b25000',
			scope: '#126962',
			stash: '#8944ab',
			trips: '#8b4617'
		},
		canvas: '#f2f2f7',
		control: '#e7e7ed',
		error: '#a62132',
		glass: 'rgba(255,255,255,.92)',
		ink: '#17171b',
		outline: '#85858f',
		raised: '#f7f7fa',
		rule: '#d8d8df',
		secondary: '#575761',
		surface: '#ffffff',
		warning: '#7f5200'
	}
} satisfies Record<Scheme, Palette>

// The web draws its own neutrals, shadcn Lyra's zinc; the iPhone keeps Apple's grouped backgrounds above.
export const webPalettes = {
	dark: {
		...palettes.dark,
		canvas: '#09090b',
		control: '#18181b',
		ink: '#f4f4f5',
		raised: '#18181b',
		rule: '#27272a',
		secondary: '#a1a1aa',
		surface: '#121216'
	},
	light: {
		...palettes.light,
		canvas: '#ffffff',
		control: '#f4f4f5',
		ink: '#09090b',
		raised: '#f4f4f5',
		rule: '#e4e4e7',
		secondary: '#63636b',
		surface: '#f4f4f5'
	}
} satisfies Record<Scheme, Palette>

function variable(role: string) {
	return `--design-${String.kebabCase(role)}` as const
}

const roles = Record.remove(palettes.light, 'accent')
export const colors = {
	accent: Record.map(hues, hue => `var(${variable(`accent-${hue}`)})`),
	...Record.map(roles, (_value, role) => `var(${variable(role)})`)
} satisfies Palette

export function designVariables(palette: typeof palettes.light) {
	return [
		...Array.map([...Tone.literals, ...Role.literals], role => [variable(role), palette[role]] as const),
		...Array.map(Hue.literals, hue => [variable(`accent-${hue}`), palette.accent[hue]] as const)
	]
}

export const styles = {
	control: {
		alignItems: 'center',
		backgroundColor: colors.raised,
		borderRadius: 8,
		display: 'flex',
		justifyContent: 'center',
		minHeight: 44,
		minWidth: 44,
		paddingInline: 10
	},
	frame: {backgroundColor: colors.canvas, display: 'flex', flex: 1, minHeight: 0},
	line: {color: colors.secondary, fontSize: 13, lineHeight: 18}
} as const satisfies Readonly<Record<string, Native.TextStyle>>

const rule = {borderColor: colors.rule, borderRadius: 0, borderStyle: 'solid', borderWidth: 1} as const

export const workbenchStyles = {...styles, control: {...styles.control, ...rule, minHeight: 28}} as const
