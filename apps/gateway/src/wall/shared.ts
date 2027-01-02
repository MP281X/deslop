import {
	Array,
	DateTime,
	Duration,
	Filter,
	Function,
	Number,
	Option,
	Order,
	Predicate,
	Record,
	String,
	Struct,
	pipe
} from 'effect'

import {dayOf as dateOf, usdOf} from '@deslop/components/format'
import {RANGE_DURATIONS} from '@deslop/components/range'
import {HOURS, Hour, TilePart} from '@deslop/components/wall'

import type {UseRange} from './contract.ts'

import {SNAPSHOT_DATE, UseSum} from '#ai-metering/contract.ts'
import type {AiHour, AiModelId, AiUse} from '#ai-metering/contract.ts'

const HOUR = 3_600_000
// A hyphen between two numbers of one version, as Claude writes 5.5 as `5-5`.
const VERSION_HYPHEN = /(?<=(?:^|-)\d{1,2}(?:\.\d+)*)-(?=\d{1,2}(?:\.\d+)*(?:-|$))/gu

// How many hours one step of a range's line stands for.
const STEP_HOURS: Record.ReadonlyRecord<UseRange, number> = {'7d': 6, '24h': 1, '30d': 24}
// How far back the wall and the tool read: calls older than thirty days are swept.
export const MONTH_HOURS = 720

// Whether anything is known of what calls cost.
export function isPriced(use: AiUse) {
	return use.costUsd > 0 || !use.costUncertain
}

// Dollars to the cent, `~` before an estimated or incomplete sum of a cent or more. Calls whose price is not known, such as those of a model without a rate, are Unknown, never nothing.
export function spendText(use: AiUse) {
	if (!isPriced(use)) return 'Unknown'
	// Grouping the same calls another way leaves sub-nanodollar roundoff that can tip a half cent.
	const text = usdOf(Number.round(use.costUsd, 10))
	return use.costUncertain && !String.startsWith(text, '<') ? `~${text}` : text
}

// Whether calls came to nothing: none were made, or all of them were free.
export function isFree(use: AiUse) {
	return use.costUsd === 0 && !use.costUncertain
}

// A model as people name it, from the id a provider reports, so no view shows an id: `anthropic/claude-haiku-5-5-20261001` reads Claude Haiku 5.5, `gemini-3.5-flash-lite` Gemini 3.5 Flash Lite.
export function aiModelName(id: AiModelId) {
	return pipe(
		String.split(String.toLowerCase(id), '/'),
		Array.lastNonEmpty,
		String.replace(SNAPSHOT_DATE, ''),
		String.replaceAll(VERSION_HYPHEN, '.'),
		String.split('-'),
		Array.filter(String.isNonEmpty),
		Array.map(String.capitalize),
		Array.join(' ')
	)
}

// What the calls of each name came to, the most spent first, then the most tokens, then by name.
export function useBy(name: (call: AiHour) => string) {
	return (calls: readonly AiHour[]) =>
		pipe(
			calls,
			Array.groupBy(name),
			Record.toEntries,
			Array.map(entry => ({...UseSum.combineAll(entry[1]), calls: entry[1], name: entry[0]})),
			Array.sortBy(
				Order.mapInput(Order.flip(Order.Number), Struct.get('costUsd')),
				Order.mapInput(Order.flip(Order.Number), Struct.get('tokens')),
				Order.mapInput(Order.String, Struct.get('name'))
			)
		)
}

// The app that made a call, `other` where it named none.
export function appOf(call: AiHour) {
	return Option.getOrElse(call.app, Function.constant('other'))
}

// What the calls came to by app.
export const byApp = useBy(appOf)

// What the calls came to by model, as people name it: a dated snapshot counts with its model, and a call that named none is Other.
export const byModel = useBy(call =>
	pipe(
		call.model,
		Option.map(aiModelName),
		Option.filter(String.isNonEmpty),
		Option.getOrElse(Function.constant('Other'))
	)
)

function shareOf(cost: number, whole: number) {
	return whole > 0 ? cost / whole : 0
}

// Thirty days of calls as one number over its days, the oldest first, the one that cost most at full height.
export function monthOf(calls: readonly AiHour[], now: DateTime.Utc) {
	const byDay = Array.groupBy(calls, call => `${Math.floor(call.ago / HOURS)}`)
	const days = Array.reverse(Array.makeBy(MONTH_HOURS / HOURS, ago => byDay[`${ago}`] ?? Array.empty<AiHour>()))
	const costs = Array.map(days, day => UseSum.combineAll(day).costUsd)
	const most = Array.reduce(costs, 0, Number.max)
	const peakAt = Hour.peakIndex(Array.map(costs, Option.some))
	return {
		figure: spendText(UseSum.combineAll(calls)),
		from: Option.some(dateOf(DateTime.subtract(now, {hours: Number.decrement(MONTH_HOURS)}), now)),
		hours: Array.map(days, (day, at) => {
			const cost = costs[at] ?? 0
			const isPeak = Option.contains(peakAt, at)
			// These 24 hours touch two dates: the peak names the one of its dearest hour, any other that of its middle.
			const dearest = isPeak
				? pipe(
						day,
						Array.groupBy(call => `${call.ago}`),
						Record.values,
						Array.map(found => ({ago: Array.headNonEmpty(found).ago, costUsd: UseSum.combineAll(found).costUsd})),
						Array.sortBy(
							Order.mapInput(Order.Number, Struct.get('costUsd')),
							Order.mapInput(Order.flip(Order.Number), Struct.get('ago'))
						),
						Array.last
					)
				: Option.none()
			const middle = (Number.decrement(days.length) - at) * HOURS + 12
			return Hour.make({
				// Floored to the clock hour so idle walls stay equal.
				at: Option.some(
					Hour.clockAt(now, Option.match(dearest, {onNone: Function.constant(middle), onSome: Struct.get('ago')}))
				),
				health: 'fine',
				// A day whose calls cost nothing still stands out from one without any.
				much: Array.isReadonlyArrayEmpty(day) ? 0 : Hour.full(shareOf(cost, most)),
				peak: isPeak,
				value: Array.isReadonlyArrayEmpty(day) ? Option.none() : Option.some(spendText(UseSum.combineAll(day)))
			})
		}),
		words: '30 days'
	}
}

