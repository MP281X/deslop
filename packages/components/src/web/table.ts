import './system.css'

import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {RoveRows} from './focus.ts'
import {Icon} from './icon.ts'
import {RowLink} from './menu.ts'
import {Mark} from './status.ts'

import {SORT_SYMBOLS} from '#src/shared/components.ts'
import {countFormat} from '#src/shared/format.ts'
import type {Press} from '#src/shared/model.ts'
import type {TextTone, Tone} from '#src/shared/tokens.ts'
import type {Verdict} from '#src/shared/verdict.ts'

// One column: its header, its track, such as `minmax(0, 1fr)` for the name or `96px` for a figure, and whether a narrow column moves it under the name, labelled, rather than giving it a track.
export type ColumnOptions = {
	// Its figures end on the right edge, as numbers do.
	readonly end?: boolean | undefined
	readonly label: string
	readonly optional?: boolean | undefined
	readonly width: string
}

// Where a row leads: its item's address, which a plain click opens in place through `open`.
export type Target<M> = {
	readonly href: string
	readonly open: (link: ReturnType<typeof RowLink<M>>) => ReturnType<typeof RowLink<M>>
}

// Rows the arrow keys move through with one Tab stop.
export function Rows<M>(h: Html.H<M>, options: {readonly label?: string | undefined} = {}) {
	return h.div.class('ui-rows').attrs({'aria-label': options.label, role: 'list'}).onMount(RoveRows({}))
}

function tracks(columns: readonly ColumnOptions[]) {
	return pipe(columns, Array.map(Struct.get('width')), Array.join(' '))
}

// The header line over the rows: each column's label, or the control standing in for it, such as a sort button.
export function tableHead<M>(
	h: Html.H<M>,
	columns: readonly ColumnOptions[],
	controls: Option.Option<readonly View.Input<M>[]>
) {
	return h.div
		.key('head')
		.class('ui-tr')
		.attrs({'aria-hidden': Option.isNone(controls) ? 'true' : undefined, 'data-head': ''})
		.children(
			Array.map(columns, (column, index) =>
				h.span
					.key(`${index}`)
					.class('ui-cell')
					.attrs({
						'data-align': column.end === true ? 'end' : undefined,
						'data-optional': column.optional === true ? '' : undefined
					})
					.children(
						pipe(
							controls,
							Option.flatMap(Array.get(index)),
							Option.getOrElse(() => column.label)
						)
					)
			)
		)
}

// The tracks its columns take, and those left where a narrow column moves the optional ones under the name.
export function tableTracks(columns: readonly ColumnOptions[]) {
	const narrow = Array.filter(columns, column => column.optional !== true)
	return {'--columns': tracks(columns), '--narrow': narrow.length === columns.length ? undefined : tracks(narrow)}
}

// The column table for a few rows, such as a detail's: the header line, then the rows, or groups of rows under their names. A pane's list, or anything that can grow, is a `List`.
export function Table<M>(
	h: Html.H<M>,
	options: {
		readonly columns: readonly ColumnOptions[]
		readonly groups?: readonly View.Input<M>[]
		// Controls in place of the header's labels, one per column, such as sort buttons.
		readonly head?: readonly View.Input<M>[]
		// No header line, for a table whose rows say what they are.
		readonly headless?: boolean
		readonly key: string
		readonly label?: string
		readonly rows?: View.Input<M>
	}
) {
	return (
		h.div
			.key(options.key)
			.class('ui-table')
			// One table, whose groups the arrow keys move through as one run.
			.attr('data-table', '')
			.style(tableTracks(options.columns))
			.children(
				options.headless !== true && tableHead(h, options.columns, Option.fromUndefinedOr(options.head)),
				Predicate.isNotUndefined(options.rows) && Rows(h, {label: options.label}).key('rows').children(options.rows),
				...(options.groups ?? [])
			)
	)
}

