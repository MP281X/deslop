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
	Tuple,
	pipe
} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {APP_NAMES, APP_TITLES} from '@deslop/components/apps'
import {Figure, compactCountFormat, figureText, inZone, noneWithin, usdFigure} from '@deslop/components/format'
import type {Range} from '@deslop/components/range'
import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure, readValue} from '#reads'

import {SpendRange} from './contract.ts'
import {type UsageLine, modelOf, routesOf} from './shared.ts'

import {AiUsageWindow, UseSum} from '#ai-metering/contract.ts'
import type {AiUsageRoute, AiUse, AppSpend} from '#ai-metering/contract.ts'

export type UsageRead = typeof UsageRead.Type
export const UsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

// Whose spend and over which span: everyone's an admin may read, or the reader's own, unless it names a person.
export class SpendScope extends Schema.Class<SpendScope, {readonly brand: unique symbol}>('gateway/SpendScope')({
	person: Schema.OptionFromOptional(UserId),
	range: SpendRange
}) {}
export const isSameScope = Schema.toEquivalence(SpendScope)

// The AI spend and what it covers, with the messages that fill them: the last one read stays until the one picked arrives.
export const usageFields = {highlight: Schema.String, usage: UsageRead, usageScope: SpendScope}
export const usageMessages = {
	PickRange: {range: SpendRange},
	Usage: {admin: Schema.Boolean, result: UsageRead, scope: SpendScope, viewer: UserId}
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

function slotAt(window: AiUsageWindow, index: number) {
	return DateTime.addDuration(window.range.from, Duration.times(window.range.size, index))
}

// When a slot starts, as the axis marks it: its hour within a day, else its day.
function slotTick(window: AiUsageWindow, range: SpendRange, index: number) {
	return inZone(slotAt(window, index), range === '24h' ? 'minute' : 'day')
}

// The same as a readout says it: a week has several slots a day, so each also says its hour.
function slotLabel(window: AiUsageWindow, range: SpendRange, index: number) {
	const tick = slotTick(window, range, index)
	return range === '7d' ? `${tick}, ${inZone(slotAt(window, index), 'minute')}` : tick
}

// What some apps spent in one slot, `~` before it when any of their calls there is estimated or missing its cost.
function slotFigure(apps: readonly AppSpend[], index: number, costUsd: number) {
	const costUncertain = Array.some(apps, app => Array.contains(app.uncertain, index))
	return figureText(spendFigure({...UseSum.initialValue, costUncertain, costUsd}))
}

// What the spend shows over its span: every call's, its chart slot by slot, oldest first, with its costliest slot, then each app's and each model's. A slot with no calls spent nothing.
function figuresOf(window: AiUsageWindow, range: SpendRange) {
	const apps = linesBy(window.routes, Struct.get('app'), appTitle)
	const spent = Record.fromIterableWith(window.apps, found =>
		Tuple.make(Option.getOrElse(found.app, Function.constant('')), found)
	)
	const points = Array.makeBy(
		pipe(window.range.from, DateTime.distance(window.range.to), Duration.toMillis) /
			Duration.toMillis(window.range.size),
		index => Number.sumAll(Array.map(window.apps, found => found.slots[index] ?? 0))
	)
	return {
		apps,
		// Each app's spend slot by slot, in the order of the apps, for one stacked bar a slot.
		bars: Array.map(apps, line => ({id: line.id, name: line.name, slots: spent[line.id]?.slots ?? []})),
		empty: Array.isReadonlyArrayEmpty(window.routes),
		// When the newest slot starts, which the web's chart ends on.
		latest: slotTick(window, range, Number.decrement(points.length)),
		models: linesBy(window.routes, modelOf, Function.identity),
		// The costliest slot, for the chart's readout: `peak $1.20 at 14:00`, or on a day for spans of days.
		peak: pipe(
			points,
			Array.map((value, index) => ({index, value})),
			Array.filter(slot => slot.value > 0),
			Array.match({
				onEmpty: () => Option.none<{readonly index: number; readonly value: number}>(),
				onNonEmpty: slots => Option.some(Array.max(slots, Order.mapInput(Order.Number, Struct.get('value'))))
			}),
			Option.map(
				slot => `peak ${slotFigure(window.apps, slot.index, slot.value)} at ${slotLabel(window, range, slot.index)}`
			)
		),
		// What each person's calls came to, by their id, in everyone's spend.
		people: Record.fromIterableWith(window.people, found => Tuple.make(found.person, figureText(spendFigure(found)))),
		points,
		providers: linesBy(window.routes, Struct.get('provider'), Function.identity),
		// What each slot spent and when, as the chart reads it out: `9 Dec $3.28`, then the apps that spent it.
		readouts: Array.map(points, (value, index) => ({
			label: slotLabel(window, range, index),
			parts: Array.flatMap(apps, line => {
				const found = spent[line.id]
				const part = found?.slots[index] ?? 0
				return Predicate.isNotUndefined(found) && part > 0
					? [{label: line.name, value: slotFigure([found], index, part)}]
					: []
			}),
			value: slotFigure(window.apps, index, value)
		})),
		routes: routesOf(window.routes),
		// Three slots named under the chart: eight hours, three days or ten apart.
		ticks: Array.makeBy(3, index => {
			const at = index * {'7d': 12, '24h': 8, '30d': 10}[range]
			return {at, label: slotTick(window, range, at)}
		}),
		total: lineOf('total', USAGE_WORDS.total, UseSum.combineAll(window.routes))
	}
}

// A page update that leaves the spend's read and span alone, such as answering a request, reuses its figures.
const figures = new WeakMap<
	AiUsageWindow,
	{readonly figures: ReturnType<typeof figuresOf>; readonly range: SpendRange}
>()

export function usageOf(window: AiUsageWindow, range: SpendRange) {
	const cached = figures.get(window)
	if (Predicate.isNotUndefined(cached) && cached.range === range) return cached.figures
	const found = figuresOf(window, range)
	figures.set(window, {figures: found, range})
	return found
}

export type Usage = ReturnType<typeof usageOf>

// What the spend shows from its read, once the read holds a window.
export function usageShown(read: UsageRead, range: SpendRange) {
	return Option.map(readValue(read), window => usageOf(window, range))
}
