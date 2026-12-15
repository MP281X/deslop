import {Option, Predicate, String} from 'effect'

import type {View} from 'effect/ui'

import type {Figure} from '@deslop/components/format'
import type {Press} from '@deslop/components/model'
import type {InkedBrand, State} from '@deslop/components/tokens'
import type {WebHost} from '@deslop/components/web/page'
import {Row, quantity} from '@deslop/components/web/row'
import type {Target} from '@deslop/components/web/row'

import type {Flag} from '#gateway/shared.ts'

// A flag's word in its state's colour: what failed in red, what needs him in amber, what is under way in blue.
export const FLAG_STATES = {error: 'error', quiet: 'progress', warning: 'warning'} as const satisfies Record<
	Flag['tone'],
	State
>

// A row's answer to what it needs, such as Sign in or Replace, as the split's small button.
export function rowAction(
	h: WebHost,
	options: {readonly disabled: boolean; readonly label: string; readonly name: string},
	press: Press
) {
	// The web says a button's words in sentence case: Sign in.
	const label = String.capitalize(String.toLowerCase(options.label))
	return press(
		Row.Action(h, {disabled: options.disabled}).attr('aria-label', `${label} ${options.name}`),
		'click'
	).children(label)
}

export type GatewayRowOptions = {
	// What answers its state, beside it, such as Sign in.
	readonly action?: View.Input<never> | undefined
	// Its quantity over the range: a bar as a share of the group's largest, then the figure.
	readonly amount: {readonly figure: Figure; readonly fraction: number}
	readonly brand?: InkedBrand | undefined
	readonly current?: boolean | undefined
	readonly key: string
	// The figure as a line under the name, where a narrow view drops the bar.
	readonly line?: string | undefined
	readonly mark: View.Input<never>
	readonly name: string
	// Its state in its colour, with the whole reason for hover and VoiceOver.
	readonly state?: {readonly label: string; readonly problem: Option.Option<string>; readonly state: State} | undefined
	// What tells it apart beside its name, such as a key's last four characters.
	readonly tail?: string | undefined
	readonly target?: Target<never> | undefined
}

// Every Gateway row, on the page and beside list_mcp_connections: its mark and name, its state with the action that answers it, then its bar and figure in one column across the groups.
export function gatewayRow(h: WebHost, options: GatewayRowOptions) {
	return Row.Root(h, {key: options.key})
		.class('gateway-row')
		.attr('data-line', Predicate.isUndefined(options.line) ? undefined : '')
		.children(
			Row.Content(h, {current: options.current, target: options.target})
				.class('gateway-row-content')
				.children(
					options.mark,
					Predicate.isUndefined(options.line)
						? Row.Title(h, {text: options.name})
						: Row.Labels(h).children(
								Row.Title(h, {text: options.name}),
								Row.Line(h).class('gateway-line').children(options.line)
							),
					Predicate.isNotUndefined(options.tail) && h.span.class('gateway-tail').children(options.tail),
					Predicate.isNotUndefined(options.state) &&
						Row.State(h, options.state.state, options.state.label)
							.class('gateway-state')
							.attr('title', Option.getOrUndefined(options.state.problem))
				),
			options.action,
			quantity(h, options.amount.fraction, options.amount.figure, {
				...(Predicate.isNotUndefined(options.brand) && {brand: options.brand}),
				width: 64
			}).class('gateway-amount')
		)
}
