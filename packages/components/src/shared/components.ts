import type {Native} from '@effect/ui-native'

import {Array, Number, Option} from 'effect'
import type {DateTime, Duration, Record} from 'effect'

import type {ReadingOptions, StackedOptions} from '#src/shared/chart.ts'
import type {
	ButtonOptions,
	FactsOptions,
	Figure,
	Keyboard,
	LayoutOptions,
	ListOptions,
	PaneLeaf,
	Press,
	RowOptions,
	SheetOptions,
	Status,
	StatusOptions,
	SymbolName,
	ToolbarMenuItemOptions
} from '#src/shared/model.ts'
import type {Hue, Tone} from '#src/shared/styles.ts'

export type LayoutStyle = Record.ReadonlyRecord<string, string | number>
export type ViewStyle = LayoutStyle & Native.ViewStyle
export type TextStyle = LayoutStyle & Native.TextStyle

export type ViewOptions = {
	// Hidden from assistive technology on the web.
	decorative?: boolean | undefined
	key?: string | undefined
	style?: ViewStyle | undefined
}

export type ImageOptions = {pixel: boolean; size: number; source: string}

// A rounded square holding an app's mark, a symbol tinted in the app's hue (red for a problem) or a letter.
export type ChipOptions = {
	image?: {pixel: boolean; source: string} | undefined
	problem?: boolean | undefined
	size?: number | undefined
	symbol?: SymbolName | undefined
	text?: string | undefined
}

// The app's mark centred over one quiet line; with a press the whole screen is the tap target.
export type EmptyOptions = {line: string; mark: string; press?: Press | undefined; title?: string | undefined}

export type HeadlineOptions<Content> = {
	dot?: Extract<Tone, Status> | undefined
	lead?: Content | undefined
	line?: string | undefined
	title: string
}

export type TrendOptions = {
	duration?: Duration.Duration | undefined
	hue?: Hue | undefined
	now: DateTime.Utc
	readings: readonly ReadingOptions[]
}

export type SparklineOptions = TrendOptions & {marks?: {label: string; restarts: readonly DateTime.Utc[]} | undefined}

export type MetricOptions<Content> = {
	leading?: Content | undefined
	trend?: TrendOptions | undefined
	unit?: string | undefined
	value: string
	wide?: boolean | undefined
}

export type NumberTileOptions = {
	label: string
	line?: string | undefined
	progress?: number | undefined
	trend?: TrendOptions | undefined
	unit?: string | undefined
	value?: string | undefined
}

export function numberTileLine(options: NumberTileOptions) {
	if (options.value === undefined) return `${options.label} unavailable`
	return options.line
}

export type HistoryOptions = {
	duration?: Duration.Duration | undefined
	empty: string
	max?: number | undefined
	now: DateTime.Utc
	// Changes only when another chart or range replaces this one, not on live ticks.
	pointKey: string
	pointLabel: string
	pointPrefix?: string | undefined
	readings: readonly ReadingOptions[]
	restarts: readonly DateTime.Utc[]
	// The labels under the plot, oldest first, such as the range's `TIME_FRAME_RULERS`.
	ruler: readonly string[]
	// What the title line says beside it, such as "peak 1.4% · mean 0.3%".
	summary: string
	title: string
	// Appended to each value the chart labels, such as "%".
	unit: string
}

export type FieldOptions = {
	disabled: boolean
	input: Press
	keyboard?: Keyboard
	label: string
	placeholder: string
	value: string
}

// What a screen's view draws with, implemented once per host: `H` is the host's element builders and `C` its content.
export type HueDrawing<H, C, S> = {
	bar: (host: H, proportion: number) => PaneLeaf<C>
	button: (host: H, options: ButtonOptions) => PaneLeaf<C>
	caption: (host: H, text: string) => PaneLeaf<C>
	empty: (host: H, options: EmptyOptions) => PaneLeaf<C>
	facts: (host: H, options: FactsOptions) => readonly PaneLeaf<C>[]
	figures: (host: H, values: readonly Figure[]) => PaneLeaf<C>
	form: (host: H, id: string, submit: Press, children: readonly C[]) => PaneLeaf<C>
	headline: (host: H, options: HeadlineOptions<C>) => PaneLeaf<C>
	image: (host: H, options: ImageOptions) => PaneLeaf<C>
	layout: (host: H, options: LayoutOptions<C> & {content: C}) => S
	logs: (host: H, text: string) => PaneLeaf<C>
	message: (host: H, text: string, actions: readonly C[]) => PaneLeaf<C>
	metric: (host: H, options: MetricOptions<C>) => PaneLeaf<C>
	notice: (host: H, text: string, retry: Option.Option<Press>) => PaneLeaf<C>
	numberTile: (host: H, options: NumberTileOptions) => PaneLeaf<C>
	paragraph: (host: H, text: string, alert: boolean) => PaneLeaf<C>
	// The iPhone's regular sheet detent; the web sizes the sheet to its content.
	regularSheetHeight: Option.Option<number>
	// A heading, if the title is not empty, above a rounded card holding its rows.
	section: (host: H, title: string, content: C) => PaneLeaf<C>
	// The detail's placeholder: a title bar, a line and a chart-sized block, drawn after 300 ms of loading.
	skeleton: (host: H) => PaneLeaf<C>
	sparkline: (host: H, options: SparklineOptions) => PaneLeaf<C>
	stacked: (host: H, options: StackedOptions) => PaneLeaf<C>
	status: (host: H, options: StatusOptions) => PaneLeaf<C>
	text: (host: H, style: TextStyle, text: string) => PaneLeaf<C>
	textField: (host: H, options: FieldOptions) => PaneLeaf<C>
	view: (host: H, options: ViewOptions, children: readonly C[]) => PaneLeaf<C>
}

