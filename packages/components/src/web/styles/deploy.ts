import type {Html} from 'effect/ui/html'

import {grid, row, tabular, visuallyHidden} from '#src/web/styles/primitives.ts'

export const deployHidden = {...visuallyHidden} satisfies Html.Style

export const deployBoard = {...tabular, container: 'deploy / inline-size'} satisfies Html.Style

export const deployTotals = {...grid, paddingBlock: '14px 18px'} satisfies Html.Style

export const deployCpu = {paddingBlock: '2px 8px'} satisfies Html.Style

export const deployMeters = {padding: '0'} satisfies Html.Style

export const deployMetersContent = {padding: '10px var(--gutter) 8px'} satisfies Html.Style

// * A section's title over its column names, then one row per service, the numbers right-aligned under them. * Narrow: name, CPU and RAM, with a failure or warning under the name. From 560px: a State column and a chevron. From 860px: memory over the range.
export const deployTable = {marginTop: '14px'} satisfies Html.Style

export const deployHead = {borderBottom: '1px solid var(--lyra-border)', minHeight: '38px'} satisfies Html.Style

export const deployRow = {border: '0'} satisfies Html.Style

export const deployRowContent = {
	boxSizing: 'border-box',
	minHeight: '48px',
	padding: '7px var(--gutter)'
} satisfies Html.Style

export const deployName = {...row, gap: '12px'} satisfies Html.Style

export const deployValue = {
	color: 'var(--lyra-ink)',
	fontSize: '15px',
	letterSpacing: '-0.02em',
	textAlign: 'end',
	whiteSpace: 'nowrap'
} satisfies Html.Style

export const deployState = {letterSpacing: '-0.01em', whiteSpace: 'nowrap'} satisfies Html.Style

export const deployTrend = {alignItems: 'flex-end', gap: '1px'} satisfies Html.Style

export const deployProcesses = {paddingInlineStart: '12px'} satisfies Html.Style
