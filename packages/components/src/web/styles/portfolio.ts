import type {Html} from 'effect/ui/html'

import {passive, row, truncate, wraps} from '#src/web/styles/primitives.ts'

export const portfolioColumn = {
	'--edge-gap': '1.5rem',
	'--visitor-bar': 'calc(2.5rem + 1px)',
	alignItems: 'center',
	zIndex: '10'
} satisfies Html.Style

export const portfolioRole = {color: 'var(--primary)'} satisfies Html.Style

export const portfolioProject = {flexDirection: 'column'} satisfies Html.Style

export const portfolioCount = {
	color: 'var(--foreground)',
	fontFamily: 'var(--font-mono)',
	fontVariantNumeric: 'tabular-nums'
} satisfies Html.Style

export const portfolioEducation = {
	...wraps,
	alignItems: 'baseline',
	gap: '0.25rem 1rem',
	justifyContent: 'space-between'
} satisfies Html.Style

export const portfolioLanguages = {...wraps, gap: '0.25rem 1.5rem'} satisfies Html.Style

export const portfolioContact = {...row, gap: '0.5rem', height: '1.75rem'} satisfies Html.Style

export const portfolioPresence = {...row, gap: '0.5rem'} satisfies Html.Style

export const portfolioDot = {
	background: 'var(--identity-color, color-mix(in oklab, var(--muted-foreground) 50%, transparent))',
	borderRadius: '50%',
	height: '0.375rem',
	width: '0.375rem'
} satisfies Html.Style

export const portfolioConnecting = {...truncate} satisfies Html.Style

export const portfolioLegal = {whiteSpace: 'nowrap'} satisfies Html.Style

export const portfolioCursor = {
	...passive,
	alignItems: 'center',
	gap: '0.25rem',
	left: '0',
	top: '0'
} satisfies Html.Style

export const portfolioGrid = {...passive, height: '100%', isolation: 'isolate', width: '100%'} satisfies Html.Style
