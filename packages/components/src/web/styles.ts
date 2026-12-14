// The generic declarations every web view composes inline, shadcn-style: spread first into an element's one style, then its own properties.
import type {Html} from 'effect/ui/html'

// Hidden from sight but read by assistive technology.
export const visuallyHidden = {
	clipPath: 'inset(50%)',
	height: '1px',
	overflow: 'hidden',
	position: 'absolute',
	whiteSpace: 'nowrap',
	width: '1px'
} as const satisfies Html.Style

// One line that ellipsises when it runs out of room.
export const truncate = {
	overflow: 'hidden',
	textOverflow: 'ellipsis',
	whiteSpace: 'nowrap'
} as const satisfies Html.Style

// Covers its positioned parent.
export const fill = {inset: '0', position: 'absolute'} as const satisfies Html.Style

// Lays its children in a centred row.
export const row = {alignItems: 'center', display: 'flex'} as const satisfies Html.Style

// Lays its children in a centred row inside a line of text.
export const inlineRow = {alignItems: 'center', display: 'inline-flex'} as const satisfies Html.Style

// Stacks its children vertically.
export const stack = {display: 'flex', flexDirection: 'column'} as const satisfies Html.Style

// Places its children on a grid.
export const grid = {display: 'grid'} as const satisfies Html.Style

// Lets a flex or grid child shrink below its content.
export const shrinks = {minWidth: '0'} as const satisfies Html.Style

// Keeps its size in a flex row.
export const rigid = {flex: 'none'} as const satisfies Html.Style

// Aligns figures in columns.
export const tabular = {fontVariantNumeric: 'tabular-nums'} as const satisfies Html.Style

// Sets code and identifiers in the monospace face.
export const mono = {fontFamily: 'var(--font-mono)'} as const satisfies Html.Style

// A long URL or identifier would otherwise overflow its column.
export const breaks = {overflowWrap: 'anywhere'} as const satisfies Html.Style

// A row of chips or facts takes as many lines as it needs.
export const wraps = {flexWrap: 'wrap'} as const satisfies Html.Style

// Secondary text.
export const muted = {color: 'var(--lyra-muted)'} as const satisfies Html.Style

// Lets the pointer through.
export const passive = {pointerEvents: 'none'} as const satisfies Html.Style

// Anchors absolutely positioned children.
export const positioned = {position: 'relative'} as const satisfies Html.Style

// Clips what overflows it.
export const clipped = {overflow: 'hidden'} as const satisfies Html.Style

// Lets its children query its inline size.
export const container = {containerType: 'inline-size'} as const satisfies Html.Style

// A subgrid row of its parent's columns.
export const subgrid = {...grid, gridColumn: '1 / -1', gridTemplateColumns: 'subgrid'} as const satisfies Html.Style

// A short note under a form or table.
export const caption = {...muted, fontSize: '13px'} as const satisfies Html.Style

// A pane's empty, failed or waiting message, centred in its place.
export const statusMessage = {
	...row,
	...muted,
	flexDirection: 'column',
	fontFamily: 'var(--font-mono)',
	fontSize: '12px',
	gap: '12px',
	justifyContent: 'center',
	textAlign: 'center'
} as const satisfies Html.Style

// A sheet's fields stacked over its actions.
export const form = {flexDirection: 'column', gap: '12px', minHeight: '0'} as const satisfies Html.Style

// A workspace summary's figures over its chart.
export const summaryPlot = {paddingBlock: '18px 26px'} as const satisfies Html.Style