// Rows under their group's name and count, and at its end what holds for all of them, such as All passing.
export function TableGroup<M>(
	h: Html.H<M>,
	options: {
		readonly count?: number | undefined
		readonly key: string
		readonly rows: View.Input<M>
		readonly title: string
		readonly trailing?: View.Input<M>
	}
) {
	return h.div
		.key(options.key)
		.class('ui-rowgroup')
		.children(
			h.div
				.class('ui-group')
				.children(
					h.span.children(options.title),
					Predicate.isNotUndefined(options.count) &&
						h.span.class('ui-count').children(countFormat.format(options.count)),
					Predicate.isNotUndefined(options.trailing) && h.span.children(options.trailing)
				),
			Rows(h, {label: options.title}).children(options.rows)
		)
}

// A row: its cells, one per column, dimmed while a write on it runs, `fresh` marking a new one, such as a save from the last day; `wrap` lets a sentence, such as a log line, take the lines it needs, and `lines` caps each name and quiet line at that many, such as a person's name beside their buttons, so one very long name cannot stretch the row.
export function TableRow<M>(
	h: Html.H<M>,
	options: {
		readonly busy?: boolean | undefined
		readonly fresh?: boolean | undefined
		readonly key: string
		readonly lines?: number | undefined
		readonly wrap?: boolean | undefined
	}
) {
	return h.div
		.key(options.key)
		.class('ui-tr')
		.style({'--lines': Predicate.isUndefined(options.lines) ? undefined : `${options.lines}`})
		.attrs({
			'aria-busy': options.busy === true ? 'true' : undefined,
			// The new mark is only drawn, so its word reaches assistive technology here.
			'aria-description': options.fresh === true ? 'New' : undefined,
			'data-fresh': options.fresh === true ? '' : undefined,
			'data-lines': Predicate.isUndefined(options.lines) ? undefined : `${options.lines}`,
			'data-wrap': options.wrap === true ? '' : undefined,
			role: 'listitem'
		})
}

// A cell of `column`; the row's name cell is `name`, in the text's full weight, indented by its `depth` under a parent row, such as a child process.
export function Cell<M>(
	h: Html.H<M>,
	column: ColumnOptions,
	options: {
		readonly code?: boolean | undefined
		readonly depth?: number | undefined
		readonly name?: boolean | undefined
		readonly scroll?: boolean | undefined
	} = {}
) {
	return h.span
		.class('ui-cell')
		.style({
			'--depth': Predicate.isUndefined(options.depth) ? undefined : `${options.depth}`,
			// A fixed column keeps its width where a narrow row lays out its own line, so it stays under its header.
			'--width': String.endsWith(column.width, 'px') ? column.width : undefined
		})
		.attrs({
			'data-align': column.end === true ? 'end' : undefined,
			'data-code': options.code === true ? '' : undefined,
			'data-depth': Predicate.isUndefined(options.depth) ? undefined : '',
			// A narrow column names the value it moved under the row's name, as `Gate 7`.
			'data-label': column.optional === true ? column.label : undefined,
			'data-name': options.name === true ? '' : undefined,
			'data-optional': column.optional === true ? '' : undefined,
			'data-pan': options.scroll === true ? '' : undefined
		})
}

// A second line of a row over its whole width, starting under its name, such as a chart of its last hour.
export function RowUnder<M>(h: Html.H<M>) {
	return h.div.class('ui-tr-under')
}

// The row's link to its item, inside the name cell; it covers the row, so the whole row opens the item while a cell's own action stays separate.
export function RowTarget<M>(
	h: Html.H<M>,
	target: Target<M>,
	options: {readonly current?: boolean | undefined; readonly label?: string | undefined} = {}
) {
	return target.open(
		RowLink(h, Option.some(target.href))
			.class('ui-tr-link')
			.attrs({
				'aria-current': options.current === true ? 'true' : undefined,
				'aria-label': options.label,
				'data-row-link': ''
			})
	)
}

