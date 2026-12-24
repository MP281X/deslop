import {Array, DateTime, Function, Number, Option, Order, Record, String, Struct, pipe} from 'effect'

import {compactCountFormat, figureText, usdFigure} from '@deslop/components/format'
import {HOURS, Hour} from '@deslop/components/wall'
import {aiModelName} from '@deslop/runtime/shared/ai'

import {UseSum} from '#ai-metering/contract.ts'
import type {AiHour, AiUse} from '#ai-metering/contract.ts'

const HOUR = 3_600_000

// How far back the wall and the tool read: calls older than thirty days are swept.
export const MONTH_HOURS = 720

// Dollars to the cent, `~` before an estimated or incomplete sum. Calls whose price is not known, such as those of a model without a rate, are Unknown, never nothing.
export function spendText(use: AiUse) {
	if (use.costUncertain && use.costUsd === 0) return 'Unknown'
	// Grouping the same calls another way leaves sub-nanodollar roundoff that can tip a half cent.
	return `${use.costUncertain ? '~' : ''}${figureText(usdFigure(Number.round(use.costUsd, 10)))}`
}

export function tokensText(use: AiUse) {
	return `${use.tokensUncertain ? '~' : ''}${compactCountFormat.format(use.tokens)}`
}

// What the calls of each name came to, the most spent first, then the most tokens, then by name.
export function useBy(name: (call: AiHour) => string) {
	return (calls: readonly AiHour[]) =>
		pipe(
			calls,
			Array.groupBy(name),
			Record.toEntries,
			Array.map(entry => ({calls: entry[1], name: entry[0], use: UseSum.combineAll(entry[1])})),
			Array.sortBy(
				Order.mapInput(Order.flip(Order.Number), part => part.use.costUsd),
				Order.mapInput(Order.flip(Order.Number), part => part.use.tokens),
				Order.mapInput(Order.String, Struct.get('name'))
			)
		)
}

// What the calls came to by app, those that named none as `other`.
export const byApp = useBy(call => Option.getOrElse(call.app, Function.constant('other')))

// What the calls came to by model, as people name it: a dated snapshot counts with its model, and a call that named none is Other.
export function byModel(calls: readonly AiHour[]) {
	return pipe(
		calls,
		useBy(call =>
			pipe(
				call.model,
				Option.map(aiModelName),
				Option.filter(String.isNonEmpty),
				Option.getOrElse(Function.constant('Other'))
			)
		),
		Array.map(part => ({...part.use, name: part.name}))
	)
}

export function isToday(call: AiHour) {
	return call.ago < HOURS
}

// How many whole hours of the clock lie between.
export function hoursSince(at: DateTime.Utc, now: DateTime.Utc) {
	return Math.floor(DateTime.toEpochMillis(now) / HOUR) - Math.floor(DateTime.toEpochMillis(at) / HOUR)
}

// The most in one of the last day's hours, as `text` says it; none without a call.
export function peakOf(
	calls: readonly AiHour[],
	amount: (call: AiHour) => number,
	text: (hour: readonly AiHour[]) => string
) {
	return pipe(
		calls,
		Array.filter(isToday),
		Array.groupBy(call => `${call.ago}`),
		Record.values,
		Array.match({
			onEmpty: Option.none,
			onNonEmpty: hours =>
				Option.some(
					text(
						Array.max(
							hours,
							Order.mapInput(Order.Number, hour => Number.sumAll(Array.map(hour, amount)))
						)
					)
				)
		})
	)
}

// The last day's hours, the oldest first, each against what an hour with calls usually comes to: before that day, or in it when there was nothing earlier.
export function hoursOf(
	calls: readonly AiHour[],
	amount: (call: AiHour) => number,
	health: (hour: {readonly ago: number; readonly amount: number}) => Hour['health']
) {
	const used = pipe(
		calls,
		Array.groupBy(call => `${call.ago}`),
		Record.values,
		Array.map(found => ({ago: Array.headNonEmpty(found).ago, amount: Number.sumAll(Array.map(found, amount))}))
	)
	const earlier = Array.filter(used, hour => hour.ago >= HOURS)
	const usual = pipe(
		Array.isReadonlyArrayNonEmpty(earlier) ? earlier : used,
		found => Number.divide(Number.sumAll(Array.map(found, Struct.get('amount'))), found.length),
		Option.filter(average => average > 0),
		Option.getOrElse(Function.constant(1))
	)
	return Array.makeBy(HOURS, at => {
		const ago = Number.decrement(HOURS) - at
		const found = Array.findFirst(used, hour => hour.ago === ago)
		const much = Option.match(found, {
			onNone: Function.constant(0),
			// Calls that cost nothing still happened.
			onSome: hour => Number.max(0.1, Number.round(hour.amount / usual, 2))
		})
		const stands = health(Option.getOrElse(found, () => ({ago, amount: 0})))
		// The hours of a refusal reach high, however few calls they had.
		return Hour.make({health: stands, much: stands === 'broken' ? Number.max(2.2, much) : much})
	})
}
