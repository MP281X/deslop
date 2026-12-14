import type {Html} from 'effect/ui/html'

import {colors} from '#src/shared/styles.ts'
import {grid, positioned, row} from '#src/web/styles/primitives.ts'

export const designTimeRow = {
	...grid,
	alignItems: 'center',
	border: '0',
	gap: '3px var(--design-time-gap)',
	gridTemplateColumns: 'var(--design-time-columns)',
	minHeight: '32px',
	textAlign: 'start',
	width: '100%'
} satisfies Html.Style

export const designTimeScale = {
	...grid,
	alignItems: 'center',
	color: colors.secondary,
	font: '11.5px/1.5 var(--font-mono)',
	fontVariantNumeric: 'tabular-nums',
	gap: '3px var(--design-time-gap)',
	gridTemplateColumns: 'var(--design-time-columns)',
	textAlign: 'start',
	width: '100%'
} satisfies Html.Style

export const designTimeLabel = {...row, gap: '6px'} satisfies Html.Style

export const designTimeFigure = {
	color: colors.secondary,
	font: '11.5px/1.5 var(--font-mono)',
	fontVariantNumeric: 'tabular-nums',
	textAlign: 'end'
} satisfies Html.Style

export const designTimeHeading = {
	borderTop: '1px solid var(--design-rule)',
	color: colors.secondary,
	font: '11.5px/1.5 var(--font-mono)',
	fontVariantNumeric: 'tabular-nums',
	marginTop: '6px'
} satisfies Html.Style

export const designTimeTrack = {...positioned, height: '5px'} satisfies Html.Style

export const designTimeMark = {
	background: 'var(--design-time-app, var(--design-outline))',
	borderRadius: '0',
	height: '100%',
	insetInlineStart: 'var(--left)',
	position: 'absolute',
	width: 'var(--width)'
} satisfies Html.Style

export const designTimeTicks = {...grid, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))'} satisfies Html.Style

export const designTimeError = {color: colors.error, gridColumn: '1 / -1'} satisfies Html.Style

export const designTimeErrorIcon = {
	border: '1px solid currentColor',
	borderRadius: '50%',
	boxSizing: 'border-box',
	color: colors.error,
	display: 'inline-grid',
	font: 'bold 10px/1 var(--font-sans)',
	height: '13px',
	placeItems: 'center',
	width: '13px'
} satisfies Html.Style
