import type {Html} from 'effect/ui/html'

import {colors} from '#src/shared/styles.ts'
import {
	breaks,
	clipped,
	container,
	fill,
	grid,
	mono,
	muted,
	passive,
	positioned,
	rigid,
	row,
	shrinks,
	stack,
	visuallyHidden,
	wraps
} from '#src/web/styles/primitives.ts'

export const splitNotice = {
	...row,
	borderBlockEnd: '1px solid var(--lyra-border)',
	color: colors.warning,
	padding: '6px 14px'
} satisfies Html.Style

export const splitColumn = {...stack, ...shrinks, minHeight: '0'} satisfies Html.Style

export const splitHead = {...container} satisfies Html.Style

export const splitSubtitle = {
	...shrinks,
	...muted,
	flex: '1 1 0',
	fontSize: '13px',
	textOverflow: 'ellipsis'
} satisfies Html.Style

export const splitControls = {...row, ...rigid, marginInlineStart: 'auto'} satisfies Html.Style

export const splitContent = {
	flex: '1',
	minHeight: '0',
	overflowY: 'auto',
	overscrollBehaviorY: 'contain'
} satisfies Html.Style

// Bones stand at the height of the rows they hold the place of, so what replaces them lands where they stood. They wait 300 ms before showing, so a fast answer never flashes them.
export const splitBones = {
	...stack,
	minHeight: '0',
	overflowY: 'auto',
	overscrollBehaviorY: 'contain'
} satisfies Html.Style

export const splitBoneRows = {...stack, animation: '1ms linear 300ms backwards split-wait'} satisfies Html.Style

export const splitBone = {
	...row,
	borderBlockEnd: '1px solid var(--lyra-border-subtle)',
	boxSizing: 'border-box',
	minHeight: '37px',
	paddingInline: '14px'
} satisfies Html.Style

// Read by a screen reader, never drawn.
export const splitHidden = {...visuallyHidden} satisfies Html.Style

export const splitState = {
	...row,
	...muted,
	flexDirection: 'column',
	fontFamily: 'var(--font-mono)',
	fontSize: '12px',
	gap: '12px',
	justifyContent: 'center',
	textAlign: 'center'
} satisfies Html.Style

export const splitList = {display: 'flex', paddingBlockEnd: '20px'} satisfies Html.Style

export const splitKpis = {
	...grid,
	...clipped,
	borderBlockEnd: '1px solid var(--lyra-border)',
	gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 116px), 1fr))'
} satisfies Html.Style

export const splitKpi = {
	...stack,
	borderBlockEnd: '1px solid var(--lyra-border-subtle)',
	borderInlineEnd: '1px solid var(--lyra-border-subtle)',
	gap: '3px',
	marginBlockEnd: '-1px',
	marginInlineEnd: '-1px',
	padding: '10px 14px'
} satisfies Html.Style

export const splitBadge = {
	background: 'color-mix(in oklch, var(--badge-tone, var(--lyra-muted)) 10%, transparent)',
	border: '1px solid color-mix(in oklch, var(--badge-tone, var(--lyra-border)) 45%, var(--lyra-border))',
	color: 'var(--badge-tone, var(--lyra-muted))',
	display: 'inline-flex',
	fontSize: '13px',
	fontWeight: '600',
	lineHeight: '1.35',
	padding: '2px 6px'
} satisfies Html.Style

// Trips Lyra boarding-pass hero: display IATA route over a hairline metadata strip.
export const splitPass = {...stack, borderBlockEnd: '1px solid var(--lyra-border)'} satisfies Html.Style

export const splitPassHead = {
	...row,
	borderBlockEnd: '1px solid var(--lyra-border-subtle)',
	gap: '8px',
	justifyContent: 'space-between',
	padding: '10px 14px'
} satisfies Html.Style

export const splitPassCarrier = {...muted, fontSize: '15px', fontWeight: '600'} satisfies Html.Style

