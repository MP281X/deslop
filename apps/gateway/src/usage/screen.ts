import {
	Array,
	Boolean,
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
import {
	Figure,
	compactCountFormat,
	figureText,
	inZone,
	noneWithin,
	rangeLabel,
	usdFigure
} from '@deslop/components/format'
import {Range} from '@deslop/components/range'
import {aiModelName} from '@deslop/runtime/shared/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure, readValue} from '#reads'

import {AiUsageBucket, AiUsageWindow} from '#ai-metering/contract.ts'

export type UsageRead = typeof UsageRead.Type
export const UsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

// The AI spend over the span shown, everyone's for an admin, with the message that fills it.
// The bar's query, which every section's rows answer; it stays across sections until cleared.
export const usageFields = {query: Schema.String, usage: UsageRead}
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
	people: 'By person',
	spend: 'AI spend',
	tokens: 'tokens',
	total: 'Total'
} as const

// The spend's empty state over its span: `No AI calls in the last 30 d`.
export function noCallsWithin(range: Range) {
	return noneWithin('AI calls', rangeLabel(range))
}

// A recorded call may have tokens but no reported charge.
export function spendContext(usage: Usage, range: Range) {
	if (usage.empty) return noCallsWithin(range)
	return Option.getOrElse(usage.peak, () => `${usage.total.tokens} ${USAGE_WORDS.tokens}`)
}

// What some calls spent and counted. Either figure is uncertain when a call's own is estimated or missing.
type Use = {
	readonly cost: number
	readonly costUncertain: boolean
	readonly tokens: number
	readonly tokensUncertain: boolean
}

// Sums the figures; a sum is uncertain when any part is.
const UseSum = Struct.makeReducer<Use>({
	cost: Number.ReducerSum,
	costUncertain: Boolean.ReducerOr,
	tokens: Number.ReducerSum,
	tokensUncertain: Boolean.ReducerOr
})

function useOf(buckets: readonly AiUsageBucket[]) {
	return UseSum.combineAll(
		Array.map(buckets, bucket => ({
			cost: bucket.costUsd,
			costUncertain: AiUsageBucket.uncertain(bucket),
			// Rows whose count nobody reported are left out of the sum, which is then a floor.
			tokens: Option.getOrElse(bucket.tokens, Function.constant(0)),
			tokensUncertain: bucket.unknownTokenRows > 0
		}))
	)
}

// Dollars to the cent, `~` before an estimated or incomplete sum.
function spendFigure(use: Use) {
	// Grouping the same calls another way leaves sub-nanodollar roundoff that can tip a half cent.
	const figure = usdFigure(Number.round(use.cost, 10))
	return use.costUncertain
		? Figure.make({prefix: `~${figure.prefix}`, slot: figure.slot, unit: figure.unit, value: figure.value})
		: figure
}

// One line of the spend: what an app, a model, a person or every call spent and counted, `~` marking an uncertain figure, and its share of the whole.
export type UsageLine = {
	readonly id: string
	readonly name: string
	// Its part of every call's spend, from 0 to 1, as the bar beside its figure.
	readonly share: number
	readonly spend: Figure
	readonly tokens: string
}

function lineOf(id: string, name: string, use: Use, whole: number) {
	const tokens = compactCountFormat.format(use.tokens)
	return {
		id,
		name,
		share: whole > 0 ? Number.clamp(use.cost / whole, {maximum: 1, minimum: 0}) : 0,
		spend: spendFigure(use),
		tokens: use.tokensUncertain ? `~${tokens}` : tokens
	} satisfies UsageLine
}

// The most spent first, then the most tokens, then by name, so a line keeps its place while its figures hold.
const BY_USE = Order.combineAll<{readonly id: string; readonly use: Use}>([
	Order.mapInput(Order.flip(Order.Number), part => part.use.cost),
	Order.mapInput(Order.flip(Order.Number), part => part.use.tokens),
	Order.mapInput(Order.String, Struct.get('id'))
])

