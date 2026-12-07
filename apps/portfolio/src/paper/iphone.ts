import type {Native} from '@effect/ui-native'

import {Array} from 'effect'

import type {SFSymbol} from '@deslop/components/model'
import {documentSystem} from '@deslop/components/native/document'
import type {Modifier, RowAlignment} from '@deslop/components/native/host'
import type {Scheme} from '@deslop/components/styles'

import type {Message} from '#app'

// The web's colour tokens (styles.css), one set per appearance; a trailing alpha is the page's `/90`, `/70` and `/60` tints.
const PALETTES = {
	dark: {background: '#0d0c0c', border: '#262523', foreground: '#e3e1db', muted: '#a19e96', primary: '#fd7357'},
	light: {background: '#ffffff', border: '#e6e4de', foreground: '#0a0a0a', muted: '#64625d', primary: '#bd4630'}
} satisfies Record<Scheme, Record<string, string>>

export type Body = Exclude<Native.NoTextInput<Message>, readonly unknown[]>

export type Kit = {readonly scheme: Scheme; readonly wide: boolean}

export type Tone = keyof ReturnType<typeof inks>

function inks(scheme: Scheme) {
	const palette = PALETTES[scheme]
	return {
		background: palette.background,
		body: `${palette.foreground}e6`,
		border: palette.border,
		faint: `${palette.foreground}99`,
		foreground: palette.foreground,
		frost: `${palette.background}a8`,
		grid: `${palette.foreground}08`,
		hairline: `${palette.foreground}12`,
		muted: palette.muted,
		primary: palette.primary,
		soft: `${palette.foreground}b3`,
		strong: `${palette.foreground}bf`
	}
}

export function ink(kit: Kit, tone: Tone) {
	return inks(kit.scheme)[tone]
}

// One value for the phone widths, one from 640 px, where the web's `sm:` classes begin.
export function pick<A>(kit: Kit, compact: A, wide: A) {
	if (kit.wide) return wide
	return compact
}

// The web's type scale at its default size; text styles keep it following the reader's Dynamic Type.
function faces(kit: Kit) {
	return {
		body: {textStyle: 'subheadline'},
		date: {design: 'monospaced', textStyle: 'caption'},
		document: {textStyle: 'caption'},
		documentBold: {textStyle: 'caption', weight: 'semibold'},
		documentDate: {design: 'monospaced', textStyle: 'caption2'},
		documentLabel: {textStyle: 'caption2', weight: 'bold'},
		documentName: {textStyle: 'title2', weight: 'heavy'},
		documentNote: {textStyle: 'caption2'},
		documentSurname: {textStyle: 'title3', weight: 'medium'},
		heading: {textStyle: 'subheadline', weight: 'medium'},
		name: pick(kit, {textStyle: 'largeTitle', weight: 'semibold'}, {size: 48, weight: 'semibold'}),
		role: {textStyle: 'subheadline'},
		small: {textStyle: 'caption'},
		summary: {textStyle: 'callout'}
	}
}

export type Face = keyof ReturnType<typeof faces>

export function run(kit: Kit, value: string, face: Face, tone: Tone, ...more: readonly Modifier[]) {
	return documentSystem
		.Text<Message>()
		.prop('text', value)
		.prop('modifiers', [
			{$type: 'font', ...faces(kit)[face]},
			{$type: 'foregroundStyle', style: {color: ink(kit, tone), type: 'color'}},
			...more
		])
}

export type Part = readonly [value: string, face: Face, tone: Tone]

// Different faces on one wrapping line, as the web's inline spans.
export function runs(kit: Kit, ...parts: readonly Part[]) {
	return documentSystem
		.Text<Message>()
		.prop('text', '')
		.children(Array.map(parts, part => run(kit, ...part)))
}

export function symbol(kit: Kit, name: SFSymbol, tone: Tone = 'primary') {
	return documentSystem
		.Image<Message>()
		.prop('systemName', name)
		.prop('accessibilityElementsHidden', true)
		.prop('modifiers', [
			{$type: 'font', textStyle: 'subheadline'},
			{$type: 'foregroundStyle', style: {color: ink(kit, tone), type: 'color'}},
			{$type: 'frame', alignment: 'center', minWidth: 16}
		])
}

