import './system.css'

import {Array, Function, Option, Predicate} from 'effect'

import type {View} from 'effect/ui'
import type {Html} from 'effect/ui/html'

import {Button} from './controls.ts'
import {RestoreSheetFocus} from './focus.ts'
import {Icon} from './icon.ts'

import type {Press, QuestionOptions, SymbolName} from '#src/shared/model.ts'
import type {Act, paneProblem} from '#src/shared/panes.ts'
import {STATE_SYMBOLS} from '#src/shared/sections.ts'

// An empty, failed or waiting place: its symbol, what it is, why, and what to do about it, centred where the content would be.
export function Empty<M>(
	h: Html.H<M>,
	options: {
		readonly actions?: readonly View.Input<M>[]
		readonly cause?: string | undefined
		readonly symbol?: SymbolName | undefined
		readonly title: string
		readonly tone?: 'error' | undefined
	}
) {
	return h.div
		.class('ui-empty')
		.attr('data-tone', options.tone)
		.children(
			Option.getOrUndefined(
				Option.map(Option.fromUndefinedOr(options.symbol), symbol =>
					h.span.class('ui-mark').attr('aria-hidden', 'true').children(Icon(h, symbol))
				)
			),
			h.p.attr('role', 'status').children(options.title),
			Predicate.isNotUndefined(options.cause) && h.p.children(options.cause),
			Array.isReadonlyArrayNonEmpty(options.actions ?? []) &&
				h.div.class('ui-empty-actions').children(...(options.actions ?? []))
		)
}

// What can help, pressed through the shell's `retry`.
export function ActButton<M>(h: Html.H<M>, act: Act, press: Press) {
	return press(Button(h, {disabled: act.busy}), 'click').children(act.label)
}

// Why a read failed, and what can help.
export function Failed<M>(h: Html.H<M>, problem: Option.Option.Value<ReturnType<typeof paneProblem>>, retry: Press) {
	return Empty(h, {
		actions: Option.toArray(Option.map(problem.act, act => ActButton(h, act, retry))),
		cause: problem.cause,
		symbol: STATE_SYMBOLS.failed,
		title: problem.title,
		tone: 'error'
	})
}

// A wait with nothing to say but what it waits for, such as a page still loading; it shows only after 150 ms.
export function Spinner<M>(h: Html.H<M>, label: string) {
	return h.span.class('ui-spinner').attrs({'aria-label': label, role: 'status'})
}

// The question before something goes for good, a modal over the page: Cancel, where the keyboard starts, and the act in red. A press outside leaves it open, as it does the iPhone's alert, so the second press of a double click never takes it away.
export function Question<M>(h: Html.H<M>, asked: Option.Option<QuestionOptions>) {
	const dialog = h.dialog
		.modal(Option.isSome(asked))
		.attr('closedby', 'closerequest')
		.on('cancel', Function.constUndefined, {preventDefault: 'always'})
		// Its answer returns focus to what opened it, or to the page's first control when the answer took the opener away.
		.onMount(RestoreSheetFocus({}))
		.class('ui-dialog')
	return Option.match(asked, {
		onNone: Function.constant(dialog),
		onSome: question =>
			question
				.dismiss(dialog, 'cancel')
				.attr('aria-label', question.title)
				.children(
					h.h2.children(question.title),
					h.div
						.class('ui-dialog-actions')
						.children(
							question.dismiss(Button(h), 'click').children('Cancel'),
							question.confirm(Button(h, {variant: 'danger'}), 'click').children(question.act.label)
						)
				)
	})
}
