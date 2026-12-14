import type {Html} from 'effect/ui/html'

import {colors} from '#src/shared/styles.ts'
import {breaks, clipped, grid, inlineRow, muted, passive, positioned, row, wraps} from '#src/web/styles/primitives.ts'

export const stashPhoto = {
	borderRadius: '8px',
	color: 'var(--lyra-ink)',
	justifyContent: 'center',
	width: '44px'
} satisfies Html.Style

export const stashLibrary = {
	...grid,
	fontFamily: 'var(--font-sans)',
	justifyContent: 'center',
	paddingBottom: '32px'
} satisfies Html.Style

export const stashEmpty = {
	...muted,
	font: '450 16px/1.4 var(--font-sans)',
	maxWidth: 'var(--stash-measure)',
	textAlign: 'center'
} satisfies Html.Style

export const stashEntry = {
	...grid,
	...breaks,
	...positioned,
	alignItems: 'start',
	containIntrinsicBlockSize: 'auto 120px',
	contentVisibility: 'auto'
} satisfies Html.Style

export const stashSource = {
	...inlineRow,
	...positioned,
	font: '450 13px/1.35 var(--font-sans)',
	gap: '6px',
	zIndex: '1'
} satisfies Html.Style

export const stashTitle = {letterSpacing: '-0.02em'} satisfies Html.Style

export const stashImage = {...passive, ...clipped, placeItems: 'center'} satisfies Html.Style

export const stashCitation = {...breaks, gap: '8px', minHeight: '44px'} satisfies Html.Style

export const stashProgress = {...row, ...positioned, zIndex: '1'} satisfies Html.Style

export const stashReader = {
	...breaks,
	maxWidth: 'var(--stash-measure)',
	padding: '24px clamp(14px, 4cqw, 32px) 40px'
} satisfies Html.Style

export const stashTags = {...wraps, gap: '8px'} satisfies Html.Style

export const stashKept = {
	...row,
	color: 'var(--accent, var(--lyra-ink))',
	font: '500 13px/1.3 var(--font-sans)',
	gap: '6px'
} satisfies Html.Style

export const stashRemove = {
	...grid,
	border: '0',
	height: '44px',
	placeItems: 'center',
	width: '44px'
} satisfies Html.Style

export const stashFailed = {color: colors.error} satisfies Html.Style

export const stashDelete = {...breaks} satisfies Html.Style
