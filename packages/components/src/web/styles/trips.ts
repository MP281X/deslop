import type {Html} from 'effect/ui/html'

import {
	breaks,
	container,
	grid,
	inlineRow,
	muted,
	row,
	stack,
	visuallyHidden,
	wraps
} from '#src/web/styles/primitives.ts'

export const tripsBoard = {...grid, paddingBlock: '14px 36px'} satisfies Html.Style

export const tripsHidden = {...visuallyHidden} satisfies Html.Style

export const tripsAlert = {
	...inlineRow,
	...breaks,
	fontSize: '0.875rem',
	fontWeight: '590',
	gap: '4px',
	letterSpacing: '-0.01em',
	verticalAlign: 'middle'
} satisfies Html.Style

export const tripsMain = {...container} satisfies Html.Style

export const tripsBy = {...wraps} satisfies Html.Style

export const tripsRoute = {...grid} satisfies Html.Style

export const tripsEnd = {...stack, ...breaks, gap: '6px'} satisfies Html.Style

export const tripsTime = {
	...row,
	...wraps,
	fontSize: 'clamp(19px, 4cqw, 26px)',
	fontWeight: '550',
	gap: '6px'
} satisfies Html.Style

export const tripsTrack = {alignContent: 'start', justifyItems: 'center'} satisfies Html.Style

export const tripsIssue = {margin: '12px 0 0'} satisfies Html.Style

export const tripsFacts = {
	...wraps,
	borderTop: '1px solid var(--lyra-border)',
	display: 'flex',
	gap: '16px',
	justifyContent: 'space-between',
	margin: '24px 0 0',
	paddingTop: '18px'
} satisfies Html.Style

export const tripsActions = {...wraps, gap: '10px', marginTop: '24px'} satisfies Html.Style

export const tripsTransfer = {
	...row,
	fontSize: '0.8125rem',
	fontWeight: '590',
	gap: '7px',
	margin: '14px 0 6px'
} satisfies Html.Style

export const tripsLeg = {borderRadius: '6px', minHeight: '66px', paddingBlock: '8px'} satisfies Html.Style

export const tripsClock = {fontWeight: '560', whiteSpace: 'nowrap'} satisfies Html.Style

export const tripsMode = {display: 'flex'} satisfies Html.Style

export const tripsWhat = {...stack, alignItems: 'start', gap: '4px'} satisfies Html.Style

export const tripsName = {fontWeight: '560'} satisfies Html.Style

export const tripsDetail = {
	...muted,
	fontSize: '0.8125rem',
	fontWeight: '450',
	letterSpacing: '-0.01em'
} satisfies Html.Style
