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

export type Tone = typeof Tone.Type
const Tone = Schema.Literals(['success', 'warning', 'error', 'info'])

type Role = typeof Role.Type
const Role = Schema.Literals([
	'canvas',
	'surface',
	'raised',
	'control',
	'ink',
	'secondary',
	'quiet',
	'rule',
	'outline',
	'glass',
	'glassEdge',
	'glassHighlight'
])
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
		glassEdge: 'rgba(255,255,255,.20)',
		glassHighlight: 'rgba(255,255,255,.07)',
		info: '#9cbaff',
		ink: '#f4f4f4',
		outline: '#72727d',
		quiet: '#a6a6af',
		raised: '#252527',
		rule: '#3c3c41',
		secondary: '#aaaab1',
		success: '#5bd879',
		surface: '#1c1c1e',
		warning: '#ffd20a'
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
		glassEdge: 'rgba(0,0,0,.13)',
		glassHighlight: '#ffffff',
		info: '#365e9f',
		ink: '#17171b',
		outline: '#85858f',
		quiet: '#5e5e6a',
		raised: '#f7f7fa',
		rule: '#d8d8df',
		secondary: '#575761',
		success: '#1d6b3b',
		surface: '#ffffff',
		warning: '#7f5200'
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

export function designVariables(scheme: Scheme) {
	const palette = palettes[scheme]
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
