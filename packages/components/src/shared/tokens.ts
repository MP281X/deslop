import {Array, Record, Schema, Tuple} from 'effect'

import type {Brand} from './marks.ts'

// The one design token set's colours. The web, the iPhone and the MCP Apps draw from these roles. The size, weight, radius and spacing scale is the one `deslop-lint` enforces, in tools/lint/src/lib/design-scale.ts.

export type Scheme = typeof Scheme.Type
export const Scheme = Schema.Literals(['light', 'dark'])

export type Tone = typeof Tone.Type
export const Tone = Schema.Literals(['healthy', 'warning', 'error', 'progress', 'inactive', 'new', 'scheduled'])

export type MeterTone = typeof MeterTone.Type
export const MeterTone = Schema.Literals([...Tone.literals, 'ink'])

// Every state has its own tone: new work is blue, scheduled work teal, beside the five shared tones.
export type State = typeof State.Type
export const State = Schema.Literals(['healthy', 'warning', 'error', 'progress', 'inactive', 'new', 'scheduled'])

export type Role = typeof Role.Type
export const Role = Schema.Literals([
	'canvas',
	'edge',
	'error',
	'group',
	'hairline',
	'healthy',
	'hover',
	'inactive',
	'ink',
	'ink2',
	'ink3',
	'mark',
	'new',
	'overlay',
	'pressed',
	'progress',
	'scheduled',
	'scrim',
	'selected',
	'tile',
	'track',
	'warning'
])

// The web's surfaces and inks. One canvas carries the sidebar, list and detail; only an overlay is elevated. Every state has one tone.
export const webPalettes = {
	dark: {
		canvas: '#0b0b0d',
		// A control's edge: at least 3:1 against every surface so a control's boundary is visible.
		edge: 'rgba(255,255,255,.4)',
		error: '#ff736b',
		group: '#1c1c1e',
		hairline: 'rgba(255,255,255,.08)',
		healthy: '#3ecf8e',
		hover: 'rgba(255,255,255,.03)',
		inactive: '#9999a3',
		ink: '#ededef',
		ink2: '#b4b4bc',
		ink3: '#9999a3',
		// The strike through an unavailable option or a disabled edge. Never text.
		mark: '#4b4b52',
		new: '#68afff',
		overlay: '#17171a',
		pressed: 'rgba(255,255,255,.1)',
		progress: '#5b9dff',
		scheduled: '#66e0d5',
		scrim: 'rgba(0,0,0,.5)',
		selected: 'rgba(255,255,255,.06)',
		tile: '#1e1e22',
		track: 'rgba(255,255,255,.09)',
		warning: '#f5ae39'
	},
	light: {
		canvas: '#ffffff',
		// A control's edge: at least 3:1 against every surface so a control's boundary is visible.
		edge: 'rgba(0,0,0,.5)',
		error: '#b40012',
		group: '#f2f2f7',
		hairline: 'rgba(0,0,0,.08)',
		healthy: '#146c44',
		hover: 'rgba(0,0,0,.03)',
		inactive: '#606068',
		ink: '#17171a',
		ink2: '#4b4b52',
		ink3: '#606068',
		mark: '#c4c4cc',
		new: '#1558b6',
		overlay: '#ffffff',
		pressed: 'rgba(0,0,0,.08)',
		progress: '#1558b6',
		scheduled: '#005f5f',
		scrim: 'rgba(0,0,0,.5)',
		selected: 'rgba(0,0,0,.05)',
		tile: '#f1f1f3',
		track: 'rgba(0,0,0,.09)',
		warning: '#864e00'
	}
} as const satisfies Record<Scheme, Record<Role, string>>

// The iPhone's grouped list, as iOS draws it, under the same names where the role is the same.
export const iphonePalettes = {
	dark: {
		canvas: '#000000',
		error: '#ff827a',
		group: '#1c1c1e',
		hairline: '#38383b',
		healthy: '#30d158',
		inactive: '#b0b0b7',
		ink: '#ffffff',
		ink2: '#b0b0b7',
		ink3: '#5a5a5e',
		new: '#56aaff',
		progress: '#56aaff',
		scheduled: '#66e0d5',
		tile: '#2c2c2e',
		warning: '#ff9f0a'
	},
	light: {
		canvas: '#f2f2f7',
		error: '#b40012',
		group: '#ffffff',
		hairline: '#c6c6c8',
		healthy: '#19652e',
		inactive: '#555559',
		ink: '#000000',
		ink2: '#545459',
		ink3: '#c4c4c7',
		new: '#0040dd',
		progress: '#0040dd',
		scheduled: '#005f5f',
		tile: '#e5e5ea',
		warning: '#a62a00'
	}
} as const satisfies Record<Scheme, Record<string, string>>

// A 28 pt mark leads an iPhone row, as in Settings; its symbol is 18 pt, a letter 15 pt, and an app's pixel icon keeps its own 16.
export const IPHONE_MARK = {letter: 15, radius: 7, size: 28, symbol: 18} as const

// The web's references to the variables `designVariables` sets, named for their roles, such as `var(--ink2)`.
export const colors = Record.map(webPalettes.dark, (_value, role) => `var(--${role})` as const)

export function designVariables(scheme: Scheme) {
	return Array.map(Record.toEntries(webPalettes[scheme]), entry => Tuple.make(`--${entry[0]}` as const, entry[1]))
}

// The providers with a colour of their own.
export type InkedBrand = typeof InkedBrand.Type
export const InkedBrand = Schema.Literals(['anthropic', 'claude', 'openai', 'opencode'])

// A provider's own colour for its share of a quantity, such as spend: Anthropic's and Claude's clay, OpenAI's and OpenCode's ink.
export const brandInks = {
	anthropic: {dark: '#d97757', light: '#d97757'},
	claude: {dark: '#d97757', light: '#d97757'},
	openai: {dark: '#f4f4f5', light: '#0b0b0d'},
	opencode: {dark: '#f4f4f5', light: '#0b0b0d'}
} as const satisfies Record<InkedBrand & Brand, Record<Scheme, string>>

// The web's colour for a provider, which follows the page's scheme.
export function brandInk(brand: InkedBrand) {
	return `light-dark(${brandInks[brand].light}, ${brandInks[brand].dark})` as const
}

// Corresponding workload traces keep the same hue in both schemes.
export function workloadInk(index: number) {
	const hues = [250, 220, 170, 300, 55, 340]
	const hue = hues[index % hues.length]
	return `light-dark(oklch(48% 0.1 ${hue}), oklch(82% 0.09 ${hue}))`
}
