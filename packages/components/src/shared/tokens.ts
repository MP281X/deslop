import {Schema} from 'effect'

// The colour roles. The web and its MCP Apps read them from `tokens.css`; the iPhone keeps its own palette below. The size, weight, radius and spacing scale is the one `deslop-lint` enforces, in tools/lint/src/lib/design-scale.ts.

export type Scheme = typeof Scheme.Type
export const Scheme = Schema.Literals(['light', 'dark'])

export type Tone = typeof Tone.Type
export const Tone = Schema.Literals(['healthy', 'warning', 'error', 'progress'])

// Each app's own colour, light and dark: active controls, progress, wall graphs, squares, share bars, pixel figures and widgets take it. Never blue or purple.
export const APP_TINTS = {
	deploy: {dark: '#8fd694', light: '#1f7334'},
	gateway: {dark: '#ff86a8', light: '#b82e5c'},
	opm: {dark: '#ffd21f', light: '#6d6b00'},
	scope: {dark: '#6fe3e0', light: '#0f7673'},
	stash: {dark: '#efe6d3', light: '#665b48'},
	trips: {dark: '#ff9a5c', light: '#a84810'}
} as const satisfies Record<string, Record<Scheme, string>>

// The iPhone's grouped list, as iOS draws it, under the same names where the role is the same.
export const iphonePalettes = {
	dark: {canvas: '#000000', ink: '#ffffff', ink2: '#b0b0b7'},
	light: {canvas: '#f2f2f7', ink: '#000000', ink2: '#545459'}
} as const satisfies Record<Scheme, Record<string, string>>

export type Space = typeof Space.Type
export const Space = Schema.Literals([0, 4, 8, 12, 16, 24, 32])