export const splitPassRoute = {
	...grid,
	alignItems: 'center',
	gap: '12px',
	gridTemplateColumns: 'minmax(0, auto) minmax(44px, 1fr) minmax(0, auto)',
	padding: '14px'
} satisfies Html.Style

export const splitPassEnd = {...stack, gap: '2px'} satisfies Html.Style

export const splitPassCode = {...breaks, maxWidth: '100%'} satisfies Html.Style

export const splitPassCity = {...breaks, ...muted, fontSize: '13px', maxWidth: '100%'} satisfies Html.Style

export const splitPassTime = {
	fontSize: '15px',
	fontVariantNumeric: 'tabular-nums',
	fontWeight: '500'
} satisfies Html.Style

export const splitPassMid = {...row, color: 'var(--split-hue, var(--lyra-muted))', gap: '10px'} satisfies Html.Style

export const splitPassStrip = {
	...grid,
	...clipped,
	borderBlockStart: '1px solid var(--lyra-border-subtle)',
	gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 96px), 1fr))'
} satisfies Html.Style

export const splitChartCaption = {...muted, display: 'block', fontSize: '13px', marginTop: '8px'} satisfies Html.Style

export const splitTotal = {
	...wraps,
	alignItems: 'baseline',
	display: 'flex',
	gap: '6px',
	margin: '0 0 10px'
} satisfies Html.Style

export const splitSheet = {
	boxShadow: '0 12px 36px rgb(0 0 0 / 28%)',
	boxSizing: 'border-box',
	maxHeight: 'calc(100dvh - 32px)',
	width: 'min(calc(100% - 32px), 480px)'
} satisfies Html.Style

export const splitSheetActions = {
	borderBlockStart: '1px solid var(--lyra-border-subtle)',
	gap: '6px',
	justifyContent: 'flex-end',
	paddingBlockStart: '10px'
} satisfies Html.Style

export const splitCaption = {...muted, fontSize: '13px'} satisfies Html.Style

export const splitForm = {flexDirection: 'column', gap: '12px', minHeight: '0'} satisfies Html.Style

export const splitField = {...row, gap: '8px'} satisfies Html.Style

export const splitReader = {
	...clipped,
	background: 'var(--lyra-canvas)',
	color: 'var(--lyra-ink)',
	flexDirection: 'column',
	fontFamily: 'var(--font-sans)',
	fontSize: '13px',
	lineHeight: '19px'
} satisfies Html.Style

export const splitReaderLine = {
	...muted,
	...clipped,
	fontFamily: 'var(--font-mono)',
	fontSize: '12px',
	fontVariantNumeric: 'tabular-nums',
	textOverflow: 'ellipsis'
} satisfies Html.Style

export const splitPage = {
	...positioned,
	...clipped,
	minHeight: '0',
	touchAction: 'none',
	userSelect: 'none'
} satisfies Html.Style

export const splitPageWait = {
	background: 'var(--lyra-border)',
	height: '100%',
	opacity: '0.4',
	width: 'min(100%, 70dvh)'
} satisfies Html.Style

export const splitPageStatus = {...mono, ...muted, margin: '0', textAlign: 'center'} satisfies Html.Style

export const splitStrip = {
	inset: '0',
	overflowX: 'auto',
	overscrollBehaviorX: 'contain',
	scrollbarWidth: 'none',
	touchAction: 'pan-x'
} satisfies Html.Style

export const splitPaper = {
	...fill,
	...grid,
	...passive,
	columnGap: 'var(--reader-seam)',
	gridTemplateColumns: 'var(--spread-columns, minmax(0, 1fr) minmax(0, 1fr))',
	gridTemplateRows: 'minmax(0, 1fr)',
	justifyContent: 'center'
} satisfies Html.Style

export const splitLeaf = {minHeight: '0', placeItems: 'center'} satisfies Html.Style
