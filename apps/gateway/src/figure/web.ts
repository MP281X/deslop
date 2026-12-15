import {Option, Predicate} from 'effect'

import type {View} from 'effect/ui'

import {figureText, type Figure} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import type {InkedBrand, State} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {Row, meter, quantity} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'
import {visuallyHidden} from '@deslop/components/web/styles'

// A row's answer to what it needs, such as Sign in or Replace, as the split's small button.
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

export type RowControlsOptions = {
	// What answers its state, beside it, such as Sign in.
	readonly action?: View.Input<never> | undefined
	readonly current?: boolean | undefined
	readonly disclosure?: {readonly expanded: boolean; readonly id: string} | undefined
	readonly key: string
	readonly precise?: boolean
	readonly target?: Target<never> | undefined
}

export type GatewayRowOptions = RowControlsOptions & {
	readonly amount: {readonly figure: Figure; readonly fraction: number}
	readonly brand?: InkedBrand | undefined
	readonly mark: View.Input<never>
	readonly name: string
	// Its state in its colour, with the whole reason for hover and VoiceOver.
	readonly state?: {readonly label: string; readonly problem: Option.Option<string>; readonly state: State} | undefined
	// What tells it apart beside its name, such as a key's last four characters.
	readonly tail?: string | undefined
}

// Every Gateway row, on the page and beside list_mcp_connections: its mark and name; an exception as its coloured word, whose whole reason is on hover and its page, with the action that answers it; else its bar across the row under the name. A healthy state is the dot its mark carries, said only to a screen reader. The MCP view keeps each figure beside its bar.
export function gatewayRow(h: WebHost, options: GatewayRowOptions) {
	const expanded = options.disclosure?.expanded === true ? 'true' : 'false'
	const content = Predicate.isUndefined(options.disclosure)
		? Row.Content(h, {current: options.current, target: options.target})
		: h.button
				.class('design-row-content')
				.attrs({
					'aria-expanded': expanded,
					'data-instructions': options.disclosure.id,
					title: `Instructions for ${options.name}`,
					type: 'button'
				})
	const state = options.state
	const exception = Predicate.isNotUndefined(state) && state.state !== 'healthy'
	const brand = Predicate.isUndefined(options.brand) ? {} : {brand: options.brand}
	return Row.Root(h, {key: options.key})
		.class('gateway-row')
		.children(
			content.class('gateway-row-content').children(
				Predicate.isNotUndefined(options.disclosure) && Row.Disclosure(h),
				options.mark,
				Row.Labels(h).children(
					h.span.class('gateway-line').children(
						Row.Title(h, {text: options.name}),
						Predicate.isNotUndefined(options.tail) && h.span.class('gateway-tail').children(options.tail),
						Predicate.isNotUndefined(state) &&
							(exception
								? Row.State(h, state.state, state.label).attr(
										'title',
										Option.getOrElse(state.problem, () => state.label)
									)
								: h.span.style(visuallyHidden).children(state.label))
					),
					options.precise !== true &&
						!exception &&
						meter(h, options.amount.fraction, {...brand, label: figureText(options.amount.figure)}).class(
							'gateway-amount'
						)
				)
			),
			options.action,
			options.precise === true &&
				quantity(h, options.amount.fraction, options.amount.figure, {...brand, width: 64}).class('gateway-figure')
		)
}
