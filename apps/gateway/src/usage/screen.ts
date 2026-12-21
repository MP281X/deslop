import {
	Array,
	DateTime,
	Duration,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	Schema,
	String,
	Struct,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {APP_NAMES, APP_TITLES} from '@deslop/components/apps'
import {Figure, compactCountFormat, figureText, inZone, noneWithin, usdFigure} from '@deslop/components/format'
import {Range} from '@deslop/components/range'
import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure, readValue} from '#reads'

import {type UsageLine, modelOf, routesOf} from './shared.ts'

import {AiUsageWindow, UseSum} from '#ai-metering/contract.ts'
import type {AiUsageRoute, AiUse} from '#ai-metering/contract.ts'

export type UsageRead = typeof UsageRead.Type
export const UsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

// The AI spend over the span shown, everyone's for an admin, with the message that fills it.
export const usageFields = {highlight: Schema.String, usage: UsageRead}
export const usageMessages = {
	PickRange: {range: Range},
	Usage: {admin: Schema.Boolean, range: Range, result: UsageRead, viewer: UserId}
}

// What the spend says, on the web, the iPhone and the MCP view.
export const USAGE_WORDS = {
	apps: 'By app',
	models: 'By model',
	// Calls that named no app or no model.
	other: 'Other',
	spend: 'AI spend',
	tokens: 'tokens',
	total: 'Total'
} as const

// A recorded call may have tokens but no reported charge.
export function spendContext(usage: Usage, range: Range) {
	if (usage.empty) return noneWithin('AI calls', range)
	return Option.getOrElse(usage.peak, () => `${usage.total.tokens} ${USAGE_WORDS.tokens}`)
}

// Dollars to the cent, `~` before an estimated or incomplete sum.
function spendFigure(use: AiUse) {
	// Grouping the same calls another way leaves sub-nanodollar roundoff that can tip a half cent.
	const figure = usdFigure(Number.round(use.costUsd, 10))
	return use.costUncertain
		? Figure.make({prefix: `~${figure.prefix}`, slot: figure.slot, unit: figure.unit, value: figure.value})
		: figure
}

function lineOf(id: string, name: string, use: AiUse) {
	const tokens = compactCountFormat.format(use.tokens)
	return {id, name, spend: spendFigure(use), tokens: use.tokensUncertain ? `~${tokens}` : tokens} satisfies UsageLine
}

// The most spent first, then the most tokens, then by name, so a line keeps its place while its figures hold.
const BY_USE = Order.combineAll<{readonly id: string; readonly use: AiUse}>([
	Order.mapInput(Order.flip(Order.Number), part => part.use.costUsd),
	Order.mapInput(Order.flip(Order.Number), part => part.use.tokens),
	Order.mapInput(Order.String, Struct.get('id'))
])

// Each name the calls carry as a line, the calls that carry none last as Other.
function linesBy(
	routes: readonly AiUsageRoute[],
	name: (route: AiUsageRoute) => Option.Option<string>,
	label: (id: string) => string
) {
	const named = Array.flatMap(routes, route => Option.toArray(Option.map(name(route), id => ({id, route}))))
	const unnamed = Array.filter(routes, route => Option.isNone(name(route)))
	return [
		...pipe(
			named,
			Array.groupBy(Struct.get('id')),
			Record.toEntries,
			Array.map(entry => ({id: entry[0], use: UseSum.combineAll(Array.map(entry[1], Struct.get('route')))})),
			Array.sort(BY_USE),
			Array.map(part => lineOf(part.id, label(part.id), part.use))
		),
		...(Array.isReadonlyArrayNonEmpty(unnamed) ? [lineOf('', USAGE_WORDS.other, UseSum.combineAll(unnamed))] : [])
	]
}

// An app by the title its manifest gives it, such as OPM; one Gateway does not list by its words, as `my-app` reads My App.
export function appTitle(app: string) {
	if (Schema.is(Schema.Literals(APP_NAMES))(app)) return APP_TITLES[app]
	return pipe(String.split(app, '-'), Array.map(String.capitalize), Array.join(' '))
}

// What the spend shows over its span: every call's, its chart slot by slot, oldest first, with its costliest slot, then each app's and each model's. A slot with no calls spent nothing.
function figuresOf(window: AiUsageWindow, range: Range) {
	return {
		apps: linesBy(window.routes, Struct.get('app'), appTitle),
		empty: Array.isReadonlyArrayEmpty(window.routes),
		models: linesBy(window.routes, modelOf, Function.identity),
		// The costliest slot, for the chart's readout: `peak $1.20 at 14:00`, or on a day for spans of days.
		peak: pipe(
			window.slots,
			Array.map((value, index) => ({index, value})),
			Array.filter(slot => slot.value > 0),
			Array.match({
				onEmpty: () => Option.none<{readonly index: number; readonly value: number}>(),
				onNonEmpty: slots => Option.some(Array.max(slots, Order.mapInput(Order.Number, Struct.get('value'))))
			}),
			Option.map(
				slot =>
					`peak ${figureText(usdFigure(slot.value))} at ${inZone(
						DateTime.addDuration(window.range.from, Duration.times(window.range.size, slot.index)),
						range === '7d' || range === '30d' ? 'day' : 'minute'
					)}`
			)
		),
		points: window.slots,
		routes: routesOf(window.routes),
		total: lineOf('total', USAGE_WORDS.total, UseSum.combineAll(window.routes))
	}
}

// A page update that leaves the spend's read and span alone, such as answering a request, reuses its figures.
const figures = new WeakMap<AiUsageWindow, {readonly figures: ReturnType<typeof figuresOf>; readonly range: Range}>()

export function usageOf(window: AiUsageWindow, range: Range) {
	const cached = figures.get(window)
	if (Predicate.isNotUndefined(cached) && cached.range === range) return cached.figures
	const found = figuresOf(window, range)
	figures.set(window, {figures: found, range})
	return found
}

export type Usage = ReturnType<typeof usageOf>

// What the spend shows from its read, once the read holds a window.
export function usageShown(read: UsageRead, range: Range) {
	return Option.map(readValue(read), window => usageOf(window, range))
}
