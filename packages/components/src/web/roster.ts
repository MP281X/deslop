import './board.css'
import './roster.css'

import {Array, Boolean, Function, Option} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Icon} from './design.ts'

import type {Absent, Press, SymbolName, ToolbarMenuItem, ToolbarOptions} from '#src/shared/model.ts'

function present(on?: boolean) {
	return Boolean.match(on === true, {onFalse: Function.constUndefined, onTrue: Function.constant('')})
}

// A page of plain rows on the canvas, no cards and no rules: a bar, then a list beside a detail. Where the width holds one, the detail replaces the list while it is open.
export function RosterPage<M>(
	h: Html.H<M>,
	options: {
		readonly bar: View.Input<M>
		readonly detail: View.Input<M>
		readonly list?: View.Input<M>
		readonly palette?: View.Input<M> | Absent
		readonly open?: boolean
		readonly sheet?: View.Input<M>
	}
) {
	return h.main
		.class(
			Boolean.match(options.list === undefined, {
				onFalse: Function.constant('design-board design-roster design-roster-split'),
				onTrue: Function.constant('design-board design-roster')
			})
		)
		.attr('data-open', present(options.open))
		.children(
			options.bar,
			h.div
				.class('design-roster-body')
				.children(
					options.list !== undefined &&
						h.section.key('list').class('design-roster-list').attr('aria-label', 'List').children(options.list),
					h.section.key('detail').class('design-roster-detail').attr('aria-label', 'Detail').children(options.detail)
				),
			options.sheet,
			options.palette
		)
}

// What fills a page that has no list: one centred column under the bar.
export function RosterCentre<M>(h: Html.H<M>, bar: View.Input<M>, content: View.Input<M>) {
	return h.main
		.class('design-board design-roster')
		.children(bar, h.div.class('design-roster-centre').attr('role', 'region').children(content))
}

// The app's mark and name, then the actions at the right; a press makes the mark a way back to the home.
export function RosterBar<M>(
	h: Html.H<M>,
	options: {readonly actions: View.Input<M>; readonly mark: View.Input<M>; readonly back?: View.Input<M>}
) {
	return h.header
		.class('design-roster-bar')
		.children(options.mark, h.div.class('design-roster-actions').children(options.back, options.actions))
}

// The rows of a heading's list.
export function RosterRows<M>(h: Html.H<M>, key: string, rows: View.Input<M>) {
	return h.div.key(key).class('design-roster-rows').attr('role', 'list').children(rows)
}

export function RosterHeading<M>(h: Html.H<M>, text: string) {
	return h.h2.key(text).class('design-roster-heading').children(text)
}

export function RosterNote<M>(h: Html.H<M>, key: string, text: string) {
	return h.p.key(key).attr('role', 'status').class('design-roster-note').children(text)
}

// A word as a button, to bind a press to; a pressed one is the choice made.
export function RosterText<M>(
	h: Html.H<M>,
	options: {
		readonly disabled?: boolean | Absent
		readonly key: string
		readonly label: string
		// Drawn only where the page shows one column.
		readonly narrow?: boolean
		readonly pressed?: boolean
		readonly destructive?: boolean | Absent
	}
) {
	return h.button
		.key(options.key)
		.class(
			Boolean.match(options.narrow === true, {
				onFalse: Function.constant('design-roster-text'),
				onTrue: Function.constant('design-roster-text design-roster-back')
			})
		)
		.attrs({
			'aria-pressed': Option.match(Option.fromUndefinedOr(options.pressed), {
				onNone: Function.constUndefined,
				onSome: pressed => `${pressed}` as const
			}),
			'data-tone': Boolean.match(options.destructive === true, {
				onFalse: Function.constUndefined,
				onTrue: Function.constant('error')
			}),
			type: 'button'
		})
		.disabled(options.disabled === true)
		.children(options.label)
}

// A symbol as a button, to bind a press to.
export function RosterIcon<M>(
	h: Html.H<M>,
	options: {
		readonly disabled?: boolean | Absent
		readonly key: string
		readonly label: string
		readonly symbol: SymbolName
		readonly destructive?: boolean | Absent
	}
) {
	return h.button
		.key(options.key)
		.class('design-roster-icon')
		.attrs({
			'aria-label': options.label,
			'data-tone': Boolean.match(options.destructive === true, {
				onFalse: Function.constUndefined,
				onTrue: Function.constant('error')
			}),
			title: options.label,
			type: 'button'
		})
		.disabled(options.disabled === true)
		.children(Icon(h, options.symbol, 14))
}

// The choices of a menu as words side by side, the checked one underlined.
export function RosterChoices<M>(
	h: Html.H<M>,
	label: string,
	items: readonly ToolbarMenuItem[],
	choose: ToolbarOptions['choose']
) {
	return h.div
		.key(label)
		.class('design-roster-choices')
		.attrs({'aria-label': label, role: 'group'})
		.children(
			Array.map(items, item =>
				choose(
					RosterText(h, {key: item.id, label: item.label, pressed: item.checked === true}),
					'click',
					Function.constant(item.id)
				)
			)
		)
}

// A round picture, or the initial of whoever has none.
export function RosterAvatar<M>(
	h: Html.H<M>,
	options: {
		readonly content?: View.Input<M>
		readonly initial: string
		readonly size: number
		readonly url?: string | Absent
	}
) {
	return h.span
		.attr('aria-hidden', 'true')
		.class('design-roster-avatar')
		.style({'--size': `${options.size}px`})
		.children(
			options.content,
			Option.match(Option.fromUndefinedOr(options.url), {
				onNone: () =>
					Boolean.match(options.content === undefined, {
						onFalse: Function.constUndefined,
						onTrue: () => options.initial
					}),
				onSome: url => h.img.attrs({alt: '', referrerpolicy: 'no-referrer', src: url})
			})
		)
}

// A row: a tile, what it is, a quiet word about it, and the actions at its right. A press makes what it is a button.
export function RosterRow<M>(
	h: Html.H<M>,
	options: {
		readonly actions?: View.Input<M> | Absent
		readonly active?: boolean
		readonly aside?: string | Absent
		readonly key: string
		readonly line: string
		readonly press?: Press
		readonly tile: View.Input<M>
		readonly title: string
	}
) {
	const text = [h.b.attr('title', options.title).children(options.title), h.span.children(options.line)]
	return h.div
		.key(options.key)
		.class('design-roster-row')
		.attr('role', 'listitem')
		.attr('data-active', present(options.active))
		.children(
			options.tile,
			Option.match(Option.fromUndefinedOr(options.press), {
				onNone: () => h.div.class('design-roster-main').children(text),
				onSome: press => press(h.button.class('design-roster-main').attr('type', 'button'), 'click').children(text)
			}),
			h.span.class('design-roster-aside').children(options.aside),
			h.div.class('design-roster-row-actions').children(options.actions)
		)
}

// A question that needs an answer before anything else: what it says and the buttons that answer it.
export function RosterSheet<M>(
	h: Html.H<M>,
	options: {readonly actions: View.Input<M>; readonly body: string; readonly dismiss: Press; readonly label: string}
) {
	return options
		.dismiss(
			h.dialog.modal(true).on('cancel', Function.constUndefined, {preventDefault: 'always'}).key('sheet'),
			'cancel'
		)
		.class('design-roster-scrim')
		.attr('aria-label', options.label)
		.children(h.h2.children(options.label), h.p.children(options.body), h.div.children(options.actions))
}
