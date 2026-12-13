import type {Html} from 'effect/ui/html'

import {colors} from '#src/shared/styles.ts'
import {breaks, fill, row, wraps} from '#src/web/styles/primitives.ts'

// A chart's scrubber is a native range laid over its plot: it takes the pointer and the arrow keys, and the plot draws the sample it holds.
export const designScrub = {
	...fill,
	appearance: 'none',
	background: 'transparent',
	blockSize: '100%',
	cursor: 'crosshair',
	inlineSize: '100%',
	margin: '0',
	opacity: '0',
	touchAction: 'pan-y',
	zIndex: '2'
} satisfies Html.Style

export const designPaneTitle = {...row, ...breaks, gap: '12px'} satisfies Html.Style

export const designWorkspaceTitle = {fontSize: '14px', lineHeight: '20px', margin: '0'} satisfies Html.Style

export const designDock = {
	...wraps,
	alignItems: 'center',
	borderBottom: '1px solid var(--design-rule)',
	gap: '6px',
	order: '-1',
	padding: '6px 12px'
} satisfies Html.Style

export const designListDock = {containerName: 'design-dock', containerType: 'inline-size'} satisfies Html.Style

export const designToolbar = {...wraps} satisfies Html.Style

export const designMenu = {
	background: colors.surface,
	border: '1px solid var(--design-rule)',
	borderRadius: '0',
	boxShadow: '0 6px 22px #0003',
	boxSizing: 'border-box',
	color: colors.ink,
	font: 'inherit',
	inlineSize: 'max-content',
	inset: 'auto',
	margin: '6px 0',
	maxBlockSize: 'calc(100dvh - 24px)',
	maxInlineSize: 'calc(100dvw - 24px)',
	overflowY: 'auto',
	overscrollBehaviorY: 'contain',
	padding: '4px',
	positionArea: 'block-end span-inline-start',
	positionTryFallbacks: 'flip-block, flip-inline, flip-block flip-inline'
} satisfies Html.Style

export const designMenuItem = {minHeight: '44px'} satisfies Html.Style

export const designWorkspaceBar = {boxSizing: 'border-box', minHeight: '44px'} satisfies Html.Style
