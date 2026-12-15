import {Array, Number, Option, Predicate, pipe} from 'effect'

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
	readonly disclosure?: {readonly expanded: boolean; readonly id: string} | undefined
	readonly key: string
	readonly precise?: boolean
}

export type GatewayRowOptions = RowControlsOptions & {
	readonly amount: {readonly figure: Figure; readonly fraction: number}
	readonly brand?: InkedBrand | undefined
	readonly mark: View.Input<never>
	readonly name: string
	// Its state in its colour, with the whole reason for hover and VoiceOver.
	readonly state?: {readonly label: string; readonly problem: Option.Option<string>; readonly state: State} | undefined
}

// Every Gateway row, on the page and beside list_mcp_connections: its mark and name; an exception as its coloured word, whose whole reason is on hover and its page, with the action that answers it; else its bar across the row under the name. A healthy state is the dot its mark carries, said only to a screen reader. The MCP view keeps each figure beside its bar.
export function gatewayRow(h: WebHost, options: GatewayRowOptions) {
	const expanded = options.disclosure?.expanded === true ? 'true' : 'false'
	const content = Predicate.isUndefined(options.disclosure)
		? Row.Content(h)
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

// A key's or server's row on the home: its logo, whose dot says it needs attention, its readings over the range as a line, then its figure. The logo names it, so the name is said to VoiceOver and on hover, with what needs attention; the fix is on its page.
export function trendRow(
	h: WebHost,
	options: {
		readonly current: boolean
		readonly figure: Figure
		readonly key: string
		readonly mark: View.Input<never>
		readonly name: string
		readonly showName?: boolean
		readonly state: Option.Option<{readonly label: string; readonly problem: Option.Option<string>}>
		readonly target: Target<never>
		readonly trend: Option.Option<readonly number[]>
	}
) {
	const reason = Option.map(options.state, state => Option.getOrElse(state.problem, () => state.label))
	return Row.Root(h, {key: options.key})
		.class('gateway-row')
		.children(
			Row.Content(h, {
				current: options.current,
				label: Array.join([options.name, ...Option.toArray(reason), figureText(options.figure)], ', '),
				target: options.target
			})
				.class('gateway-trend-row')
				.attr('title', Option.match(reason, {onNone: () => options.name, onSome: text => `${options.name} · ${text}`}))
				.children(
					options.mark,
					options.showName === true && Row.Title(h, {text: options.name}),
					// Its readings as one line, its busiest slot at the top; until its read answers, the line's place is held so figures keep one edge.
					Option.match(options.trend, {
						onNone: () => h.span.class('gateway-trend').attr('aria-hidden', 'true'),
						onSome: shares => {
							const points = shares.length === 1 ? [...shares, ...shares] : shares
							return h
								.el('svg')
								.attr('class', 'gateway-trend')
								.attrs({
									'aria-hidden': 'true',
									preserveAspectRatio: 'none',
									viewBox: `0 0 ${Number.max(1, Number.decrement(points.length))} 100`
								})
								.children(
									h.el('path').attrs({
										d: pipe(
											points,
											Array.map((share, index) => `${index === 0 ? 'M' : 'L'}${index} ${(92 - share * 84).toFixed(2)}`),
											Array.join('')
										),
										'vector-effect': 'non-scaling-stroke'
									})
								)
						}
					}),
					Row.Figure(h, options.figure)
				)
		)
}
