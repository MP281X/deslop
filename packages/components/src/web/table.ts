import './system.css'

import {Array, Option, Predicate, String, Struct, pipe} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import type {TextTone, Tone} from '#src/shared/tokens.ts'

// One column: its track, such as `minmax(0, 1fr)` for the name or `72px` for a figure.
export type ColumnOptions = {
	// Its figures end on the right edge, as numbers do.
	readonly end?: boolean | undefined
	readonly width: string
}

// A few rows whose cells align in columns, such as a run's log lines, each saying by itself what it is.
export function Table<M>(
	h: Html.H<M>,
	options: {
		readonly columns: readonly ColumnOptions[]
		readonly key: string
		readonly label: string
		readonly rows: View.Input<M>
	}
) {
	return h.div
		.key(options.key)
		.class('ui-table')
		.attrs({'aria-label': options.label, role: 'list'})
		.style({'--columns': pipe(options.columns, Array.map(Struct.get('width')), Array.join(' '))})
		.children(options.rows)
}

// A row: its cells, one per column, each taking the lines it needs; `lines` caps each name and quiet line at that many, so one very long name cannot stretch the row.
export function TableRow<M>(h: Html.H<M>, options: {readonly key: string; readonly lines?: number | undefined}) {
	return h.div
		.key(options.key)
		.class('ui-tr')
		.style({'--lines': Predicate.isUndefined(options.lines) ? undefined : `${options.lines}`})
		.attrs({'data-lines': Predicate.isUndefined(options.lines) ? undefined : '', role: 'listitem'})
}

// A cell of `column`; the row's name cell is `name`, in the text's full weight.
export function Cell<M>(
	h: Html.H<M>,
	column: ColumnOptions,
	options: {readonly code?: boolean | undefined; readonly name?: boolean | undefined} = {}
) {
	return h.span
		.class('ui-cell')
		.attrs({
			'data-align': column.end === true ? 'end' : undefined,
			'data-code': options.code === true ? '' : undefined,
			'data-name': options.name === true ? '' : undefined
		})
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

// The quiet words after a name, such as where it runs; a state that needs a look, such as a failing route, takes its tone's ink.
export function Meta<M>(h: Html.H<M>, text: string, options: {readonly tone?: Tone | undefined} = {}) {
	return h.span.class('ui-meta').attrs({'data-tone': options.tone, title: text}).children(text)
}