// Each name the calls carry as a line, the calls that carry none last as Other.
function linesBy(
	buckets: readonly AiUsageBucket[],
	whole: number,
	name: (bucket: AiUsageBucket) => Option.Option<string>,
	label: (id: string) => string
) {
	const named = Array.flatMap(buckets, bucket => Option.toArray(Option.map(name(bucket), id => ({bucket, id}))))
	const unnamed = Array.filter(buckets, bucket => Option.isNone(name(bucket)))
	return [
		...pipe(
			named,
			Array.groupBy(Struct.get('id')),
			Record.toEntries,
			Array.map(entry => ({id: entry[0], use: useOf(Array.map(entry[1], Struct.get('bucket')))})),
			Array.sort(BY_USE),
			Array.map(part => lineOf(part.id, label(part.id), part.use, whole))
		),
		...(Array.isReadonlyArrayNonEmpty(unnamed) ? [lineOf('', USAGE_WORDS.other, useOf(unnamed), whole)] : [])
	]
}

// An app by the title its manifest gives it, such as OPM; one Gateway does not list by its words, as `my-app` reads My App.
export function appTitle(app: string) {
	if (Schema.is(Schema.Literals(APP_NAMES))(app)) return APP_TITLES[app]
	return pipe(String.split(app, '-'), Array.map(String.capitalize), Array.join(' '))
}

// What the spend shows over its span: every call's, its chart slot by slot, oldest first, with its costliest slot, then each app's, each model's and, for an admin, each person's by their account. A slot with no calls spent nothing; one person's calls need no line of their own.
function figuresOf(window: AiUsageWindow, range: Range) {
	const total = useOf(window.report.series)
	const size = Number.max(1, Duration.toMillis(window.range.size))
	const from = DateTime.toEpochMillis(window.range.from)
	const bySlot = Array.groupBy(window.report.series, bucket =>
		String.String(Math.floor((DateTime.toEpochMillis(bucket.at) - from) / size))
	)
	const points = pipe(
		(DateTime.toEpochMillis(window.range.to) - from) / size,
		Number.round(0),
		Number.max(1),
		Array.makeBy(index => Number.sumAll(Array.map(bySlot[String.String(index)] ?? [], Struct.get('costUsd'))))
	)
	const people = linesBy(window.report.series, total.cost, bucket => Option.some(bucket.owner), Function.identity)
	return {
		apps: linesBy(window.report.series, total.cost, Struct.get('app'), appTitle),
		empty: Array.isReadonlyArrayEmpty(window.report.series),
		models: linesBy(
			window.report.series,
			total.cost,
			bucket => pipe(bucket.model, Option.map(aiModelName), Option.filter(String.isNonEmpty)),
			Function.identity
		),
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
				slot =>
					`peak ${figureText(usdFigure(slot.value))} at ${inZone(
						DateTime.addDuration(window.range.from, Duration.times(window.range.size, slot.index)),
						range === '7d' || range === '30d' ? 'day' : 'minute'
					)}`
			)
		),
		people: people.length > 1 ? people : [],
		points,
		total: lineOf('total', USAGE_WORDS.total, total, total.cost)
	}
}

// A page update that leaves the spend's read and span alone, such as answering a request, reuses its figures.
const figures = new WeakMap<AiUsageWindow, {readonly figures: ReturnType<typeof figuresOf>; readonly range: Range}>()

// The spend over its span, each person's line by the name `personName` gives their account.
export function usageOf(window: AiUsageWindow, range: Range, personName: (owner: UserId) => string) {
	const cached = figures.get(window)
	const found = Predicate.isNotUndefined(cached) && cached.range === range ? cached.figures : figuresOf(window, range)
	if (found !== cached?.figures) figures.set(window, {figures: found, range})
	return {...found, people: Array.map(found.people, line => ({...line, name: personName(UserId.make(line.id))}))}
}

export type Usage = ReturnType<typeof usageOf>

// What the spend shows from its read, once the read holds a window.
export function usageShown(read: UsageRead, range: Range, personName: (owner: UserId) => string) {
	return Option.map(readValue(read), window => usageOf(window, range, personName))
}
