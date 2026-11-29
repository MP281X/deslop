import type {Native} from '@effect/ui-native'

export const black = '#000'
export const ink = '#f4f4f4'
export const muted = '#a1a1a1'
export const selected = 'rgba(255,255,255,.14)'
export const fold = '#292929'
export const card = '#1c1c1e'
export const chipFill = '#2c2c2e'
export const hairline = 'rgba(84,84,88,.6)'
export const status = {error: '#ff453a', warning: '#ffd60a'}

// Each app's accent: it tints glyph chips, chart lines and fills, and dots, never a surface.
export const hues = {
	auth: '#93a6cc',
	deploy: '#6f93e0',
	gateway: '#e0709a',
	opm: '#e6c4a0',
	scope: '#5cc9c0',
	stash: '#f2c46b',
	trips: '#f39a4b'
} as const

// A colour at about 22% opacity.
export function tint(color: string) {
	return `${color}38`
}

export const styles = {
	body: {color: ink, fontSize: 15, lineHeight: 22},
	bone: {backgroundColor: chipFill, borderRadius: 6},
	card: {backgroundColor: card, borderRadius: 22, overflow: 'hidden'},
	chip: {
		alignItems: 'center',
		backgroundColor: chipFill,
		display: 'flex',
		flexShrink: 0,
		justifyContent: 'center',
		overflow: 'hidden'
	},
	control: {
		alignItems: 'center',
		backgroundColor: '#202020',
		borderRadius: 8,
		display: 'flex',
		justifyContent: 'center',
		minHeight: 40,
		minWidth: 40,
		paddingInline: 10
	},
	detail: {display: 'flex', flexDirection: 'column', gap: 8, padding: 20},
	dot: {borderRadius: 3, flexShrink: 0, height: 6, width: 6},
	emptyLine: {color: muted, fontSize: 17, lineHeight: 22, textAlign: 'center'},
	figure: {color: muted, fontSize: 15, lineHeight: 20},
	frame: {backgroundColor: black, display: 'flex', flex: 1, minHeight: 0},
	groupHeading: {
		color: ink,
		fontSize: 15,
		fontWeight: '600',
		lineHeight: 20,
		paddingBottom: 8,
		paddingInline: 6,
		paddingTop: 18
	},
	heading: {color: ink, fontSize: 20, fontWeight: '600', lineHeight: 26},
	headline: {color: ink, fontSize: 26, fontWeight: '700', lineHeight: 32},
	lead: {display: 'flex', flex: 1, flexDirection: 'column', minWidth: 0},
	line: {color: muted, fontSize: 13, lineHeight: 18},
	overline: {color: ink, flexShrink: 1, fontSize: 14, fontWeight: '600', lineHeight: 19},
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
	row: {alignItems: 'center', display: 'flex', flexDirection: 'row', gap: 12, minHeight: 52, paddingInline: 16},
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
	scale: {color: 'rgba(235,235,245,.6)', fontSize: 11, lineHeight: 14},
	sheet: {backgroundColor: '#151515', display: 'flex', flexDirection: 'column', gap: 16, padding: 20},
	sheetActions: {display: 'flex', flexDirection: 'row', gap: 8, justifyContent: 'flex-end'},
	summary: {color: muted, fontSize: 14, lineHeight: 19},
	title: {color: ink, flexShrink: 1, fontSize: 16, lineHeight: 21},
	titleLine: {alignItems: 'center', display: 'flex', flexDirection: 'row', gap: 6, minWidth: 0}
} as const satisfies Readonly<Record<string, Native.TextStyle>>
