import {Schema} from 'effect'

// The colour roles. The web and its MCP Apps read them from `tokens.css`; the iPhone keeps its own palette below. The size, weight, radius and spacing scale is the one `deslop-lint` enforces, in tools/lint/src/lib/design-scale.ts.

export type Scheme = typeof Scheme.Type
export const Scheme = Schema.Literals(['light', 'dark'])

export type Tone = typeof Tone.Type
export const Tone = Schema.Literals(['healthy', 'warning', 'error', 'progress'])

// Each app's one muted, earthy tint, light and dark: only the control that is active, such as the section shown, and nothing else takes it. Never blue or purple.
export const APP_TINTS = {
	deploy: {dark: '#c49a7a', light: '#7f4a2c'},
	gateway: {dark: '#ee8aa2', light: '#b0476b'},
	opm: {dark: '#c2a06a', light: '#6f5220'},
	scope: {dark: '#9be4df', light: '#1f7f7c'},
	stash: {dark: '#e8c06e', light: '#8a6210'},
	trips: {dark: '#8fb39b', light: '#3c6a4d'}
} as const satisfies Record<string, Record<Scheme, string>>

// The iPhone's grouped list, as iOS draws it, under the same names where the role is the same.
export const iphonePalettes = {
	dark: {canvas: '#000000', ink: '#ffffff', ink2: '#b0b0b7'},
	light: {canvas: '#f2f2f7', ink: '#000000', ink2: '#545459'}
} as const satisfies Record<Scheme, Record<string, string>>
