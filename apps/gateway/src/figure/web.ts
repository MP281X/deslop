import {Option, Predicate} from 'effect'

import type {View} from 'effect/ui'

import {figureText, type Figure} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import type {State} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {Row, stateMark} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'

export function rowAction(
	h: WebHost,
	options: {readonly disabled: boolean; readonly label: string; readonly name: string},
	press: Press
) {
	return press(
		Row.Action(h, {disabled: options.disabled}).attr('aria-label', `${options.label} ${options.name}`),
		'click'
	).children(options.label)
}

// Keep the repair outside the link so it can be reached directly with the keyboard.
export function directoryRow(
	h: WebHost,
	options: {
		readonly action?: View.Input<never>
		readonly current: boolean
		readonly figure: Figure
		readonly key: string
		readonly mark: View.Input<never>
		readonly masked?: string
		readonly name: string
		readonly state?:
			| {readonly label: string; readonly problem: Option.Option<string>; readonly state: State}
			| undefined
		readonly target: Target<never>
		readonly tools?: string
	}
) {
	const state = options.state
	const status = Predicate.isUndefined(state)
		? undefined
		: Row.Status(h, {tone: state.state})
				.attr(
					'title',
					Option.getOrElse(state.problem, () => state.label)
				)
				.children(stateMark(h, state.state), h.span.children(state.label))
	const metric = Predicate.isUndefined(options.tools) ? 'spend' : 'calls'
	return Row.Root(h, {key: options.key})
		.class('gateway-entry')
		.children(
			Row.Content(h, {current: options.current, target: options.target})
				.class('gateway-cells')
				.children(
					h.span.class('gateway-name').children(options.mark, Row.Title(h, {text: options.name})),
					Predicate.isNotUndefined(options.tools)
						? Row.Value(h, {text: options.tools})
								.class('gateway-tool-count')
								.attr('aria-label', `${options.tools} tools`)
						: h.code.class('gateway-mask').children(options.masked),
					Row.Figure(h, options.figure).attr('aria-label', `${figureText(options.figure)} ${metric}`),
					status
				),
			options.action
		)
}
