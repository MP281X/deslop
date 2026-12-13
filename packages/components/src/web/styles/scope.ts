import type {Html} from 'effect/ui/html'

import {grid, inlineRow, muted, tabular, visuallyHidden} from '#src/web/styles/primitives.ts'

// Scope's dashboard: the runs beside their chart, then one table of operations with a logo column and aligned Runs and p95 columns, and log entries behind their level's mark.
export const scopeHidden = {...visuallyHidden} satisfies Html.Style

// Failed runs beside what failed: the octagon and the count.
export const scopeFailed = {
	...inlineRow,
	color: 'var(--hot)',
	fontSize: '13px',
	fontVariantNumeric: 'tabular-nums',
	fontWeight: '560',
	gap: '4px',
	verticalAlign: 'middle',
	whiteSpace: 'nowrap'
} satisfies Html.Style

export const scopeSearch = {...muted} satisfies Html.Style

// One grid for the head and every row, so the logos, names, Runs and p95 columns align at any type size.
export const scopeOps = {
	...grid,
	...tabular,
	columnGap: 'clamp(6px, 2cqw, 12px)',
	gridTemplateColumns:
		'28px minmax(0, 1fr) minmax(min(12cqw, 64px), max-content) minmax(min(17cqw, 72px), max-content)',
	marginBlockStart: '12px'
} satisfies Html.Style

export const scopeOpsHead = {
	...grid,
	alignItems: 'baseline',
	minHeight: '44px',
	paddingBlock: '12px 4px'
} satisfies Html.Style

export const scopeOpsRows = {...grid, gridColumn: '1 / -1', gridTemplateColumns: 'subgrid'} satisfies Html.Style

export const scopeOp = {...grid, gridColumn: '1 / -1', gridTemplateColumns: 'subgrid'} satisfies Html.Style

export const scopeOpLink = {
	gridColumn: '1 / -1',
	gridTemplateColumns: 'subgrid',
	minHeight: '52px',
	textDecoration: 'none'
} satisfies Html.Style

export const scopeNum = {
	font: '450 15px/1.2 var(--font-sans)',
	textAlign: 'end',
	whiteSpace: 'nowrap'
} satisfies Html.Style

export const scopeLevel = {...inlineRow, justifyContent: 'center', width: '24px'} satisfies Html.Style

export const scopeChartBone = {height: '52px'} satisfies Html.Style
