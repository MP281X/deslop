import {Array, Function, Number, Option, String, pipe} from 'effect'

import type {View} from 'effect/ui'

import {figureText, usdFigure} from '@deslop/components/format'
import type {Range} from '@deslop/components/range'
import {AnswerLead} from '@deslop/components/web/answer'
import {Bars} from '@deslop/components/web/chart'
import {Flow} from '@deslop/components/web/flow'
import type {FlowNodeOptions} from '@deslop/components/web/flow'
import {appHref} from '@deslop/components/web/links'
import type {WebHost} from '@deslop/components/web/page'

import {spendContext} from './screen.ts'
import type {Usage} from './screen.ts'
import {appInk} from './shared.ts'

import type {ListedScreen} from '#identity/screen.ts'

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
		height: 'clamp(112px, 14dvh, 200px)',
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
		// It ends on the newest slot, whose words take the place of any too near them.
		ticks: [
			...pipe(
				usage.ticks,
				Array.filter(tick => tick.at < usage.points.length * 0.8),
				Array.map(tick => ({label: tick.label, x: tick.at}))
			),
			{label: usage.latest, x: Number.decrement(usage.points.length)}
		],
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

type FlowName = ListedScreen['flow']['models'][number]

function flowName(name: FlowName) {
	return {
		center: name.center,
		key: name.id,
		mark: String.isEmpty(name.mark) ? {symbol: 'sparkles'} : {source: name.mark},
		title: name.title,
		value: name.value
	} satisfies Partial<FlowNodeOptions>
}

// How the spend went from app to model to the key that paid. An app opens its traces in Scope, a model lights what runs through it, and the viewer's own key opens to be replaced.
export function spendFlow(h: WebHost, screen: ListedScreen) {
	const flow = screen.flow
	const managed = flow.manageable && screen.keys.writable && !screen.keys.busy
	return Flow(h, {
		bands: [flow.left, flow.right],
		columns: [
			Array.map(flow.apps, app => ({
				...flowName(app),
				href: String.isEmpty(app.path) ? undefined : appHref('scope', app.path),
				label: String.isEmpty(app.path)
					? `${app.title}, ${app.value}`
					: `Open ${app.title} traces in Scope, ${app.value}`
			})),
			Array.map(flow.models, model => ({
				...flowName(model),
				...(String.isEmpty(model.id)
					? {label: `${model.title}, ${model.value}`}
					: {
							label: `Highlight ${model.title}, ${model.value}`,
							press: (el, event) => screen.highlight(el, event, () => Option.some(model.id)),
							pressed: flow.selected === model.id
						})
			})),
			Array.map(flow.targets, key => ({
				...flowName(key),
				label: managed ? `Manage your ${key.title} key, ${key.value}` : `${key.title}, ${key.value}`,
				press:
					managed && String.isNonEmpty(key.id)
						? (el, event) => screen.manage(el, event, () => Option.some(key.id))
						: undefined,
				tone: key.refused ? 'error' : undefined
			}))
		],
		label: 'AI spend by app, model and key'
	})
}