// The tool and its picture share these sums, even if a call arrives or expires while the picture is drawn.
export function costsOver(calls: readonly AiHour[], range: UseRange, span = RANGE_DURATIONS[range]) {
	const hours = STEP_HOURS[range]
	const byStep = Array.groupBy(calls, call => `${Math.floor(call.ago / hours)}`)
	return Array.reverse(
		Array.makeBy(Math.ceil(Duration.toHours(span) / hours), ago => {
			const use = UseSum.combineAll(byStep[`${ago}`] ?? [])
			return Option.liftPredicate(use.costUsd, () => isPriced(use))
		})
	)
}

export function costSteps(costs: readonly Option.Option<number>[]) {
	const most = pipe(costs, Array.getSomes, Array.reduce(0, Number.max))
	return Array.map(costs, cost => ({
		reach: Option.map(cost, value => (value > 0 ? Number.max(0.05, shareOf(value, most)) : 0))
	}))
}

// What each of these took of all they spent together, without those that took nothing.
export function partsOf(
	uses: ReturnType<typeof byModel>,
	face: (use: ReturnType<typeof byModel>[number]) => {readonly mark: TilePart['mark']; readonly name: string}
) {
	const whole = UseSum.combineAll(uses).costUsd
	return pipe(
		uses,
		Array.filter(Predicate.not(isFree)),
		Array.map(use => TilePart.make({...face(use), share: shareOf(use.costUsd, whole), value: spendText(use)}))
	)
}

export function inLastDay(call: AiHour) {
	return call.ago < HOURS
}

// How many whole hours of the clock lie between.
export function hoursSince(at: DateTime.Utc, now: DateTime.Utc) {
	return Math.floor(DateTime.toEpochMillis(now) / HOUR) - Math.floor(DateTime.toEpochMillis(at) / HOUR)
}

// The last day of what a tile counts: its hours, the oldest first, each against what an hour with calls usually comes to, before that day or in it when there was nothing earlier, and the most in one of them, as `text` says it.
export function dayOf(
	calls: readonly AiHour[],
	options: {
		readonly amount: (call: AiHour) => number
		readonly health: (hour: {readonly ago: number; readonly amount: number}) => Hour['health']
		readonly label: string
		readonly now: DateTime.Utc
		readonly text: (hour: readonly AiHour[]) => string
	}
) {
	const used = pipe(
		calls,
		Array.groupBy(call => `${call.ago}`),
		Record.values,
		Array.map(found => ({
			ago: Array.headNonEmpty(found).ago,
			amount: Number.sumAll(Array.map(found, options.amount)),
			calls: found
		}))
	)
	const [day, earlier] = Array.partition(
		used,
		Filter.fromPredicate(hour => hour.ago < HOURS)
	)
	const usual = pipe(
		Array.isReadonlyArrayNonEmpty(earlier) ? earlier : used,
		found => Number.divide(Number.sumAll(Array.map(found, Struct.get('amount'))), found.length),
		Option.filter(average => average > 0),
		Option.getOrElse(Function.constant(1))
	)
	const byHour = Array.makeBy(HOURS, at => {
		const ago = Number.decrement(HOURS) - at
		return {ago, found: Array.findFirst(day, hour => hour.ago === ago)}
	})
	const peakAt = Hour.peakIndex(Array.map(byHour, entry => Option.map(entry.found, Struct.get('amount'))))
	return {
		counted: Option.some({
			label: options.label,
			peak: pipe(
				peakAt,
				Option.flatMap(at => Array.get(byHour, at)),
				Option.flatMap(Struct.get('found')),
				Option.map(hour => options.text(hour.calls))
			)
		}),
		hours: Array.map(byHour, (entry, at) => {
			const much = Option.match(entry.found, {
				onNone: Function.constant(0),
				// Calls that cost nothing still happened.
				onSome: hour => Number.max(0.1, Number.round(hour.amount / usual, 2))
			})
			const stands = options.health(Option.getOrElse(entry.found, () => ({ago: entry.ago, amount: 0})))
			// The hours of a refusal reach high, however few calls they had.
			return Hour.make({
				at: Option.some(Hour.clockAt(options.now, entry.ago)),
				health: stands,
				much: stands === 'broken' ? Number.max(2.2, much) : much,
				peak: Option.contains(peakAt, at),
				value: Option.map(entry.found, hour => options.text(hour.calls))
			})
		})
	}
}
