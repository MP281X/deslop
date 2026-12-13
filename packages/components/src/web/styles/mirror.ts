import type {Html} from 'effect/ui/html'

import {colors} from '#src/shared/styles.ts'
import {passive, positioned, stack} from '#src/web/styles/primitives.ts'

export const designMirror = {color: colors.secondary, font: '11px/14px var(--font-mono)'} satisfies Html.Style

export const designMirrorPlot = {...stack, ...positioned, gap: '0', gridColumn: '-2', gridRow: '1'} satisfies Html.Style

export const designMirrorTicks = {gridColumn: '-2', gridRow: '2', height: '22px'} satisfies Html.Style

export const designMirrorGrid = {...passive} satisfies Html.Style

export const designMirrorPicked = {
	...passive,
	background: 'color-mix(in srgb, var(--design-ink) 10%, transparent)',
	borderRadius: '0',
	insetBlock: '0',
	left: 'calc(var(--at) * 100%)',
	position: 'absolute',
	width: 'calc(var(--width) * 100%)'
} satisfies Html.Style