export function fill(kit: Kit, tone: Tone, ...frame: readonly Record<string, unknown>[]) {
	return documentSystem
		.Column<Message>()
		.prop('modifiers', [
			...Array.map(frame, size => ({$type: 'frame', ...size})),
			{$type: 'background', shape: 'rectangle', style: {color: ink(kit, tone), type: 'color'}}
		])
}

export function column(spacing: number, ...children: Body[]) {
	return documentSystem.Column<Message>().prop('alignment', 'leading').prop('spacing', spacing).children(children)
}

export function line(spacing: number, alignment: RowAlignment, ...children: Body[]) {
	return documentSystem.Stack<Message>().prop('alignment', alignment).prop('spacing', spacing).children(children)
}

// A tap that reads as a link to VoiceOver, the whole of its label a target, its words not selectable, which would take the tap; the app opens it, and shows a notice when the system cannot.
export function link(label: string, press: Message, ...content: Body[]) {
	return documentSystem
		.Button<Message>()
		.key(label)
		.prop('modifiers', [
			{$type: 'buttonStyle', style: 'plain'},
			{$type: 'accessibilityLabel', label},
			{$type: 'accessibilityAddTraits', traits: ['isLink']}
		])
		.on('buttonPress', press)
		.children(
			documentSystem
				.Column<Message>()
				.prop('alignment', 'leading')
				.prop('spacing', 0)
				.prop('modifiers', [
					{$type: 'contentShape', shape: 'rectangle'},
					{$type: 'textSelection', value: false}
				])
				.children(content)
		)
}

// The page's gutters and block gaps below and from 640 px; blocks stay within 48 rem.
export function gaps(kit: Kit) {
	return {block: pick(kit, 16, 24), edge: 24, gutter: pick(kit, 12, 24), inset: pick(kit, 16, 24)}
}

// A frosted square block: two thirds paper over the grid behind it, a hairline border, no rounding.
export function block(kit: Kit, vertical: number, ...children: Body[]) {
	return documentSystem
		.Column<Message>()
		.prop('alignment', 'leading')
		.prop('spacing', 0)
		.prop('modifiers', [
			{$type: 'padding', horizontal: gaps(kit).inset, vertical},
			{$type: 'frame', alignment: 'leading', maxWidth: 10_000},
			{$type: 'frame', maxWidth: 768},
			{$type: 'background', shape: 'rectangle', style: {color: ink(kit, 'frost'), type: 'color'}},
			{$type: 'border', content: {color: ink(kit, 'border'), type: 'color'}, width: 1},
			{$type: 'padding', horizontal: gaps(kit).gutter},
			{$type: 'frame', alignment: 'center', maxWidth: 10_000}
		])
		.children(children)
}

// A section's rows sit `py-3` apart.
export function row(spacing: number, ...children: Body[]) {
	return documentSystem
		.Column<Message>()
		.prop('alignment', 'leading')
		.prop('spacing', spacing)
		.prop('modifiers', [
			{$type: 'padding', vertical: 12},
			{$type: 'frame', alignment: 'leading', maxWidth: 10_000}
		])
		.children(children)
}

// The 26 px grid behind a page or a CV's header: one hairline per column and row, as faint as the web's.
export function grid(kit: Kit, columns: number, rows: number, tone: Tone) {
	return documentSystem
		.Overlay<Message>()
		.prop('alignment', 'topLeading')
		.prop('modifiers', [{$type: 'accessibilityHidden', hidden: true}, {$type: 'clipped'}])
		.children(
			documentSystem
				.Stack<Message>()
				.prop('spacing', 25)
				.prop('modifiers', [{$type: 'frame', alignment: 'leading', maxHeight: 10_000, maxWidth: 10_000}])
				.children(
					Array.makeBy(columns, index =>
						fill(kit, tone, {maxHeight: 10_000, maxWidth: 1, minWidth: 1}).key(`column-${index}`)
					)
				),
			documentSystem
				.Column<Message>()
				.prop('spacing', 25)
				.prop('modifiers', [{$type: 'frame', alignment: 'top', maxHeight: 10_000, maxWidth: 10_000}])
				.children(
					Array.makeBy(rows, index =>
						fill(kit, tone, {maxHeight: 1, maxWidth: 10_000, minHeight: 1}).key(`row-${index}`)
					)
				)
		)
}