// The row's link to a page elsewhere, which the browser opens in a new tab.
export function RowExternal<M>(h: Html.H<M>, options: {readonly href: string; readonly label?: string | undefined}) {
	return h.a
		.class('ui-tr-link')
		.attrs({'aria-label': options.label, 'data-row-link': '', href: options.href, rel: 'noreferrer', target: '_blank'})
}

// A row that does one thing when pressed, such as an MCP App's row opening its item's view; the caller wires the press.
export function RowButton<M>(h: Html.H<M>, options: {readonly label?: string | undefined} = {}) {
	return h.button.class('ui-tr-link').attrs({'aria-label': options.label, 'data-row-link': '', type: 'button'})
}

// A row's disclosure, such as its processes: the summary in the row's quiet words, what it holds across the row beneath its cells.
export function RowDisclosure<M>(h: Html.H<M>, options: {readonly key: string; readonly summary: string}) {
	return h.details.key(options.key).children(h.summary.children(options.summary))
}

// A tree row's disclosure before its mark, such as a process's children: one chevron in the text's quiet ink that turns down while they show and back on a second press. Every row of the tree starts with one or with `RowFoldGap`, so the marks line up down the column.
export function RowFold<M>(h: Html.H<M>, options: {readonly expanded: boolean; readonly label: string}) {
	return h.button
		.class('ui-fold')
		.attrs({
			'aria-expanded': options.expanded ? 'true' : 'false',
			'aria-label': options.label,
			title: options.label,
			type: 'button'
		})
		.children(Icon(h, 'chevron.right', 14))
}

// A tree row without children, in the place its disclosure would take.
export function RowFoldGap<M>(h: Html.H<M>) {
	return h.span.class('ui-fold').attr('aria-hidden', 'true')
}

// A column's header that sorts the rows by it, the arrow saying which way; `label` says what a press does.
export function SortButton<M>(
	h: Html.H<M>,
	options: {
		readonly column: string
		readonly label: string
		readonly sorted: Option.Option<{readonly ascending: boolean}>
	}
) {
	const ascending = Option.exists(options.sorted, Struct.get('ascending'))
	const direction = ascending ? 'ascending' : 'descending'
	return h.button
		.attrs({
			'aria-label': options.label,
			'aria-sort': Option.isNone(options.sorted) ? 'none' : direction,
			title: options.label,
			type: 'button'
		})
		.children(
			options.column,
			Option.isSome(options.sorted) && Icon(h, SORT_SYMBOLS[ascending ? 'ascending' : 'descending'], 12)
		)
}

// What opens under a row, across every column.
export function RowMore<M>(h: Html.H<M>, key: string) {
	return h.div.key(key).class('ui-tr-more').attr('data-row-more', '')
}

// A name that, when cut, loses its middle instead of its end, so names that differ only in their last part, such as two previews, stay apart in a narrow column.
export function Ends<M>(h: Html.H<M>, text: string) {
	// Its last part starts after its last separator, when that part is short enough to always show, such as the `-20001` of `stash-preview-20001`.
	return pipe(
		String.match(text, /[\s\-_.·/:@][^\s\-_.·/:@]{1,20}$/u),
		Option.map(found => found.index ?? 0),
		Option.filter(index => index > 0),
		Option.match({
			onNone: () => text,
			onSome: index =>
				h.span
					.class('ui-ends')
					.attr('title', text)
					.children(h.span.children(String.slice(text, 0, index)), h.span.children(String.slice(text, index)))
		})
	)
}

export type TextOptions = {
	// Cut in the middle, keeping the last part, where names differ only at their end.
	readonly ends?: boolean | undefined
	// The whole identifier, for hover, selection and copy, where `text` shows its start.
	readonly full?: string | undefined
	readonly text: string
	readonly tone?: TextTone | undefined
}

