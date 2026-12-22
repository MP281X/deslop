import {
	Array,
	DateTime,
	Duration,
	Function,
	MutableHashMap,
	MutableRef,
	Number,
	Option,
	Predicate,
	Schema,
	String,
	pipe
} from 'effect'

// A content hash or id, such as a commit, a trace id or a digest: hex with at least one letter, so a long number such as a nanosecond time stays whole, alone or after its algorithm's name, or a UUID.
const HASH = /^(?<algorithm>[a-z0-9]+:)?(?:(?=[0-9]*[a-f])[0-9a-f]{16,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iu

// The space between a number and its unit, such as `2 h 03 min` or `25 %`: a line wraps around a figure, never inside it, on every surface.
const UNIT_SPACE = '\u00a0'

// Each step of a compact count, the largest first.
const COMPACT_STEPS = [
	{size: 1e12, suffix: 'T'},
	{size: 1e9, suffix: 'B'},
	{size: 1e6, suffix: 'M'},
	{size: 1e3, suffix: 'K'}
]

// Each unit a window's compact token takes, the largest first, as a range's id names it: `7d`, `3h`, `5m`.
const WINDOW_STEPS: Array.NonEmptyReadonlyArray<{readonly minutes: number; readonly unit: string}> = [
	{minutes: 1440, unit: 'd'},
	{minutes: 60, unit: 'h'},
	{minutes: 1, unit: 'm'}
]

// One English form for what a person reads on the web and the iPhone: dates day first on a 24-hour clock ("21 Oct", "15:28"), numbers grouped ("1,234", "$1.23").
const NUMBERS = 'en'

const DATE_KINDS = {
	date: {day: 'numeric', month: 'long', weekday: 'long'},
	day: {day: 'numeric', month: 'short'},
	dayWithYear: {day: 'numeric', month: 'short', year: 'numeric'},
	millisecond: {fractionalSecondDigits: 3, hour: '2-digit', hourCycle: 'h23', minute: '2-digit', second: '2-digit'},
	minute: {hour: '2-digit', hourCycle: 'h23', minute: '2-digit'},
	month: {month: 'short', year: 'numeric'},
	second: {hour: '2-digit', hourCycle: 'h23', minute: '2-digit', second: '2-digit'},
	weekday: {day: 'numeric', month: 'short', weekday: 'short'},
	year: {year: 'numeric'}
} satisfies Record<DateKind, Intl.DateTimeFormatOptions>
// The kinds that write a month short, which reads as its first three letters.
const SHORT_MONTHS: readonly DateKind[] = ['day', 'dayWithYear', 'month', 'weekday']
// Keyed by zone and kind as one string, so a redraw's hundreds of dates look their format up without hashing a structure each.
const dateFormats = MutableHashMap.empty<`${string} ${DateKind}`, Intl.DateTimeFormat>()
// This device's zone, read at most once a second: reading it builds an Intl format, which costs more than the date it writes, and a redraw writes hundreds. A zone changed by travel shows on the next redraw after it.
const localZone = MutableRef.make({at: -Infinity, zone: ''})
// How long a zone read stands: a second, longer than any redraw on a slow phone, so one redraw reads it once, never once per frame it spans.
const ZONE_HOLD_MS = 1000

export type ClockUnit = typeof ClockUnit.Type
export const ClockUnit = Schema.Literals(['millisecond', 'minute', 'second'])
export type DateKind = typeof DateKind.Type
export const DateKind = Schema.Union([
	ClockUnit,
	Schema.Literals(['date', 'day', 'dayWithYear', 'month', 'weekday', 'year'])
])

// A hash shown as GitHub shows a commit: its first seven characters, which are unique enough to read and compare. Search, links and copies keep the whole value; any other text is unchanged.
export function shortHash(value: string) {
	const found = HASH.exec(value)
	if (Predicate.isNull(found)) return value
	const algorithm = found.groups?.['algorithm'] ?? ''
	return `${algorithm}${String.slice(value, algorithm.length, algorithm.length + 7)}`
}

export const countFormat = new Intl.NumberFormat(NUMBERS, {maximumFractionDigits: 0})

// The noun a count takes, for a surface that sets the figure apart from it: `note` for one, `notes` for any other count.
export function nounOf(count: number, singular: string, plural: string) {
	return count === 1 ? singular : plural
}

// A count with its noun, such as `1 note` or `1,204 notes`.
export function countOf(count: number, singular: string, plural: string) {
	return `${countFormat.format(count)} ${nounOf(count, singular, plural)}`
}

// How often something happened, in words up to two: "once", "twice", "3 times".
export function timesOf(count: number) {
	if (count === 1) return 'once'
	if (count === 2) return 'twice'
	return countOf(count, 'time', 'times')
}

// Names as a sentence lists them, such as `SA501 and SA502` or `SA501, SA502, and SA503`. Hermes on the iPhone has no Intl.ListFormat.
export function listOf(names: readonly string[]) {
	return Array.matchRight(names, {
		onEmpty: Function.constant(''),
		onNonEmpty: (init, last) =>
			init.length < 2 ? Array.join([...init, last], ' and ') : `${Array.join(init, ', ')}, and ${last}`
	})
}

// A count for a line of several, such as a list's subtitle: none leaves it out.
export function countPart(count: number, singular: string, plural: string) {
	return count === 0 ? '' : countOf(count, singular, plural)
}
// An axis can span a fraction of a percent or a few megabytes expressed in GB.
export const tickFormat = new Intl.NumberFormat(NUMBERS, {maximumSignificantDigits: 3})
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

// A UTC instant reads in this device's zone; a zoned one in its own, such as a station's.
function dateFormat(at: DateTime.DateTime, kind: DateKind) {
	const zone = pipe(
		at,
		Option.liftPredicate(DateTime.isZoned),
		Option.match({
			onNone: () => {
				const now = performance.now()
				const known = MutableRef.get(localZone)
				if (now - known.at < ZONE_HOLD_MS) return known.zone
				const local = DateTime.zoneToString(DateTime.zoneMakeLocal())
				MutableRef.set(localZone, {at: now, zone: local})
				return local
			},
			onSome: zoned => DateTime.zoneToString(zoned.zone)
		})
	)
	const key = `${zone} ${kind}` as const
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

// The date or time of day in the instant's zone: "15:28" (to the second or millisecond where a trace needs it), "Nov 2026", "Fri 4 Dec" for a feed title, "Monday 23 November" for a date in full.
export function inZone(at: DateTime.DateTime, kind: DateKind) {
	// A short month is its first three letters on every engine: V8's British English writes September `Sept` where the iPhone writes `Sep`.
	return pipe(
		dateFormat(at, kind).formatToParts(DateTime.toEpochMillis(at)),
		Array.map(part =>
			Array.contains(SHORT_MONTHS, kind) && part.type === 'month' ? String.slice(part.value, 0, 3) : part.value
		),
		Array.join('')
	)
}

// A number and its unit, joined by a no-break space so a line never splits them: `5 min`.
function withUnit(value: number | string, unit: string) {
	return `${value}${UNIT_SPACE}${unit}`
}

// A stretch of time in its largest whole unit, as one compact token with no space, as a range names its span: "5m", "3h", "7d", as a window such as "the last 7d" reads.
export function windowOf(span: Duration.Duration) {
	const minutes = Number.max(0, Math.floor(Duration.toMinutes(span)))
	const step = pipe(
		WINDOW_STEPS,
		Array.findFirst(found => minutes >= found.minutes),
		Option.getOrElse(() => Array.lastNonEmpty(WINDOW_STEPS))
	)
	return `${Math.floor(minutes / step.minutes)}${step.unit}`
}

// How long ago, in its largest whole unit, as the compact token a range reads in: "now" within the first minute, then "5m", "3h", "2d".
export function ageOf(since: DateTime.DateTime, now: DateTime.DateTime) {
	const distance = DateTime.distance(since, now)
	return Duration.toMinutes(distance) < 1 ? 'now' : windowOf(distance)
}

// How long ago as a sentence reads it: "Just now", "5m ago", "3h ago".
export function agoOf(since: DateTime.DateTime, now: DateTime.DateTime) {
	const age = ageOf(since, now)
	return age === 'now' ? 'Just now' : `${age} ago`
}

// A length of time as a timetable writes it: "45 min", "<1 min", then hours with two-digit minutes, "2 h 03 min".
export function spanOf(span: Duration.Duration) {
	const minutes = Number.max(0, Number.round(Duration.toMinutes(span), 0))
	if (minutes === 0 && Duration.isPositive(span)) return withUnit('<1', 'min')
	if (minutes < 60) return withUnit(minutes, 'min')
	return `${withUnit(Math.floor(minutes / 60), 'h')}${UNIT_SPACE}${withUnit(String.padStart(`${Number.remainder(minutes, 60)}`, 2, '0'), 'min')}`
}

// A number as the system shows it: the digits in ink, then the unit one step dimmer in a slot as wide as the column's widest unit, so a column's digits end on one edge. `prefix` sits before the digits with no gap, as `$`.
export class Figure extends Schema.Class<Figure, {readonly brand: unique symbol}>('components/Figure')({
	prefix: Schema.String,
	slot: Schema.Literals(['duration', 'memory', 'none', 'percent']),
	unit: Schema.String,
	value: Schema.String
}) {}

// The figure as plain text, for a surface that sets its own colours: a space before the unit, none after a prefix.
export function figureText(figure: Figure) {
	return `${figure.prefix}${figure.value}${String.isEmpty(figure.unit) ? '' : `${UNIT_SPACE}${figure.unit}`}`
}

// A share of a whole, to a tenth: "6.6 %", a whole share without one, "100 %", and "<0.1 %" for a share too small to read as more than nothing.
export function percentFigure(value: number) {
	return Figure.make({
		prefix: '',
		slot: 'percent',
		unit: '%',
		value: value > 0 && value < 0.05 ? '<0.1' : fractionFormat.format(Number.round(value, 1))
	})
}

// A capacity in gigabytes: to a tenth below 100, whole above, "433 GB", and in terabytes from 1,000 GB.
export function capacityFigure(gigabytes: number) {
	// A terabyte and more reads in terabytes, so a disk's size stays short enough for a narrow header: "1.8 TB".
	if (gigabytes >= 999.5) {
		return Figure.make({prefix: '', slot: 'memory', unit: 'TB', value: fractionFormat.format(gigabytes / 1000)})
	}
	return Figure.make({
		prefix: '',
		slot: 'memory',
		unit: 'GB',
		value: gigabytes < 99.95 ? gigabytes.toFixed(1) : countFormat.format(gigabytes)
	})
}

// Memory in megabytes: "86 MB", "<1 MB", then gigabytes as a capacity reads them from 1,000 MB: "5.4 GB", "150 GB".
export function memoryFigure(megabytes: number) {
	if (megabytes > 0 && megabytes < 1) return Figure.make({prefix: '', slot: 'memory', unit: 'MB', value: '<1'})
	if (megabytes < 999.5) {
		return Figure.make({prefix: '', slot: 'memory', unit: 'MB', value: countFormat.format(megabytes)})
	}
	return capacityFigure(megabytes / 1000)
}

// A measured span: "120 ms", "1.5 s", "42 s", "3 min", "1.2 h". Each bound sits where rounding would reach the next unit, so 59.6 s reads 1 min, not 60 s.
export function durationFigure(duration: Duration.Duration) {
	const ms = Duration.toMillis(duration)
	function figure(value: number, unit: string) {
		return Figure.make({prefix: '', slot: 'duration', unit, value: fractionFormat.format(value)})
	}
	if (ms > 0 && ms < 0.5) return Figure.make({prefix: '', slot: 'duration', unit: 'ms', value: '<1'})
	if (ms < 999.5) return figure(Number.round(ms, 0), 'ms')
	if (ms < 9950) return figure(Number.round(ms / 1000, 1), 's')
	if (ms < 59_500) return figure(Number.round(ms / 1000, 0), 's')
	if (ms < 3_570_000) return figure(Number.round(ms / 60_000, 0), 'min')
	return figure(Number.round(ms / 3_600_000, 1), 'h')
}

export function durationOf(duration: Duration.Duration) {
	return figureText(durationFigure(duration))
}

// Dollars to the cent, or to `digits` places; a cost too small to round still reads as more than nothing.
export function usdFigure(value: number, digits = 2) {
	const smallest = 10 ** -digits
	return Figure.make({
		prefix: value > 0 && value < smallest ? '<$' : '$',
		slot: 'none',
		unit: '',
		value: value > 0 && value < smallest ? smallest.toFixed(digits) : value.toFixed(digits)
	})
}

// A long identifier keeps both ends: the start says what it is, the end says which. `keep` counts the ellipsis.
export function middle(text: string, keep: number) {
	if (text.length <= keep) return text
	const head = Math.ceil(Number.decrement(keep) * 0.55)
	return `${String.slice(text, 0, head)}…${String.slice(text, text.length - (Number.decrement(keep) - head))}`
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
	return figureText(percentFigure(value))
}

// The word each state takes on every surface, so a state never reads two ways: a chip on the web, its row in an MCP view and its label on the iPhone. An app's own states, such as a span that passed, stay in its screen model.
export const STATUS = {
	cancelled: 'Cancelled',
	failed: 'Failed',
	idle: 'Idle',
	live: 'Live',
	new: 'New',
	reading: 'Reading',
	running: 'Running',
	starting: 'Starting',
	stopped: 'Stopped',
	stopping: 'Stopping',
	waiting: 'Waiting'
} as const

// What a pane whose first read failed is titled on every surface, by what it lists: “Couldn’t load notes”.
export function couldNotLoad(noun: string) {
	return `Couldn’t load ${noun}`
}

// A value on its way inside a row already drawn, such as a fact whose read is pending, on every surface; a list still to come draws its rows' shapes instead.
export const READING = 'Reading…'

// A thing on its way that takes the place it will fill, such as a chapter, a page or a ticket, on every surface: `Reading Chapter 30…`.
export function readingOf(thing: string) {
	return `Reading ${thing}…`
}

// Why a read is not there yet while its live connection opens again, on every surface.
export const RECONNECTING = 'Reconnecting…'

// What an app too old for its server says instead: only its update helps.
export function updateToRead(app: string) {
	return `Update ${app} to read this data`
}

// What an address or a chosen item that is gone says on every surface.
export const NOT_FOUND = 'Not found'

// The group a home leads with on every surface: what failed, warns or keeps restarting, such as Deploy's failed units or Scope's failing operations.
export const NEEDS_LOOK = 'Needs a look'

// An empty list as every surface words it, by the plural it would hold: "No exposures".
export function noneOf(plural: string) {
	return `No ${plural}`
}

// A list that fills over time and has nothing in it yet: "No people yet".
export function noneYetOf(plural: string) {
	return `No ${plural} yet`
}

// A search or filter that found nothing: "No matching saves".
export function noMatchOf(plural: string) {
	return `No matching ${plural}`
}

// What a list is titled while the search holds a query, in every app.
export const RESULTS = 'Results'

// A list's title: its own name, or Results while the search holds a query.
export function listTitle(name: string, query: string) {
	return String.isNonEmpty(String.trim(query)) ? RESULTS : name
}

// A search that found nothing for the words searched for: "No logs for “timeout”".
export function noneFor(plural: string, query: string) {
	return `No ${plural} for “${String.trim(query)}”`
}

// A range with nothing in it, by the span its id or `durationOf` names: "No runs in the last 1h".
export function noneWithin(plural: string, span: string) {
	return `No ${plural} in the last ${span}`
}

// JSON in plain ASCII, `è` as `\u00e8`, which reads back the same. iOS hands such a text to Swift as it is, where one accented letter would have it convert and compare the whole text, thousands of rows, on the thread that scrolls.
export function asciiJson(json: string) {
	return pipe(
		json,
		String.split(/(?<letters>[^\0-\x7F]+)/u),
		// Every second part is what the split found.
		Array.map((part, index) =>
			index % 2 === 0
				? part
				: pipe(
						Array.makeBy(part.length, at => pipe(part, String.charCodeAt(at), Option.getOrElse(Function.constant(0)))),
						Array.map(code => `\\u${String.padStart(code.toString(16), 4, '0')}`),
						Array.join('')
					)
		),
		Array.join('')
	)
}