// The web's list beside its detail; the iPhone draws its split with `splitPane`.
export type ListDetailDrawing<H, C, S> = {listDetail: (host: H, options: ListOptions<C>) => S}

// A host's drawing with an app's hue bound into the pieces it tints, and `Own`, what only that host draws.
export type Components<H, C, S, Own extends object = object> = HueDrawing<H, C, S> &
	Own & {
		chip: (host: H, options: ChipOptions) => PaneLeaf<C>
		history: (host: H, options: HistoryOptions) => PaneLeaf<C>
		// The hue colours the iPhone's swipe button.
		row: (host: H, options: RowOptions<C>) => PaneLeaf<C>
	}

export function deleteItem(id: string, options: {disabled: boolean}) {
	return {destructive: true, disabled: options.disabled, id, label: 'Delete'} satisfies ToolbarMenuItemOptions
}

// The web keeps the confirmation open but inert during the write, and drawn while closed so it can fade out; iPhone presents the same choice as a system alert.
export function destructiveConfirmation<H, C>(
	host: H,
	ui: Pick<HueDrawing<H, C, never>, 'button'> & Pick<HueDrawing<H, C, never>, 'paragraph'>,
	options: {
		action: string
		confirm: Press
		dismiss: Press
		label: string
		message?: string
		open: boolean
		pending: boolean
		pendingLabel: string
	}
): SheetOptions<C> {
	return {
		actions: [
			ui.button(host, {disabled: options.pending, label: 'Cancel', press: options.dismiss}),
			ui.button(host, {
				destructive: true,
				disabled: options.pending,
				label: options.pending ? options.pendingLabel : options.action,
				press: options.confirm
			})
		],
		body: Array.fromOption(Option.map(Option.fromUndefinedOr(options.message), text => ui.paragraph(host, text, true))),
		confirmation: {action: options.action, confirm: options.confirm, message: options.message},
		dismiss: options.dismiss,
		label: options.label,
		open: options.open,
		pending: options.pending
	}
}

// A titled card of rows, omitted when empty.
export function sectionRows<H, C, S>(
	host: H,
	ui: Components<H, C, S>,
	key: string,
	title: string,
	rows: readonly PaneLeaf<C>[]
) {
	if (Array.isReadonlyArrayEmpty(rows)) return []
	return [ui.section(host, title, ui.view(host, {key}, rows))]
}

// An element with the key its options name, if any.
export function keyed<E extends {key: (key: string) => E}>(element: E, key: Option.Option<string>) {
	return Option.match(key, {onNone: () => element, onSome: found => element.key(found)})
}

// The drawing with the app's hue bound, beside what only its host draws, such as the web's list beside its detail.
export function withHue<H, C, S, Own extends object = object>(
	drawing: HueDrawing<H, C, S> &
		Own & {
			chip: (host: H, hue: string, options: ChipOptions) => PaneLeaf<C>
			history: (host: H, hue: string, options: HistoryOptions) => PaneLeaf<C>
			row: (host: H, hue: string, options: RowOptions<C>) => PaneLeaf<C>
		},
	hue: string
): Components<H, C, S, Own> {
	return {
		...drawing,
		chip: (host, options) => drawing.chip(host, hue, options),
		history: (host, options) => drawing.history(host, hue, options),
		row: (host, options) => drawing.row(host, hue, options)
	}
}

// A chip's image: a pixel-art app mark nearly fills it, a brand logo keeps clear of the rounded corners.
export function chipImageSize(size: number, options: {pixel: boolean}) {
	return Number.round(size * (options.pixel ? 0.8 : 0.6), 0)
}

// The height of the logo before a row's overline, about its text.
export const overlineLogoSize = 14
