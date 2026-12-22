import {Schema} from 'effect'

import type {Brand} from './marks.ts'

// The colour roles. The web and its MCP Apps read them from `tokens.css`; the iPhone keeps its own palette below. The size, weight, radius and spacing scale is the one `deslop-lint` enforces, in tools/lint/src/lib/design-scale.ts.

export type Scheme = typeof Scheme.Type
export const Scheme = Schema.Literals(['light', 'dark'])

export type Tone = typeof Tone.Type
export const Tone = Schema.Literals(['healthy', 'warning', 'error', 'progress', 'inactive', 'new', 'scheduled'])

export type MeterTone = typeof MeterTone.Type
export const MeterTone = Schema.Literals([...Tone.literals, 'ink'])

// On the web, a value or meter can also take the app's own tint (`--accent`) where it marks what to pick up or what is new to the app, such as reading progress and a new chapter.
export type TextTone = typeof TextTone.Type
export const TextTone = Schema.Literals([...Tone.literals, 'accent'])

export type WebMeterTone = typeof WebMeterTone.Type
export const WebMeterTone = Schema.Literals([...MeterTone.literals, 'accent'])

// Every state has its own tone beside the five shared ones: scheduled work is teal, and new work takes the text colour as a filled mark.
export type State = typeof State.Type
export const State = Schema.Literals(['healthy', 'warning', 'error', 'progress', 'inactive', 'new', 'scheduled'])

// The web's colour roles, each a variable `tokens.css` defines for light and dark: surfaces, the ink and its text and fill steps, and one hue per state.
export type Role = typeof Role.Type
export const Role = Schema.Literals([
	'canvas',
	'panel',
	'raised',
	'ink',
	'fg',
	'muted',
	'faint',
	'fill',
	'press',
	'line',
	'selected',
	'scrim',
	'healthy',
	'warning',
	'error',
	'progress',
	'quiet',
	'new',
	'scheduled',
	'inactive'
])

// Each app's one muted, earthy tint, light and dark: only the control that is active, such as the section shown, and nothing else takes it. Never blue or purple.
export const APP_TINTS = {
	deploy: {dark: '#c49a7a', light: '#7f4a2c'},
	gateway: {dark: '#b8a88f', light: '#625238'},
	opm: {dark: '#c2a06a', light: '#6f5220'},
	scope: {dark: '#b9ad6b', light: '#5c5418'},
	stash: {dark: '#9fae84', light: '#4b5a32'},
	trips: {dark: '#8fb39b', light: '#3c6a4d'}
} as const satisfies Record<string, Record<Scheme, string>>

// The iPhone's grouped list, as iOS draws it, under the same names where the role is the same.
export const iphonePalettes = {
	dark: {
		canvas: '#000000',
		error: '#ff827a',
		group: '#1c1c1e',
		hairline: '#38383b',
		healthy: '#30d158',
		highlight: '#ffda44',
		inactive: '#b0b0b7',
		ink: '#ffffff',
		ink2: '#b0b0b7',
		ink3: '#5a5a5e',
		new: '#ffffff',
		progress: '#ffffff',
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
		highlight: '#ffda44',
		inactive: '#555559',
		ink: '#000000',
		ink2: '#545459',
		ink3: '#c4c4c7',
		new: '#000000',
		progress: '#000000',
		scheduled: '#005f5f',
		tile: '#e5e5ea',
		warning: '#a62a00'
	}
} as const satisfies Record<Scheme, Record<string, string>>

// A 28 pt mark leads an iPhone row, as in Settings; its symbol is 18 pt, a letter 15 pt, and an app's pixel icon keeps its own 16.
export const IPHONE_MARK = {letter: 15, radius: 7, size: 28, symbol: 18} as const

// The web's references to the variables `tokens.css` sets, named for their roles, such as `var(--muted)`.
export const colors = {
	canvas: 'var(--canvas)',
	error: 'var(--error)',
	faint: 'var(--faint)',
	fg: 'var(--fg)',
	fill: 'var(--fill)',
	healthy: 'var(--healthy)',
	inactive: 'var(--inactive)',
	ink: 'var(--ink)',
	line: 'var(--line)',
	muted: 'var(--muted)',
	new: 'var(--new)',
	panel: 'var(--panel)',
	press: 'var(--press)',
	progress: 'var(--progress)',
	quiet: 'var(--quiet)',
	raised: 'var(--raised)',
	scheduled: 'var(--scheduled)',
	scrim: 'var(--scrim)',
	selected: 'var(--selected)',
	warning: 'var(--warning)'
} as const satisfies Record<Role, `var(--${Role})`>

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

// The iPhone's resource histories: CPU in the text colour, memory in grey, so neither reads as a state.
export const resourceInks = {
	dark: {cpu: '#ffffff', memory: '#b0b0b7'},
	light: {cpu: '#000000', memory: '#545459'}
} as const