// A name or value on one line that ellipsises with the whole of it on hover; a shortened identifier keeps the rest for selection and copy.
export function Text<M>(h: Html.H<M>, options: TextOptions) {
	const full = options.full ?? options.text
	const shown = options.ends === true ? Ends(h, options.text) : options.text
	return h.span
		.class('ui-text')
		.attrs({'data-tone': options.tone, title: full})
		.children(
			full === options.text || !String.startsWith(full, options.text)
				? shown
				: [options.text, h.span.class('ui-hidden').children(String.slice(full, options.text.length))]
		)
}

// Text split into the runs a search found and the rest, such as a save's title under its query.
export type Runs = readonly {readonly match: boolean; readonly text: string}[]

// The runs a search found, marked in the attention colour inside the words they belong to.
export function Matched<M>(h: Html.H<M>, runs: Runs) {
	return Array.map(runs, (run, index) =>
		run.match ? h.mark.key(`${index}`).class('ui-match').children(run.text) : run.text
	)
}

// The quiet words after a name, such as where it runs, with what a search found in them marked; a state that needs a look, such as a refused key, takes its tone's ink.
export function Meta<M>(
	h: Html.H<M>,
	text: string,
	runs: Option.Option<Runs> = Option.none(),
	options: {readonly tone?: Tone | undefined} = {}
) {
	return h.span
		.class('ui-meta')
		.attrs({'data-tone': options.tone, title: text})
		.children(Option.match(runs, {onNone: () => text, onSome: found => Matched(h, found)}))
}

// The row a home leads with, always in its place so the chart and list under it never move: `Everything ok` with its check, opening nothing, or how many need a look, their names on its line, a press opening them under it and a second closing them. Space, → and ← fold it as any row.
export function VerdictRow<M>(
	h: Html.H<M>,
	options: {
		readonly expanded: boolean
		// Rows answered on this page, kept under the verdict until it is left even once it says Everything ok, so an answer never closes the rows under the pointer.
		readonly kept?: boolean
		readonly rows: View.Input<M>
		readonly toggle: (button: ReturnType<typeof RowButton<M>>) => ReturnType<typeof RowButton<M>>
		readonly verdict: Verdict
	}
) {
	const look = !options.verdict.ok
	// Something is under it: what needs a look, or what was answered here.
	const folds = look || options.kept === true
	const expanded = options.expanded ? 'true' : 'false'
	return h.div
		.key('verdict')
		.class('ui-rowgroup')
		.attr('data-verdict', look ? 'look' : 'ok')
		.children(
			TableRow(h, {key: 'verdict'})
				.attr('data-verdict-row', '')
				.children(
					h.span
						.class('ui-cell')
						.attr('data-name', '')
						.children(
							Mark(h, {plain: true, symbol: look ? 'exclamationmark.triangle' : 'checkmark.circle'}),
							folds
								? options.toggle(RowButton(h).attr('aria-expanded', expanded)).children(options.verdict.title)
								: Text(h, {text: options.verdict.title}),
							String.isNonEmpty(options.verdict.line) && Meta(h, options.verdict.line),
							folds &&
								h.span
									.class('ui-fold')
									.attr('aria-hidden', 'true')
									.children(Icon(h, 'chevron.right', 14))
						)
				),
			folds && options.expanded && Rows(h, {label: options.verdict.title}).key('look').children(options.rows)
		)
}

// The end of a row or of a group's heading that shows a value at rest, such as when a device was last seen, and under a pointer or the keyboard the one thing to end or remove there, such as Sign out, in the same place: focus never lands on it by itself and the command bar never offers it. Under a finger the value stays and the row's menu holds the act, so give it there too. `label` says it whole, such as Sign out of Safari.
export function Swap<M>(
	h: Html.H<M>,
	options: {
		readonly act: {readonly label: string; readonly press: Press; readonly text: string}
		readonly rest: View.Input<M>
	}
) {
	return h.span
		.class('ui-swap')
		.children(
			h.span.children(options.rest),
			options.act
				.press(h.button.attrs({'aria-label': options.act.label, 'data-danger': '', type: 'button'}), 'click')
				.children(options.act.text)
		)
}
