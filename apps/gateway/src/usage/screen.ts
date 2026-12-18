import {Array, Boolean, Function, Number, Option, Order, Record, Schema, String, Struct, pipe} from 'effect'

import {AsyncResult} from 'effect/reactivity'

import {APP_NAMES, APP_TITLES} from '@deslop/components/apps'
import {compactCountFormat, figureText, noneWithin, rangeLabel, usdFigure} from '@deslop/components/format'
import {aiModelName} from '@deslop/runtime/shared/ai'
import {UserId} from '@deslop/runtime/shared/auth'

import {GatewayReadFailure, REQUEST_WINDOW, readValue} from '#reads'

import {AiUsageBucket, AiUsageWindow} from '#ai-metering/contract.ts'

export type UsageRead = typeof UsageRead.Type
export const UsageRead = AsyncResult.Schema({error: GatewayReadFailure, success: AiUsageWindow})

// The viewer's AI spend over the request window, with the message that fills it.
export const usageFields = {usage: UsageRead}
export const usageMessages = {Usage: {result: UsageRead, viewer: UserId}}

// What Usage says, on the web and the iPhone.
export const USAGE_WORDS = {
	apps: 'By app',
	empty: noneWithin('AI calls', rangeLabel(REQUEST_WINDOW)),
	models: 'By model',
	// Calls that named no app or no model.
	other: 'Other',
	range: `Last ${rangeLabel(REQUEST_WINDOW)}`,
	tokens: 'tokens',
	total: 'Total'
} as const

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

// One line of Usage: what an app, a model or every call spent and counted, `~` marking an uncertain figure.
export type UsageLine = {readonly id: string; readonly name: string; readonly spend: string; readonly tokens: string}

function lineOf(id: string, name: string, use: Use) {
	// Grouping the same calls another way leaves sub-nanodollar roundoff that can tip a half cent.
	const spend = figureText(usdFigure(Number.round(use.cost, 10)))
	const tokens = compactCountFormat.format(use.tokens)
	return {
		id,
		name,
		spend: use.costUncertain ? `~${spend}` : spend,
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
			Array.map(part => lineOf(part.id, label(part.id), part.use))
		),
		...(Array.isReadonlyArrayNonEmpty(unnamed) ? [lineOf('', USAGE_WORDS.other, useOf(unnamed))] : [])
	]
}

// An app by the title its manifest gives it, such as OPM; one Gateway does not list by its words, as `my-app` reads My App.
export function appTitle(app: string) {
	if (Schema.is(Schema.Literals(APP_NAMES))(app)) return APP_TITLES[app]
	return pipe(String.split(app, '-'), Array.map(String.capitalize), Array.join(' '))
}

// The window's spend and tokens: every call's, then each app's and each model's, a model by its name, so ids of one model, such as a dated snapshot, share its line.
export function usageOf(window: AiUsageWindow) {
	return {
		apps: linesBy(window.report.series, Struct.get('app'), appTitle),
		empty: Array.isReadonlyArrayEmpty(window.report.series),
		models: linesBy(
			window.report.series,
			bucket => pipe(bucket.model, Option.map(aiModelName), Option.filter(String.isNonEmpty)),
			Function.identity
		),
		total: lineOf('total', USAGE_WORDS.total, useOf(window.report.series))
	}
}

// What the Usage page shows from its read, once the read holds a window.
export function usageShown(read: UsageRead) {
	return Option.map(readValue(read), usageOf)
}
