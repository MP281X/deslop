import {Array, Function, Option} from 'effect'

import type {View} from 'effect/ui'

import {figureText, usdFigure} from '@deslop/components/format'
import type {Range} from '@deslop/components/range'
import {AnswerLead} from '@deslop/components/web/answer'
import {Bars} from '@deslop/components/web/chart'
import type {WebHost} from '@deslop/components/web/page'

import {spendContext} from './screen.ts'
import type {Usage} from './screen.ts'
import {appInk} from './shared.ts'

// The bars count in cents, since a gridline never stands on a fraction: `$2`, `$0.50`.
function gridDollars(cents: number) {
	return cents % 100 === 0 ? `$${cents / 100}` : figureText(usdFigure(cents / 100))
}

// What was spent, first of all and large, beside what it is about.
export function spendLead(
	h: WebHost,
	usage: Option.Option<Usage>,
	options: {readonly end?: View.Input<never>; readonly note: string}
) {
	return AnswerLead(h, {
		end: options.end,
		named: true,
		note: {text: options.note, tone: Option.none()},
		value: {
			text: Option.match(usage, {onNone: Function.constant('—'), onSome: found => figureText(found.total.spend)}),
			tone: Option.none()
		}
	})
}

// The spend over its span: a bar a slot, stacked by app, its parts read out under the pointer.
export function spendBars(h: WebHost, usage: Usage, options: {readonly pending: boolean; readonly range: Range}) {
	return Bars(h, {
		down: [],
		grid: gridDollars,
		height: 'clamp(144px, 24dvh, 240px)',
		held: options.pending,
		hover: {
			key: 'spend',
			read: slot =>
				Array.flatMap(Array.fromOption(Array.get(usage.readouts, slot)), readout => [
					{label: readout.label, value: readout.value},
					...readout.parts
				])
		},
		label: `${figureText(usage.total.spend)} over ${options.range}, ${spendContext(usage, options.range)}`,
		slots: usage.points.length,
		ticks: Array.map(usage.ticks, tick => ({label: tick.label, x: tick.at})),
		// Slot by slot, each stacked in the order of the apps.
		up: Array.flatMap(usage.points, (_, x) =>
			Array.map(usage.bars, (bar, index) => {
				const ink = appInk(index)
				const cents = (bar.slots[x] ?? 0) * 100
				return {color: `light-dark(${ink.light}, ${ink.dark})`, value: cents, x, y: cents}
			})
		)
	})
}
