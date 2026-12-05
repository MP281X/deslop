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
	body: {color: colors.ink, fontSize: 15, lineHeight: 22},
	bone: {backgroundColor: colors.control, borderRadius: 6},
	card: {backgroundColor: colors.surface, borderRadius: 24, overflow: 'hidden'},
	chip: {
		alignItems: 'center',
		backgroundColor: colors.raised,
		display: 'flex',
		flexShrink: 0,
		justifyContent: 'center',
		overflow: 'hidden'
	},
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
	detail: {display: 'flex', flexDirection: 'column', gap: 8, padding: 20},
	dot: {borderRadius: 3.5, flexShrink: 0, height: 7, width: 7},
	emptyLine: {color: colors.secondary, fontSize: 17, lineHeight: 22, textAlign: 'center'},
	field: {borderColor: colors.outline, borderRadius: 12, borderWidth: 1, minHeight: 44, padding: 8},
	figure: {color: colors.secondary, fontSize: 13, lineHeight: 18},
	frame: {backgroundColor: colors.canvas, display: 'flex', flex: 1, minHeight: 0},
	glass: {
		backgroundColor: colors.glass,
		borderColor: colors.glassEdge,
		borderRadius: 22,
		borderWidth: 1,
		minHeight: 44
	},
	groupHeading: {
		color: colors.ink,
		fontSize: 15,
		fontWeight: '600',
		lineHeight: 20,
		paddingBottom: 8,
		paddingInline: 6,
		paddingTop: 18
	},
	heading: {color: colors.ink, fontSize: 20, fontWeight: '600', lineHeight: 26},
	headline: {color: colors.ink, fontSize: 28, fontWeight: '700', lineHeight: 32},
	lead: {display: 'flex', flex: 1, flexDirection: 'column', minWidth: 0},
	line: {color: colors.secondary, fontSize: 13, lineHeight: 18},
	overline: {color: colors.ink, flexShrink: 1, fontSize: 14, fontWeight: '600', lineHeight: 19},
	overlineLine: {
		alignItems: 'baseline',
		display: 'flex',
		flexDirection: 'row',
		gap: 8,
		justifyContent: 'space-between',
		minWidth: 0
	},
	pane: {flex: 1, minHeight: 0, minWidth: 0},
	panes: {display: 'flex', flex: 1, flexDirection: 'row', minHeight: 0},
	pill: {borderRadius: 12, minHeight: 24, paddingInline: 8},
	reader: {color: colors.ink, fontSize: 16, lineHeight: 25},
	row: {alignItems: 'center', display: 'flex', flexDirection: 'row', gap: 12, minHeight: 54, paddingInline: 16},
	rowBody: {
		alignItems: 'center',
		alignSelf: 'stretch',
		display: 'flex',
		flex: 1,
		flexDirection: 'row',
		gap: 10,
		minWidth: 0,
		paddingBlock: 9
	},
	rows: {paddingBlock: 8, paddingInline: 16},
	scale: {color: colors.quiet, fontSize: 11, lineHeight: 15},
	sheet: {
		backgroundColor: colors.surface,
		borderRadius: 26,
		display: 'flex',
		flexDirection: 'column',
		gap: 16,
		padding: 20
	},
	sheetActions: {display: 'flex', flexDirection: 'row', gap: 8, justifyContent: 'flex-end'},
	summary: {color: colors.secondary, fontSize: 14, lineHeight: 19},
	tile: {backgroundColor: colors.surface, borderRadius: 24, gap: 8, padding: 16},
	tileLabel: {color: colors.secondary, fontSize: 13, lineHeight: 18},
	tileValue: {color: colors.ink, fontSize: 28, fontWeight: '600', lineHeight: 32},
	title: {color: colors.ink, flexShrink: 1, fontSize: 16, fontWeight: '500', lineHeight: 21},
	titleLine: {alignItems: 'center', display: 'flex', flexDirection: 'row', gap: 6, minWidth: 0},
	workspaceTitle: {color: colors.ink, fontSize: 34, fontWeight: '700', lineHeight: 39}
} as const satisfies Readonly<Record<string, Native.TextStyle>>

const rule = {borderColor: colors.rule, borderRadius: 0, borderStyle: 'solid', borderWidth: 1} as const

export const workbenchStyles = {
	...styles,
	card: {...styles.card, ...rule},
	control: {...styles.control, ...rule, minHeight: 28},
	field: {...styles.field, borderRadius: 0},
	groupHeading: {...styles.groupHeading, fontSize: 12, paddingBottom: 5, paddingInline: 12, paddingTop: 5},
	headline: {...styles.headline, fontSize: 22, lineHeight: 28},
	row: {...styles.row, gap: 8, minHeight: 32, paddingInline: 12},
	rowBody: {...styles.rowBody, paddingBlock: 4},
	tile: {...styles.tile, ...rule, padding: 12},
	title: {...styles.title, fontSize: 13, lineHeight: 18}
} as const
