import {Array, DateTime, Duration, MutableHashMap, Number, Option, Predicate, Schema, String, pipe} from 'effect'

// A content hash or id, such as a commit, a trace id or a digest: hex with at least one letter, so a long number such as a nanosecond time stays whole, alone or after its algorithm's name, or a UUID.
const HASH = /^(?<algorithm>[a-z0-9]+:)?(?:(?=[0-9]*[a-f])[0-9a-f]{16,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iu

// Each step of a compact count, the largest first.
const COMPACT_STEPS = [
	{size: 1e12, suffix: 'T'},
	{size: 1e9, suffix: 'B'},
	{size: 1e6, suffix: 'M'},
	{size: 1e3, suffix: 'K'}
]

// One English form for what a person reads on the web and the iPhone: dates day first on a 24-hour clock ("21 Oct", "15:28"), numbers grouped ("1,234", "$1.23").
const NUMBERS = 'en'

const DATE_KINDS = {
	day: {day: 'numeric', month: 'short'},
	dayWithYear: {day: 'numeric', month: 'short', year: 'numeric'},
	millisecond: {fractionalSecondDigits: 3, hour: '2-digit', hourCycle: 'h23', minute: '2-digit', second: '2-digit'},
	minute: {hour: '2-digit', hourCycle: 'h23', minute: '2-digit'},
	month: {month: 'short', year: 'numeric'},
	second: {hour: '2-digit', hourCycle: 'h23', minute: '2-digit', second: '2-digit'},
	weekday: {day: 'numeric', month: 'short', weekday: 'short'},
	year: {year: 'numeric'}
} satisfies Record<DateKind, Intl.DateTimeFormatOptions>
const dateFormats = MutableHashMap.empty<readonly [string, DateKind], Intl.DateTimeFormat>()

export type ClockUnit = typeof ClockUnit.Type
export const ClockUnit = Schema.Literals(['millisecond', 'minute', 'second'])
export type DateKind = typeof DateKind.Type
export const DateKind = Schema.Union([ClockUnit, Schema.Literals(['day', 'dayWithYear', 'month', 'weekday', 'year'])])

// A hash shown as GitHub shows a commit: its first seven characters, which are unique enough to read and compare. Search, links and copies keep the whole value; any other text is unchanged.
export function shortHash(value: string) {
	const found = HASH.exec(value)
	if (Predicate.isNull(found)) return value
	const algorithm = found.groups?.['algorithm'] ?? ''
	return `${algorithm}${String.slice(value, algorithm.length, algorithm.length + 7)}`
}

export const countFormat = new Intl.NumberFormat(NUMBERS, {maximumFractionDigits: 0})

// A count with its noun, such as `1 note` or `1,204 notes`.
export function countOf(count: number, singular: string, plural: string) {
	return `${countFormat.format(count)} ${count === 1 ? singular : plural}`
}

// A count for a line of several, such as a list's subtitle: none leaves it out.
export function countPart(count: number, singular: string, plural: string) {
	return count === 0 ? '' : countOf(count, singular, plural)
}
export const fractionFormat = new Intl.NumberFormat(NUMBERS, {maximumFractionDigits: 1})
// A count that may run large: "980", "1.2K", "3.4M". Hermes has no compact notation, so the step is chosen here; a count that rounds up to the next step takes it, as "1M" for 999,990.
export const compactCountFormat = {
	format: (value: number) =>
		pipe(
			COMPACT_STEPS,
			Array.findFirst(step => Math.abs(value) >= step.size * 0.99995),
			Option.match({
				onNone: () => fractionFormat.format(value),
				onSome: step => `${fractionFormat.format(value / step.size)}${step.suffix}`
			})
		)
}
const usd = new Intl.NumberFormat(NUMBERS, {
	currency: 'USD',
	maximumFractionDigits: 2,
	minimumFractionDigits: 2,
	style: 'currency'
})

// A UTC instant reads in this device's zone; a zoned one in its own, such as a station's.
function dateFormat(at: DateTime.DateTime, kind: DateKind) {
	const zone = pipe(
		at,
		Option.liftPredicate(DateTime.isZoned),
		Option.match({onNone: DateTime.zoneMakeLocal, onSome: zoned => zoned.zone}),
		DateTime.zoneToString
	)
	const key = [zone, kind] as const
	return pipe(
		dateFormats,
		MutableHashMap.get(key),
		Option.getOrElse(() => {
			// oxlint-disable-next-line @deslop/lint/no-restricted-syntax -- The one place a date format is built, so every view reads the same form.
			const format = new Intl.DateTimeFormat('en-GB', {...DATE_KINDS[kind], timeZone: zone})
			MutableHashMap.set(dateFormats, key, format)
			return format
		})
	)
}

// The date or time of day in the instant's zone: "15:28" (to the second or millisecond where a trace needs it), "Nov 2026", "Fri 4 Dec" for a feed title.
export function inZone(at: DateTime.DateTime, kind: DateKind) {
	return dateFormat(at, kind).format(DateTime.toEpochMillis(at))
}

// How long ago, in its largest whole unit: "now" within the first minute, then "5m", "3h", "2d".
export function ageOf(since: DateTime.DateTime, now: DateTime.DateTime) {
	const minutes = Number.max(0, Math.floor(Duration.toMinutes(DateTime.distance(since, now))))
	if (minutes < 1) return 'now'
	if (minutes < 60) return `${minutes}m`
	if (minutes < 1440) return `${Math.floor(minutes / 60)}h`
	return `${Math.floor(minutes / 1440)}d`
}

// A measured span: "120 ms", "1.5 s", "42 s", "3 min", "1.2 h". Each bound sits where rounding would reach the next unit, so 59.6 s reads 1 min, not 60 s.
export function durationOf(duration: Duration.Duration) {
	const ms = Duration.toMillis(duration)
	if (ms < 999.5) return `${Number.round(ms, 0)} ms`
	if (ms < 9950) return `${Number.round(ms / 1000, 1)} s`
	if (ms < 59_500) return `${Number.round(ms / 1000, 0)} s`
	if (ms < 3_570_000) return `${Number.round(ms / 60_000, 0)} min`
	return `${Number.round(ms / 3_600_000, 1)} h`
}

// The time of day at a place, by its IANA zone: "15:28" at a station.
export function clockIn(at: DateTime.Utc, timeZone: string, unit: ClockUnit = 'minute') {
	return inZone(DateTime.makeZonedUnsafe(at, {timeZone}), unit)
}

// Whether both fall on one calendar day, in the first one's zone: this device's for a UTC instant, its own for a zoned one.
export function isSameDay(at: DateTime.DateTime, other: DateTime.DateTime) {
	const day = dateFormat(at, 'dayWithYear')
	return day.format(DateTime.toEpochMillis(at)) === day.format(DateTime.toEpochMillis(other))
}

// A day: "21 Oct" this year, "21 Oct 2025" in another.
export function dayOf(at: DateTime.DateTime, now: DateTime.DateTime) {
	const year = dateFormat(at, 'year')
	if (year.format(DateTime.toEpochMillis(at)) === year.format(DateTime.toEpochMillis(now))) {
		return inZone(at, 'day')
	}
	return inZone(at, 'dayWithYear')
}

export function percentOf(value: number) {
	return `${fractionFormat.format(value)}%`
}

// Dollars to the cent; a cost too small to round to a cent still reads as more than nothing.
export function usdOf(value: number) {
	if (value > 0 && value < 0.01) return '<$0.01'
	return usd.format(value)
}
