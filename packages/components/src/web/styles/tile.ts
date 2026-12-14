import type {Html} from 'effect/ui/html'

import {colors} from '#src/shared/styles.ts'
import {inlineRow, positioned} from '#src/web/styles/primitives.ts'

export const designTile = {
	...positioned,
	alignItems: 'center',
	boxSizing: 'border-box',
	color: 'var(--tile-tint, var(--design-secondary))',
	justifyContent: 'center'
} satisfies Html.Style

export const designTileBadge = {
	...inlineRow,
	background: colors.surface,
	borderRadius: '4px',
	bottom: '-3px',
	height: '14px',
	justifyContent: 'center',
	position: 'absolute',
	right: '-3px',
	width: '14px'
} satisfies Html.Style
